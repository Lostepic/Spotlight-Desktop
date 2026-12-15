import { EventEmitter } from "node:events";
import { io, type Socket } from "socket.io-client";
import { backoffDelay, DEFAULT_HOST, DEFAULT_PORT, describeApiError, normalizeHost, normalizePort } from "./logic.js";
import type { ConnectionStatus, GlobalSettings, PlayerCommand, PlayerSnapshot } from "./types.js";

export const PLUGIN_APP_ID = "spotlight-streamdeck";
export const PLUGIN_APP_NAME = "Stream Deck (Spotlight plugin)";
export const PLUGIN_VERSION = "0.1.0";

const COMMAND_TIMEOUT_MS = 5_000;
const CONNECT_TIMEOUT_MS = 5_000;
const REQUEST_CODE_TIMEOUT_MS = 10_000;
/** The app keeps the approval request open for up to 30 s. */
const APPROVAL_TIMEOUT_MS = 40_000;

export class ApiError extends Error {
  constructor(readonly code: string) {
    super(describeApiError(code));
  }
}

type ClientEvents = {
  status: [ConnectionStatus];
  state: [PlayerSnapshot | null];
  pairing: [string | null];
};

/**
 * One Socket.IO connection to the Spotlight companion API (v2 realtime namespace), shared by
 * every action. Reconnects with exponential backoff, and stops retrying when the token is refused.
 */
export class SpotlightClient extends EventEmitter<ClientEvents> {
  status: ConnectionStatus = "unpaired";
  snapshot: PlayerSnapshot | null = null;
  /** Local clock minus the app's clock when the last snapshot arrived. */
  clockOffsetMs = 0;
  lastError: string | null = null;
  pairingCode: string | null = null;

  private host = DEFAULT_HOST;
  private port = DEFAULT_PORT;
  private token: string | null = null;
  private socket: Socket | null = null;
  private attempt = 0;
  private retryTimer: NodeJS.Timeout | null = null;
  private pairing = false;

  constructor(private readonly persist: (settings: GlobalSettings) => Promise<void>) {
    super();
  }

  get connection() {
    return { host: this.host, port: this.port, paired: !!this.token };
  }

  /** Applies stored settings. Reconnects when anything that affects the connection changed. */
  configure(settings: GlobalSettings) {
    const host = normalizeHost(settings.host) ?? DEFAULT_HOST;
    const port = normalizePort(settings.port) ?? DEFAULT_PORT;
    const token = typeof settings.token === "string" && /^[0-9a-f]{16,1024}$/i.test(settings.token) ? settings.token : null;
    const changed = host !== this.host || port !== this.port || token !== this.token;
    this.host = host;
    this.port = port;
    this.token = token;
    if (changed || !this.socket) this.connect();
  }

  /** Saves a new host and port (validated) and reconnects. The token is kept. */
  async setConnection(hostInput: unknown, portInput: unknown) {
    const host = normalizeHost(hostInput);
    const port = normalizePort(portInput);
    if (!host) throw new Error("Only 127.0.0.1, localhost or [::1] are allowed: the companion server listens on this computer only.");
    if (!port) throw new Error("The port must be a number from 1 to 65535.");
    this.host = host;
    this.port = port;
    await this.save();
    this.connect();
  }

  /** Forgets the token. Spotlight keeps listing the device until it is revoked in its settings. */
  async forget() {
    this.token = null;
    await this.save();
    this.connect();
  }

  /** Skips the backoff wait, for example after a key press while offline. */
  retryNow() {
    if (this.status === "disconnected" && this.token) this.connect();
  }

  private get baseUrl() {
    return `http://${this.host}:${this.port}`;
  }

  private save() {
    return this.persist({ host: this.host, port: this.port, ...(this.token ? { token: this.token } : {}) });
  }

  private setStatus(status: ConnectionStatus) {
    if (this.status === status) return;
    this.status = status;
    this.emit("status", status);
  }

  private teardown() {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    if (this.socket) {
      this.socket.removeAllListeners();
      this.socket.disconnect();
      this.socket = null;
    }
  }

