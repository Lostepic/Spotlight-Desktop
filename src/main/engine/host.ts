import { EventEmitter } from "events";
import { BrowserWindow, session as electronSession, type IpcMainEvent, type IpcMainInvokeEvent, type WebContents } from "electron";
import log from "electron-log";
import { pathToFileURL } from "node:url";
import type Conf from "conf";
import type MemoryStore from "../memory-store";
import { isolatedRendererPreferences } from "../renderer-isolation";
import { waitForWidevine } from "./widevine";
import { configureEngineSession, enginePartition } from "./session";
import type { EngineAccount, EngineHandle, EngineHostEvents } from "./types";
import type { MemoryStoreSchema, StoreSchema, WidevineStatus } from "../../shared/store/schema";
import {
  ENGINE_DEFAULT_DEVICE_NAME,
  engineVolume,
  isEngineSinkId,
  normalizeDeviceName,
  type EngineCommand,
  type EngineConfig,
  type EngineErrorKind,
  type EngineEvent,
  type EngineStatus
} from "../../shared/engine";

// OWNER: engine agent. Hosts Spotlight's built-in engine: the official Web Playback SDK in a hidden, sandboxed,
// context-isolated window that registers this app as a Spotify Connect device (Premium required).
//
// Lifecycle (sync(), serialised): engine.enabled -> Widevine ready -> signed in -> session has ENGINE_SCOPES ->
// create the window. Any of these turning false closes the window and publishes the reason (memory key
// engineStatus). A crashed engine renderer is recreated (at most 3 times a minute).
//
// The window never navigates (main frame) and never opens windows; its page and CSP are local
// (src/renderer/engine/index.html). It plays only what the SDK plays: no capture, no Web Audio, no ad filtering.

const CRASH_WINDOW_MS = 60_000;
const MAX_CRASHES = 3;
const RESTART_DELAY_MS = 1_000;
const OUTPUTS_TIMEOUT_MS = 4_000;

export type EnginePage = { url: string } | { file: string };

export type EngineHostDeps = {
  store: Conf<StoreSchema>;
  memoryStore: MemoryStore<MemoryStoreSchema>;
  account: EngineAccount;
  /** Absolute path of the built engine preload (preload.cjs). */
  preload: string;
  /** The engine page: the Vite dev server URL in development, the built index.html otherwise. */
  page: EnginePage;
  packaged: boolean;
  devTools: () => boolean;
  isQuitting: () => boolean;
};

export class EngineHost extends EventEmitter<EngineHostEvents> implements EngineHandle {
  private window: BrowserWindow | null = null;
  private currentStatus: EngineStatus = { state: "disabled" };
  private readyDeviceId: string | null = null;
  private running = false;
  private syncing: Promise<void> = Promise.resolve();
  private crashes: number[] = [];
  private restartTimer: NodeJS.Timeout | null = null;
  private sessionConfigured = false;
  private nextRequestId = 1;
  private readonly pendingOutputs = new Map<number, (devices: unknown) => void>();
  private readonly unsubscribers: Array<() => void> = [];
  private readonly pageUrl: URL;
  private readonly onAccountChanged = () => this.sync();

  constructor(private readonly deps: EngineHostDeps) {
    super();
    this.setMaxListeners(32);
    this.pageUrl = "url" in deps.page ? new URL(deps.page.url) : pathToFileURL(deps.page.file);
  }

  // ---------------------------------------------------------------- EngineHandle

  public get enabled(): boolean {
    return this.deps.store.get("engine.enabled") !== false;
  }

  public get autoActivate(): boolean {
    return this.deps.store.get("engine.autoActivate") !== false;
  }

  public get deviceId(): string | null {
    return this.readyDeviceId;
  }

  public get status(): EngineStatus {
    return this.currentStatus;
  }

