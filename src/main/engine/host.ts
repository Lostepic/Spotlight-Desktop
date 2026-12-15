import { EventEmitter } from "events";
import { BrowserWindow, powerMonitor, session as electronSession, type IpcMainEvent, type IpcMainInvokeEvent, type WebContents } from "electron";
import log from "electron-log";
import { pathToFileURL } from "node:url";
import type Conf from "conf";
import type MemoryStore from "../memory-store";
import { isolatedRendererPreferences } from "../renderer-isolation";
import { waitForWidevine } from "./widevine";
import { configureEngineSession, enginePartition } from "./session";
import type { EngineAccount, EngineControlResult, EngineHandle, EngineHostEvents } from "./types";
import { isTransientError } from "../spotify-api/errors";
import type { ConnectStatus, MemoryStoreSchema, StoreSchema, WidevineStatus } from "../../shared/store/schema";
import {
  ENGINE_DEFAULT_DEVICE_NAME,
  engineCanBecomeReady,
  engineVolume,
  normalizeDeviceName,
  type EngineCommand,
  type EngineConfig,
  type EngineErrorKind,
  type EngineEvent,
  type EnginePlayerAction,
  type EnginePlayerState,
  type EngineStatus
} from "../../shared/engine";

// OWNER: engine agent. Hosts Spotlight's built-in engine: the official Web Playback SDK in a hidden, sandboxed,
// context-isolated window that registers this app as a Spotify Connect device (Premium required).
//
// Lifecycle (sync(), serialised): engine.enabled -> Widevine ready -> signed in -> session has ENGINE_SCOPES ->
// create the window. Any of these turning false closes the window and publishes the reason (memory key
// engineStatus). A crashed or hung (unresponsive > 15 s) engine renderer is recreated (at most 3 times a minute, then
// again every 5 minutes).
//
// The window never navigates (main frame) and never opens windows; its page and CSP are local
// (src/renderer/engine/index.html). It plays only what the SDK plays: no capture, no Web Audio, no ad filtering.
//
// Recovery: the page retries SDK loading/connecting with backoff and reconnects after not_ready / "online"; the host
// reconnects after sleep (powerMonitor "resume"), refreshes the token and recreates the player after an
// authentication_error (twice per 10 minutes), and recreates it when the provider reports that the device vanished
// from /me/player/devices (recover()).

const CRASH_WINDOW_MS = 60_000;
const MAX_CRASHES = 3;
const RESTART_DELAY_MS = 1_000;
/** After MAX_CRASHES the engine is tried again this much later (restarting Spotlight is no longer required). */
const SLOW_RETRY_MS = 5 * 60_000;
/** An engine page that stays unresponsive this long is destroyed and recreated. */
const UNRESPONSIVE_RESTART_MS = 15_000;
/** SDK player calls (control()) normally answer within a few ms. */
const CONTROL_TIMEOUT_MS = 3_000;
/** After resume from sleep, give the SDK this long to re-register by itself. */
const RESUME_CHECK_MS = 8_000;
const AUTH_RETRY_WINDOW_MS = 10 * 60_000;
const MAX_AUTH_RETRIES = 2;
const AUTH_ERROR_DEBOUNCE_MS = 2_000;
/** recover(): ignore reports right after registering (the device list lags) and recreate at most this often. */
const RECOVER_GRACE_MS = 30_000;
const RECOVER_INTERVAL_MS = 2 * 60_000;
/** A forced recover() (Spotify answered 404 for the device) is repeated at most this often. */
const RECOVER_FORCED_INTERVAL_MS = 15_000;
/** After waking from sleep, the provider is told this long later (the network needs a moment). */
const RESUME_NOTIFY_MS = 2_000;
/** Widevine installation failed (e.g. offline on first run): try again after this long, doubling up to the max. */
const WIDEVINE_RETRY_MS = 60_000;
const WIDEVINE_RETRY_MAX_MS = 15 * 60_000;