  private connect() {
    this.teardown();
    if (this.pairing) return;
    if (!this.token) {
      this.snapshot = null;
      this.emit("state", null);
      this.setStatus("unpaired");
      return;
    }
    this.setStatus("connecting");
    const socket = io(`${this.baseUrl}/api/v2/realtime`, {
      transports: ["websocket"],
      auth: { token: this.token },
      reconnection: false,
      forceNew: true,
      timeout: CONNECT_TIMEOUT_MS
    });
    this.socket = socket;

    socket.on("connect", () => {
      this.attempt = 0;
      this.lastError = null;
      this.setStatus("connected");
    });
    socket.on("state", (snapshot: PlayerSnapshot) => {
      if (!snapshot || typeof snapshot !== "object") return;
      this.clockOffsetMs = typeof snapshot.serverTime === "number" ? Date.now() - snapshot.serverTime : 0;
      this.snapshot = snapshot;
      this.emit("state", snapshot);
    });
    socket.on("connect_error", (error: Error) => {
      if (/UNAUTHENTICATED|authentication/i.test(error?.message ?? "")) {
        this.teardown();
        this.lastError = describeApiError("UNAUTHENTICATED");
        this.setStatus("unauthorized");
        return;
      }
      this.lastError = describeApiError("UNREACHABLE");
      this.scheduleReconnect();
    });
    socket.on("disconnect", reason => {
      if (reason === "io client disconnect") return;
      this.scheduleReconnect();
    });
  }

  private scheduleReconnect() {
    this.teardown();
    this.setStatus("disconnected");
    const delay = backoffDelay(this.attempt++);
    this.retryTimer = setTimeout(() => this.connect(), delay);
  }

  /** Sends a PlayerCommand over the socket and waits for the acknowledgement. */
  async command(command: PlayerCommand): Promise<void> {
    const socket = this.socket;
    if (!socket?.connected) {
      this.retryNow();
      throw new ApiError(this.token ? "UNREACHABLE" : "UNAUTHORIZED");
    }
    const result = (await socket.timeout(COMMAND_TIMEOUT_MS).emitWithAck("command", command)) as { ok?: boolean; error?: string } | undefined;
    if (!result?.ok) throw new ApiError(result?.error ?? "COMMAND_FAILED");
  }

  /**
   * Runs the companion pairing flow: request a code, show it, then wait while the user approves
   * it in Spotlight. Resolves once the token is saved and the socket is connecting.
   */
  async pair(): Promise<void> {
    if (this.pairing) return;
    this.pairing = true;
    this.teardown();
    this.setStatus("pairing");
    try {
      const { code } = await this.post<{ code: string }>(
        "/api/v1/auth/requestcode",
        { appId: PLUGIN_APP_ID, appName: PLUGIN_APP_NAME, appVersion: PLUGIN_VERSION },
        REQUEST_CODE_TIMEOUT_MS
      );
      if (typeof code !== "string") throw new ApiError("AUTHORIZATION_TIME_OUT");
      this.pairingCode = code;
      this.emit("pairing", code);
      const { token } = await this.post<{ token: string }>("/api/v1/auth/request", { appId: PLUGIN_APP_ID, code }, APPROVAL_TIMEOUT_MS);
      if (typeof token !== "string" || token.length === 0) throw new ApiError("AUTHORIZATION_DENIED");
      this.token = token;
      this.lastError = null;
      await this.save();
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error);
      throw error;
    } finally {
      this.pairing = false;
      this.pairingCode = null;
      this.emit("pairing", null);
      this.connect();
    }
  }

  private async post<T>(path: string, body: unknown, timeoutMs: number): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs)
      });
    } catch {
      throw new ApiError("UNREACHABLE");
    }
    const data = (await response.json().catch((): null => null)) as (T & { code?: string; error?: string }) | null;
    if (!response.ok) throw new ApiError(data?.code ?? data?.error ?? `HTTP_${response.status}`);
    return data as T;
  }

  dispose() {
    this.teardown();
    this.removeAllListeners();
  }
}