  public whenReady(timeoutMs: number): Promise<string | null> {
    if (this.readyDeviceId) return Promise.resolve(this.readyDeviceId);
    if (!this.canBecomeReady()) return Promise.resolve(null);
    return new Promise(resolve => {
      const finish = (value: string | null) => {
        clearTimeout(timer);
        this.off("ready", onReady);
        this.off("status", onStatus);
        resolve(value);
      };
      const onReady = (deviceId: string) => finish(deviceId);
      const onStatus = () => {
        if (!this.canBecomeReady()) finish(null);
      };
      const timer = setTimeout(() => finish(null), Math.max(0, timeoutMs));
      this.on("ready", onReady);
      this.on("status", onStatus);
    });
  }

  private canBecomeReady(): boolean {
    if (!this.running) return false;
    const { state, error } = this.currentStatus;
    return !(
      state === "disabled" ||
      state === "unsupported" ||
      state === "signedOut" ||
      state === "needsConsent" ||
      (state === "error" && error === "account")
    );
  }

  // ---------------------------------------------------------------- lifecycle

  /** Starts following the settings and the sign-in, and creates the engine when everything is in place. */
  public start(): void {
    if (this.running) return;
    this.running = true;
    this.deps.account.on("signedIn", this.onAccountChanged);
    this.deps.account.on("signedOut", this.onAccountChanged);
    this.unsubscribers.push(
      () => this.deps.account.off("signedIn", this.onAccountChanged),
      () => this.deps.account.off("signedOut", this.onAccountChanged),
      this.deps.store.onDidChange("engine", (next, previous) => {
        if (next?.enabled !== previous?.enabled) void this.sync();
        if (next?.deviceName !== previous?.deviceName) {
          const name = normalizeDeviceName(next?.deviceName);
          if (name) this.command({ type: "setName", name });
        }
        if (next?.volume !== previous?.volume) this.command({ type: "setVolume", volume: engineVolume(next?.volume) });
      })
    );
    void this.sync();
  }

  /** Closes the engine (application quit). */
  public async stop(): Promise<void> {
    this.running = false;
    for (const unsubscribe of this.unsubscribers.splice(0)) unsubscribe();
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
    await this.syncing.catch((): undefined => undefined);
    this.destroyWindow();
  }

  /** Re-evaluates whether the engine should run. Serialised; safe to call at any time. */
  public sync(): Promise<void> {
    this.syncing = this.syncing.then(() => this.runSync()).catch(error => log.warn("Engine: sync failed", error instanceof Error ? error.message : error));
    return this.syncing;
  }

  private async runSync(): Promise<void> {
    if (!this.running) return this.destroyWindow();
    if (!this.enabled) {
      this.destroyWindow();
      return this.setStatus({ state: "disabled" });
    }
    if (!this.window) this.setStatus({ state: "waitingForWidevine" });
    const widevine = await waitForWidevine(this.deps.memoryStore);
    if (!this.running || !this.enabled) return this.runSync();
    if (!widevine) {
      this.destroyWindow();
      const message = (this.deps.memoryStore.get("widevineStatus") as WidevineStatus | undefined)?.message;
      return this.setStatus({ state: "unsupported", ...(message ? { message } : {}) });
    }
    if (!this.deps.account.isSignedIn()) {
      this.destroyWindow();
      return this.setStatus({ state: "signedOut" });
    }
    if (!this.deps.account.hasEngineScopes()) {
      this.destroyWindow();
      return this.setStatus({ state: "needsConsent", message: "Sign in again to enable the built-in player." });
    }
    if (this.window) return;
    this.createWindow();
  }