/** User-facing text when the SDK cannot run here (EME/Widevine failure, unsupported environment). */
export const ENGINE_UNAVAILABLE_MESSAGE = "Built-in player unavailable: play on another device.";
export const ENGINE_PREMIUM_MESSAGE = "The built-in player needs Spotify Premium. You can still control other devices.";
export const ENGINE_AUTH_MESSAGE = "Spotify rejected the built-in player's sign-in. Sign in again.";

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
  private readonly pendingRequests = new Map<number, (ok: boolean) => void>();
  private readonly unsubscribers: Array<() => void> = [];
  private readonly pageUrl: URL;
  private lastPlayerState: EnginePlayerState | null = null;
  private readyAt = 0;
  private lastRecoverAt = 0;
  private authRetries: number[] = [];
  private lastAuthErrorAt = 0;
  private resumeTimer: NodeJS.Timeout | null = null;
  private resumeNotifyTimer: NodeJS.Timeout | null = null;
  private unresponsiveTimer: NodeJS.Timeout | null = null;
  private widevineRetryTimer: NodeJS.Timeout | null = null;
  private widevineRetryMs = WIDEVINE_RETRY_MS;
  private readonly onAccountChanged = () => this.sync();
  /**
   * Every account status change. A sign-in that was started and then cancelled or failed returns to "signedIn"
   * without a "signedIn" event: bring back an engine that was stopped in between.
   */
  private readonly onAccountStatus = () => {
    if (this.currentStatus.state === "signedOut" && this.sessionUsable()) void this.sync();
  };
  private readonly onResume = () => {
    // Widevine may have failed while the network was down.
    if (this.widevineRetryTimer) this.retryWidevineNow();
    // The device list and the SDK's last state may be stale after sleep: let the provider check them.
    if (this.resumeNotifyTimer) clearTimeout(this.resumeNotifyTimer);
    this.resumeNotifyTimer = setTimeout(() => {
      this.resumeNotifyTimer = null;
      if (this.running && this.window && this.readyDeviceId) this.emit("resumed");
    }, RESUME_NOTIFY_MS);
    if (this.resumeTimer) clearTimeout(this.resumeTimer);
    this.resumeTimer = setTimeout(() => {
      this.resumeTimer = null;
      if (!this.window || this.readyDeviceId || !this.running) return;
      log.info("Engine: reconnecting after resume");
      this.command({ type: "reconnect", recreate: false });
    }, RESUME_CHECK_MS);
  };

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

  /** The last player_state_changed while the engine is ready (null = not playing on the engine). */
  public get playerState(): EnginePlayerState | null {
    return this.readyDeviceId ? this.lastPlayerState : null;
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
    return this.running && engineCanBecomeReady(this.currentStatus);
  }

  // ---------------------------------------------------------------- lifecycle

  /** Starts following the settings and the sign-in, and creates the engine when everything is in place. */
  public start(): void {
    if (this.running) return;
    this.running = true;
    this.deps.account.on("signedIn", this.onAccountChanged);
    this.deps.account.on("signedOut", this.onAccountChanged);
    this.deps.account.on("status", this.onAccountStatus);
    powerMonitor.on("resume", this.onResume);
    this.unsubscribers.push(
      () => this.deps.account.off("signedIn", this.onAccountChanged),
      () => this.deps.account.off("signedOut", this.onAccountChanged),
      () => this.deps.account.off("status", this.onAccountStatus),
      () => powerMonitor.off("resume", this.onResume),
      this.deps.store.onDidChange("engine", (next, previous) => {
        if (next?.enabled !== previous?.enabled) void this.sync();
        if (next?.deviceName !== previous?.deviceName) {
          const name = normalizeDeviceName(next?.deviceName);
          if (name) this.command({ type: "setName", name });
        }
        // engine.volume is not pushed to the SDK here: it only records the live volume (written by the provider) so
        // that the next player starts at it (getConfig). Pushing it back could undo a newer change with a stale poll.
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
    if (this.resumeTimer) clearTimeout(this.resumeTimer);
    this.resumeTimer = null;
    if (this.resumeNotifyTimer) clearTimeout(this.resumeNotifyTimer);
    this.resumeNotifyTimer = null;
    this.clearUnresponsive();
    this.clearWidevineRetry();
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
      const widevineStatus = this.deps.memoryStore.get("widevineStatus") as WidevineStatus | undefined;
      // An installation error (not a build without Widevine) is retried later (waitForWidevine does not cache it).
      if (widevineStatus?.state === "error") this.scheduleWidevineRetry();
      const message = widevineStatus?.message;
      return this.setStatus({ state: "unsupported", ...(message ? { message } : {}) });
    }
    this.clearWidevineRetry();
    if (!this.sessionUsable()) {
      this.destroyWindow();
      return this.setStatus({ state: "signedOut" });
    }
    if (!this.deps.account.hasEngineScopes()) {
      this.destroyWindow();
      return this.setStatus({ state: "needsConsent", message: "Sign in again to enable the built-in player." });
    }
    if (this.window) {
      // Signing in again (or a setting change) after a fatal sign-in/account error: try once more.
      const { state, error } = this.currentStatus;
      if (state === "error" && (error === "authentication" || error === "account")) {
        this.authRetries = [];
        this.lastAuthErrorAt = 0;
        this.setStatus({ state: "starting", deviceName: this.deviceName() });
        this.command({ type: "reconnect", recreate: true });
      }
      return;
    }
    this.createWindow();
  }

  /**
   * Signed in, or signing in again on top of a session that already has the engine scopes (the old token stays
   * valid until the new sign-in completes, and the sign-in may still be cancelled): keep the engine playing.
   */
  private sessionUsable(): boolean {
    const { account } = this.deps;
    if (account.isSignedIn()) return true;
    const status = account.status as ConnectStatus | undefined;
    return status?.state === "signingIn" && account.hasEngineScopes();
  }

  private scheduleWidevineRetry(): void {
    if (this.widevineRetryTimer || !this.running) return;
    const delay = this.widevineRetryMs;
    this.widevineRetryMs = Math.min(WIDEVINE_RETRY_MAX_MS, this.widevineRetryMs * 2);
    log.info(`Engine: retrying Widevine in ${Math.round(delay / 1000)} s`);
    this.widevineRetryTimer = setTimeout(() => {
      this.widevineRetryTimer = null;
      void this.sync();
    }, delay);
  }

  private retryWidevineNow(): void {
    this.clearWidevineRetry();
    void this.sync();
  }

  private clearWidevineRetry(): void {
    if (this.widevineRetryTimer) clearTimeout(this.widevineRetryTimer);
    this.widevineRetryTimer = null;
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
    this.lastPlayerState = null;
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
      this.restartAfterFailure();
    });
    contents.on("unresponsive", () => {
      if (this.window !== window) return;
      log.warn("Engine renderer is unresponsive");
      this.clearUnresponsive();
      this.unresponsiveTimer = setTimeout(() => {
        this.unresponsiveTimer = null;
        if (this.window !== window) return;
        log.warn("Engine renderer stayed unresponsive; recreating the engine window");
        this.restartAfterFailure();
      }, UNRESPONSIVE_RESTART_MS);
    });
    contents.on("responsive", () => this.clearUnresponsive());
    contents.on("did-fail-load", (_event, errorCode, errorDescription, _url, isMainFrame) => {
      if (!isMainFrame || errorCode === -3 || this.window !== window) return;
      log.warn("Engine page failed to load", errorDescription, errorCode);
      this.setStatus({ state: "error", error: "initialization", message: ENGINE_UNAVAILABLE_MESSAGE });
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

  private clearUnresponsive(): void {
    if (this.unresponsiveTimer) clearTimeout(this.unresponsiveTimer);
    this.unresponsiveTimer = null;
  }

  /**
   * The engine renderer crashed or hung: close it and recreate it a moment later. More than MAX_CRASHES failures within
   * CRASH_WINDOW_MS stop the quick restarts; the engine is then tried again every SLOW_RETRY_MS.
   */
  private restartAfterFailure(): void {
    this.destroyWindow();
    if (!this.running || this.deps.isQuitting()) return;
    const now = Date.now();
    this.crashes = [...this.crashes.filter(time => now - time < CRASH_WINDOW_MS), now];
    if (this.restartTimer) clearTimeout(this.restartTimer);
    const tooMany = this.crashes.length > MAX_CRASHES;
    if (tooMany) {
      this.setStatus({ state: "error", error: "initialization", message: "The built-in player stopped repeatedly. Trying again in a few minutes." });
    }
    this.restartTimer = setTimeout(
      () => {
        this.restartTimer = null;
        void this.sync();
      },
      tooMany ? SLOW_RETRY_MS : RESTART_DELAY_MS
    );
  }

  private destroyWindow(): void {
    this.clearUnresponsive();
    const window = this.window;
    this.window = null;
    for (const resolve of this.pendingRequests.values()) resolve(false);
    this.pendingRequests.clear();
    const deviceId = this.readyDeviceId;
    const hadState = this.lastPlayerState !== null;
    this.readyDeviceId = null;
    this.lastPlayerState = null;
    if (deviceId) this.emit("notReady", deviceId);
    if (hadState) this.emit("playerState", null);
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

  /**
   * engine:getToken. Never sends a token to an engine whose session lacks the engine scopes. Resolves null when the
   * engine cannot have a token (signed out, sign in again), and rejects ("token-unavailable") on a transient failure
   * (offline, Spotify unreachable): the engine page then retries later without raising an authentication error.
   */
  public async getToken(): Promise<string | null> {
    const { account } = this.deps;
    if (!this.sessionUsable()) return null;
    if (!account.hasEngineScopes()) {
      void this.sync();
      return null;
    }
    try {
      return await account.getAccessToken();
    } catch (error) {
      log.warn("Engine: could not get an access token", error instanceof Error ? error.message : error);
      // A network problem or a busy Spotify is not a rejected sign-in: the engine page retries with backoff and
      // must not report an authentication error (which would recreate the player and eventually give up).
      if (isTransientError(error)) throw new Error("token-unavailable", { cause: error });
      return null;
    }
  }

  /** engine:getConfig */
  public getConfig(): EngineConfig {
    return {
      deviceName: this.deviceName(),
      volume: engineVolume(this.deps.store.get("engine.volume"))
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
        // After a transient load failure (offline), the SDK is back: show "starting" until "ready".
        if (this.currentStatus.state === "notReady" && !this.readyDeviceId) this.setStatus({ state: "starting", deviceName: this.deviceName() });
        break;
      case "ready":
        this.readyDeviceId = event.deviceId;
        this.readyAt = Date.now();
        // this.crashes is not reset here: a renderer that registers and then crashes (e.g. the CDM dying when
        // playback starts) must still hit MAX_CRASHES. Old crashes age out of CRASH_WINDOW_MS by themselves.
        this.setStatus({ state: "ready", deviceId: event.deviceId, deviceName: this.deviceName() });
        log.info("Engine: registered as a Connect device");
        this.emit("ready", event.deviceId);
        break;
      case "notReady":
        if (this.readyDeviceId !== event.deviceId) break;
        this.readyDeviceId = null;
        this.setStatus({ state: "notReady", deviceName: this.deviceName() });
        this.emit("notReady", event.deviceId);
        if (this.lastPlayerState) {
          this.lastPlayerState = null;
          this.emit("playerState", null);
        }
        break;
      case "playerState":
        this.lastPlayerState = event.state;
        this.emit("playerState", event.state);
        break;
      case "error":
        this.handleError(event.kind, event.message);
        break;
      case "result": {
        const resolve = this.pendingRequests.get(event.requestId);
        this.pendingRequests.delete(event.requestId);
        resolve?.(event.ok);
        break;
      }
    }
  }

  private handleError(kind: EngineErrorKind, message: string): void {
    log.warn(`Engine: ${kind} error`, message);
    switch (kind) {
      case "initialization":
        if (/^(sdk-load|connect-failed)/.test(message)) {
          // Transient (offline, Spotify unreachable): the page keeps retrying with backoff. Never hides a real error.
          if (!this.readyDeviceId && this.currentStatus.state !== "error") {
            this.setStatus({ state: "notReady", deviceName: this.deviceName(), message: "Could not reach Spotify. Retrying..." });
          }
          break;
        }
        // The SDK cannot run here, typically because EME/Widevine failed (an unsigned build or a missing CDM).
        this.setStatus({ state: "error", error: kind, message: ENGINE_UNAVAILABLE_MESSAGE });
        break;
      case "authentication":
        this.handleAuthenticationError();
        break;
      case "account":
        this.setStatus({ state: "error", error: kind, message: ENGINE_PREMIUM_MESSAGE });
        break;
      case "autoplay":
        // Should not happen (autoplay is allowed without a gesture); activating the element is the SDK's remedy.
        this.command({ type: "activateElement" });
        break;
      case "playback":
        // Not fatal: the device stays registered.
        break;
    }
  }

  /**
   * authentication_error: without the engine scopes, sign in again (needsConsent). Otherwise the token may simply
   * have been revoked or expired early: refresh it and recreate the player, twice per 10 minutes at most.
   */
  private handleAuthenticationError(): void {
    const { account } = this.deps;
    if (!this.sessionUsable() || !account.hasEngineScopes()) {
      void this.sync();
      return;
    }
    const now = Date.now();
    // The SDK reports one rejected connection several times in a row; count it once.
    if (now - this.lastAuthErrorAt < AUTH_ERROR_DEBOUNCE_MS) return;
    this.lastAuthErrorAt = now;
    this.authRetries = this.authRetries.filter(time => now - time < AUTH_RETRY_WINDOW_MS);
    if (this.authRetries.length >= MAX_AUTH_RETRIES) {
      this.setStatus({ state: "error", error: "authentication", message: ENGINE_AUTH_MESSAGE });
      return;
    }
    this.authRetries.push(now);
    this.readyDeviceId = null;
    this.setStatus({ state: "starting", deviceName: this.deviceName() });
    void account
      .getAccessToken(true)
      .catch((): undefined => undefined)
      .then(() => this.command({ type: "reconnect", recreate: true }));
  }

  // ---------------------------------------------------------------- commands

  /** Sends a command to the engine window. Dropped when it is not running. */
  public command(command: EngineCommand): void {
    const window = this.window;
    if (!window || window.isDestroyed() || window.webContents.isDestroyed()) return;
    window.webContents.send("engine:command", command);
  }

  /**
   * Runs an SDK player call (togglePlay, pause, resume, seek, nextTrack, previousTrack, setVolume) on the engine.
   * Resolves false when the engine is not ready or the call failed (callers then use the Web API) and "timeout" when
   * it did not answer in time (the call may still have been applied: poll, do not repeat next/previous).
   * value: position in ms (seek) or volume 0..1 (setVolume).
   */
  public control(action: EnginePlayerAction, value?: number, timeoutMs = CONTROL_TIMEOUT_MS): Promise<EngineControlResult> {
    const window = this.window;
    if (!this.readyDeviceId || !window || window.isDestroyed()) return Promise.resolve(false);
    let checked: number | undefined;
    if (action === "seek") {
      if (typeof value !== "number" || !Number.isFinite(value)) return Promise.resolve(false);
      checked = Math.max(0, Math.floor(value));
    } else if (action === "setVolume") {
      if (typeof value !== "number" || !Number.isFinite(value)) return Promise.resolve(false);
      checked = Math.max(0, Math.min(1, value));
    }
    const requestId = this.nextRequestId++;
    return new Promise<EngineControlResult>(resolve => {
      const timer = setTimeout(() => {
        this.pendingRequests.delete(requestId);
        resolve("timeout");
      }, timeoutMs);
      this.pendingRequests.set(requestId, ok => {
        clearTimeout(timer);
        resolve(ok);
      });
      this.command(checked === undefined ? { type: "player", requestId, action } : { type: "player", requestId, action, value: checked });
    });
  }

  /**
   * The engine's device is missing from /me/player/devices although the SDK says it is ready (e.g. Spotify dropped
   * it after sleep or a network change): recreate the player so it registers again. Throttled.
   */
  public recover(reason: string, force = false): void {
    const deviceId = this.readyDeviceId;
    if (!this.window || !deviceId) return;
    const now = Date.now();
    if (force ? now - this.lastRecoverAt < RECOVER_FORCED_INTERVAL_MS : now - this.readyAt < RECOVER_GRACE_MS || now - this.lastRecoverAt < RECOVER_INTERVAL_MS)
      return;
    this.lastRecoverAt = now;
    log.info(`Engine: re-creating the player (${reason})`);
    this.readyDeviceId = null;
    this.setStatus({ state: "starting", deviceName: this.deviceName() });
    this.emit("notReady", deviceId);
    if (this.lastPlayerState) {
      this.lastPlayerState = null;
      this.emit("playerState", null);
    }
    this.command({ type: "reconnect", recreate: true });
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