  private createWindow(): void {
    const { deps } = this;
    const partition = enginePartition(deps.packaged);
    if (!this.sessionConfigured) {
      configureEngineSession(
        electronSession.fromPartition(partition),
        contents => this.isEngineContents(contents),
        url => this.isEnginePage(url)
      );
      this.sessionConfigured = true;
    }
    this.readyDeviceId = null;
    this.setStatus({ state: "starting", deviceName: this.deviceName() });

    const window = new BrowserWindow({
      show: false,
      width: 320,
      height: 240,
      frame: false,
      skipTaskbar: true,
      focusable: false,
      title: "Spotlight engine",
      webPreferences: {
        ...isolatedRendererPreferences,
        partition,
        preload: deps.preload,
        // The engine is always hidden: keep its timers and media pipeline at full priority.
        backgroundThrottling: false,
        autoplayPolicy: "no-user-gesture-required",
        devTools: deps.devTools(),
        spellcheck: false
      }
    });
    this.window = window;
    const contents = window.webContents;

    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.on("will-navigate", event => {
      // The page is local and never navigates; reloads of the page itself are allowed.
      if (!this.isEnginePage(event.url)) event.preventDefault();
    });
    contents.on("will-redirect", event => {
      if (event.isMainFrame && !this.isEnginePage(event.url)) event.preventDefault();
    });
    contents.on("will-frame-navigate", event => {
      // The SDK's iframe is https. Never let a subframe load local files or other schemes.
      if (event.isMainFrame) return;
      const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(event.url)?.[1]?.toLowerCase();
      if (scheme !== "https" && scheme !== "about") event.preventDefault();
    });
    contents.on("will-attach-webview", event => event.preventDefault());
    contents.on("render-process-gone", (_event, details) => {
      if (this.window !== window) return;
      log.warn("Engine renderer stopped", details.reason, details.exitCode);
      this.destroyWindow();
      if (!this.running || deps.isQuitting()) return;
      const now = Date.now();
      this.crashes = [...this.crashes.filter(time => now - time < CRASH_WINDOW_MS), now];
      if (this.crashes.length > MAX_CRASHES) {
        this.setStatus({ state: "error", error: "initialization", message: "The built-in player stopped repeatedly. Restart Spotlight to try again." });
        return;
      }
      this.restartTimer = setTimeout(() => {
        this.restartTimer = null;
        void this.sync();
      }, RESTART_DELAY_MS);
    });
    contents.on("unresponsive", () => log.warn("Engine renderer is unresponsive"));
    contents.on("did-fail-load", (_event, errorCode, errorDescription, _url, isMainFrame) => {
      if (!isMainFrame || errorCode === -3 || this.window !== window) return;
      log.warn("Engine page failed to load", errorDescription, errorCode);
      this.setStatus({ state: "error", error: "initialization", message: "The built-in player could not start." });
    });
    window.once("closed", () => {
      if (this.window === window) this.window = null;
    });

    const load = "url" in deps.page ? window.loadURL(deps.page.url) : window.loadFile(deps.page.file);
    void load.catch(error => {
      if (this.window === window) log.warn("Engine page could not be loaded", error instanceof Error ? error.message : error);
    });
    log.info("Engine window created");
  }

  private destroyWindow(): void {
    const window = this.window;
    this.window = null;
    for (const resolve of this.pendingOutputs.values()) resolve(null);
    this.pendingOutputs.clear();
    const deviceId = this.readyDeviceId;
    this.readyDeviceId = null;
    if (deviceId) this.emit("notReady", deviceId);
    if (window && !window.isDestroyed()) window.destroy();
  }

  // ---------------------------------------------------------------- IPC (src/main/engine/ipc.ts)

  /** True when the event comes from the engine page's main frame. */
  public isEngineSender(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
    const window = this.window;
    if (!window || window.isDestroyed() || event.sender !== window.webContents) return false;
    const frame = event.senderFrame;
    return !!frame && frame === event.sender.mainFrame && this.isEnginePage(frame.url);
  }

  private isEngineContents(contents: WebContents | null): boolean {
    return !!contents && !!this.window && !this.window.isDestroyed() && contents === this.window.webContents;
  }

  /** True for the engine page itself (query and hash ignored). */
  public isEnginePage(input: string): boolean {
    if (typeof input !== "string" || !URL.canParse(input)) return false;
    const url = new URL(input);
    return url.protocol === this.pageUrl.protocol && url.host === this.pageUrl.host && url.pathname === this.pageUrl.pathname;
  }

  /** engine:getToken. Never sends a token to an engine whose session lacks the engine scopes. */
  public async getToken(): Promise<string | null> {
    const { account } = this.deps;
    if (!account.isSignedIn()) return null;
    if (!account.hasEngineScopes()) {
      void this.sync();
      return null;
    }
    try {
      return await account.getAccessToken();
    } catch (error) {
      log.warn("Engine: could not get an access token", error instanceof Error ? error.message : error);
      return null;
    }
  }

  /** engine:getConfig */
  public getConfig(): EngineConfig {
    const sink = this.deps.store.get("audio.outputDeviceId");
    return {
      deviceName: this.deviceName(),
      volume: engineVolume(this.deps.store.get("engine.volume")),
      sinkId: isEngineSinkId(sink) ? sink : ""
    };
  }

  /** engine:event (already validated with parseEngineEvent). */
  public handleEvent(event: EngineEvent): void {
    switch (event.type) {
      case "loaded":
        log.info("Engine page loaded");
        break;
      case "sdkReady":
        log.info("Engine: SDK ready");
        break;
      case "ready":
        this.readyDeviceId = event.deviceId;
        this.crashes = [];
        this.setStatus({ state: "ready", deviceId: event.deviceId, deviceName: this.deviceName() });
        log.info("Engine: registered as a Connect device");
        this.emit("ready", event.deviceId);
        break;
      case "notReady":
        if (this.readyDeviceId !== event.deviceId) break;
        this.readyDeviceId = null;
        this.setStatus({ state: "notReady", deviceName: this.deviceName() });
        this.emit("notReady", event.deviceId);
        break;
      case "playerState":
        this.emit("playerState", event.state);
        break;
      case "error":
        this.handleError(event.kind, event.message);
        break;
      case "outputs": {
        const resolve = this.pendingOutputs.get(event.requestId);
        this.pendingOutputs.delete(event.requestId);
        resolve?.(event.devices);
        break;
      }
    }
  }

  private handleError(kind: EngineErrorKind, message: string): void {
    log.warn(`Engine: ${kind} error`, message);
    switch (kind) {
      case "initialization":
        this.setStatus({ state: "error", error: kind, message: "The built-in player is not supported here (initialization failed)." });
        break;
      case "authentication":
        // Usually a session without the streaming scope; signing in again grants it.
        this.setStatus({ state: "error", error: kind, message: "Spotify rejected the built-in player's sign-in. Sign in again." });
        break;
      case "account":
        this.setStatus({ state: "error", error: kind, message: "The built-in player needs Spotify Premium." });
        break;
      case "playback":
      case "autoplay":
        // Not fatal: the device stays registered.
        break;
    }
  }

  // ---------------------------------------------------------------- commands

  /** Sends a command to the engine window. Dropped when it is not running. */
  public command(command: EngineCommand): void {
    const window = this.window;
    if (!window || window.isDestroyed() || window.webContents.isDestroyed()) return;
    window.webContents.send("engine:command", command);
  }

  /** Audio outputs as reported by the engine window (unvalidated; see audio-output.ts), or null without an engine. */
  public listOutputs(timeoutMs = OUTPUTS_TIMEOUT_MS): Promise<unknown | null> {
    if (!this.window || this.window.isDestroyed()) return Promise.resolve(null);
    const requestId = this.nextRequestId++;
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        this.pendingOutputs.delete(requestId);
        resolve(null);
      }, timeoutMs);
      this.pendingOutputs.set(requestId, devices => {
        clearTimeout(timer);
        resolve(devices);
      });
      this.command({ type: "listOutputs", requestId });
    });
  }

  private deviceName(): string {
    return normalizeDeviceName(this.deps.store.get("engine.deviceName")) ?? ENGINE_DEFAULT_DEVICE_NAME;
  }

  private setStatus(status: EngineStatus): void {
    const previous = this.currentStatus;
    if (
      previous.state === status.state &&
      previous.deviceId === status.deviceId &&
      previous.message === status.message &&
      previous.error === status.error &&
      previous.deviceName === status.deviceName
    )
      return;
    this.currentStatus = status;
    this.deps.memoryStore.set("engineStatus", status);
    this.emit("status", status);
  }
}
