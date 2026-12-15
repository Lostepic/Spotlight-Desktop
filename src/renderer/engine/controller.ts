// The engine page's logic (hidden engine window). OWNER: engine agent.
//
// Loads Spotify's official Web Playback SDK, creates one Spotify.Player that registers this app as a Spotify Connect
// device, forwards its events to main and runs main's commands. Everything environment-specific (the bridge, script
// loading, timers, the "online" event) is injected, so tests can drive it with a fake SDK (tests/engine.cjs).
//
// Hard rules: never touch the SDK's audio (no Web Audio, no capture, no element access), never skip or block ads.
// Output-device selection happens in main (the SDK plays in its own cross-origin iframe).

import {
  ENGINE_DEFAULT_DEVICE_NAME,
  engineStateFromSdk,
  type EngineCommand,
  type EngineConfig,
  type EngineErrorKind,
  type EngineEvent,
  type EnginePlayerAction
} from "../../shared/engine";

/** The subset of Spotify.Player (https://developer.spotify.com/documentation/web-playback-sdk/reference) used here. */
export interface SdkPlayer {
  connect(): Promise<boolean>;
  disconnect(): void;
  addListener(event: string, callback: (payload: unknown) => void): boolean;
  removeListener(event: string): boolean;
  setName(name: string): Promise<void>;
  setVolume(volume: number): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  togglePlay(): Promise<void>;
  seek(positionMs: number): Promise<void>;
  previousTrack(): Promise<void>;
  nextTrack(): Promise<void>;
  activateElement(): Promise<void>;
}

export type SdkPlayerOptions = {
  name: string;
  getOAuthToken: (callback: (token: string) => void) => void;
  volume: number;
  /** Let the SDK's iframe drive the media session (SMTC/MPRIS, hardware media keys). */
  enableMediaSession: boolean;
};

export type SdkNamespace = { Player: new (options: SdkPlayerOptions) => SdkPlayer };

export type EngineBridge = {
  getToken(): Promise<string | null>;
  getConfig(): Promise<EngineConfig | null>;
  emit(event: EngineEvent): void;
  onCommand(callback: (command: EngineCommand) => void): () => void;
};

export type EngineEnvironment = {
  bridge: EngineBridge;
  /** Loads the SDK script and resolves with window.Spotify once window.onSpotifyWebPlaybackSDKReady fired. */
  loadSdk(): Promise<SdkNamespace>;
  /** Calls the listener when the network comes back ("online"). */
  onOnline(listener: () => void): void;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
};

/** SDK load / connect retries: 2s, 5s, 15s, 30s, then every 60s. */
export const RETRY_DELAYS_MS = [2_000, 5_000, 15_000, 30_000, 60_000];
/** After not_ready, how long the SDK gets to reconnect by itself before the engine reconnects (then recreates). */
export const NOT_READY_RECONNECT_MS = 20_000;
export const NOT_READY_RECREATE_MS = 60_000;
/** How long after connect() resolved false an SDK error may still arrive (then it is not a network problem). */
export const CONNECT_ERROR_GRACE_MS = 1_500;
/** Load / connect failures in a row before they are reported (as a transient "offline" initialization error). */
const REPORT_AFTER_FAILURES = 2;

const SDK_ERRORS: Record<string, EngineErrorKind> = {
  initialization_error: "initialization",
  authentication_error: "authentication",
  account_error: "account",
  playback_error: "playback"
};

function errorMessage(payload: unknown): string {
  if (payload && typeof payload === "object" && typeof (payload as { message?: unknown }).message === "string") {
    return (payload as { message: string }).message;
  }
  return typeof payload === "string" ? payload : "";
}

export class EngineController {
  private sdk: SdkNamespace | null = null;
  private player: SdkPlayer | null = null;
  private config: EngineConfig = { deviceName: ENGINE_DEFAULT_DEVICE_NAME, volume: 1 };
  private deviceId: string | null = null;
  private failures = 0;
  private retryTimer: unknown = null;
  private notReadyTimer: unknown = null;
  private connecting = false;
  /** The SDK reported an initialization/authentication/account error since the last connect(): main decides what next. */
  private sdkRejected = false;
  /** Incremented whenever the player is replaced; callbacks of an old player are ignored. */
  private generation = 0;

  constructor(private readonly env: EngineEnvironment) {}

  public async start(): Promise<void> {
    const { bridge } = this.env;
    bridge.onCommand(command => void this.handleCommand(command));
    this.env.onOnline(() => {
      if (!this.deviceId) void this.reconnect(false);
    });
    bridge.emit({ type: "loaded" });
    await this.loadSdk();
  }

  private async refreshConfig(): Promise<void> {
    try {
      const config = await this.env.bridge.getConfig();
      if (config) this.config = config;
    } catch {
      // Keep the current (or default) config.
    }
  }

  // ---------------------------------------------------------------- SDK and player

  private async loadSdk(): Promise<void> {
    if (this.sdk) return this.createPlayer();
    try {
      this.sdk = await this.env.loadSdk();
    } catch (error) {
      this.failed(`sdk-load: ${error instanceof Error ? error.message : String(error)}`, () => this.loadSdk());
      return;
    }
    this.env.bridge.emit({ type: "sdkReady" });
    await this.createPlayer();
  }

  private async createPlayer(): Promise<void> {
    if (!this.sdk) return this.loadSdk();
    this.dropPlayer();
    const generation = ++this.generation;
    // Main keeps the last volume (engine.volume): a recreated player starts where the previous one was.
    await this.refreshConfig();
    if (generation !== this.generation || !this.sdk) return;
    const player = new this.sdk.Player({
      name: this.config.deviceName,
      volume: this.config.volume,
      enableMediaSession: true,
      getOAuthToken: callback => {
        // The SDK asks again whenever its token expires; main returns a fresh (refreshed) token every time.
        this.requestToken(generation, callback, 0);
      }
    });
    this.player = player;
    const current = () => generation === this.generation;

    player.addListener("ready", payload => {
      if (!current()) return;
      const deviceId = (payload as { device_id?: unknown })?.device_id;
      if (typeof deviceId !== "string") return;
      this.deviceId = deviceId;
      this.failures = 0;
      this.clearNotReady();
      this.env.bridge.emit({ type: "ready", deviceId });
    });
    player.addListener("not_ready", payload => {
      if (!current()) return;
      const deviceId = (payload as { device_id?: unknown })?.device_id;
      if (typeof deviceId !== "string") return;
      if (this.deviceId === deviceId) this.deviceId = null;
      this.env.bridge.emit({ type: "notReady", deviceId });
      this.watchNotReady();
    });
    player.addListener("player_state_changed", state => {
      if (current()) this.env.bridge.emit({ type: "playerState", state: engineStateFromSdk(state) });
    });
    for (const [event, kind] of Object.entries(SDK_ERRORS)) {
      player.addListener(event, payload => {
        if (!current()) return;
        if (kind !== "playback") {
          this.sdkRejected = true;
          this.clearRetry();
        }
        this.emitError(kind, errorMessage(payload));
      });
    }
    player.addListener("autoplay_failed", () => {
      if (current()) this.emitError("autoplay", "autoplay_failed");
    });
    await this.connect();
  }

  /**
   * Asks main for a token. null means main has none to give (signed out, sign in again): that is an authentication
   * error. A rejection is a transient failure in main (offline, Spotify unreachable): retry with backoff and say
   * nothing, so a network blip does not recreate the player or exhaust its authentication retries.
   */
  private requestToken(generation: number, callback: (token: string) => void, attempt: number): void {
    this.env.bridge.getToken().then(
      token => {
        if (generation !== this.generation) return;
        if (token) callback(token);
        else this.emitError("authentication", "no-token");
      },
      () => {
        if (generation !== this.generation) return;
        const delay = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)];
        this.env.setTimeout(() => {
          if (generation === this.generation) this.requestToken(generation, callback, attempt + 1);
        }, delay);
      }
    );
  }

  private async connect(): Promise<void> {
    const player = this.player;
    if (!player || this.connecting) return;
    this.connecting = true;
    this.sdkRejected = false;
    const generation = this.generation;
    let connected: boolean;
    try {
      connected = await player.connect();
    } catch {
      connected = false;
    } finally {
      // A newer player (dropPlayer) owns the flag now: leave it alone.
      if (generation === this.generation) this.connecting = false;
    }
    if (generation !== this.generation) return;
    // connect() resolves true once the SDK accepted the connection request; "ready" follows. A false result after
    // an SDK error (rejected token, no Premium, no EME) is not retried here: main handles those (EngineHost).
    // The SDK resolves connect() just before it emits the error, so wait a moment before treating it as offline.
    if (connected) return;
    this.clearRetry();
    this.retryTimer = this.env.setTimeout(() => {
      this.retryTimer = null;
      if (generation === this.generation && !this.sdkRejected && !this.deviceId) this.failed("connect-failed", () => this.connect());
    }, CONNECT_ERROR_GRACE_MS);
  }

  private dropPlayer(): void {
    const player = this.player;
    this.player = null;
    this.deviceId = null;
    // A connect() of the old player may still be pending (e.g. offline); it must not block the next player's.
    this.connecting = false;
    this.clearNotReady();
    if (!player) return;
    for (const event of ["ready", "not_ready", "player_state_changed", "autoplay_failed", ...Object.keys(SDK_ERRORS)]) {
      try {
        player.removeListener(event);
      } catch {
        // Ignore: the player is being discarded.
      }
    }
    try {
      player.disconnect();
    } catch {
      // Ignore.
    }
  }

  /** Disconnect and connect again; recreate also replaces the Spotify.Player (and its iframe). */
  private async reconnect(recreate: boolean): Promise<void> {
    this.clearRetry();
    if (!this.sdk) return this.loadSdk();
    if (recreate || !this.player) return this.createPlayer();
    try {
      this.player.disconnect();
    } catch {
      // Ignore.
    }
    this.deviceId = null;
    await this.connect();
  }

  /** A transient failure (network): retry with backoff; reported to main after a few failures. */
  private failed(message: string, retry: () => Promise<void>): void {
    this.failures++;
    if (this.failures >= REPORT_AFTER_FAILURES) this.emitError("initialization", message);
    this.clearRetry();
    const delay = RETRY_DELAYS_MS[Math.min(this.failures - 1, RETRY_DELAYS_MS.length - 1)];
    this.retryTimer = this.env.setTimeout(() => {
      this.retryTimer = null;
      void retry();
    }, delay);
  }

  private clearRetry(): void {
    if (this.retryTimer !== null) this.env.clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  /** The SDK normally re-registers on its own after not_ready; if it does not, reconnect, then recreate. */
  private watchNotReady(): void {
    this.clearNotReady();
    this.notReadyTimer = this.env.setTimeout(() => {
      if (this.deviceId) return;
      void this.reconnect(false);
      this.notReadyTimer = this.env.setTimeout(() => {
        this.notReadyTimer = null;
        if (!this.deviceId) void this.reconnect(true);
      }, NOT_READY_RECREATE_MS);
    }, NOT_READY_RECONNECT_MS);
  }

  private clearNotReady(): void {
    if (this.notReadyTimer !== null) this.env.clearTimeout(this.notReadyTimer);
    this.notReadyTimer = null;
  }

  private emitError(kind: EngineErrorKind, message: string): void {
    this.env.bridge.emit({ type: "error", kind, message });
  }

  // ---------------------------------------------------------------- commands

  public async handleCommand(command: EngineCommand): Promise<void> {
    const player = this.player;
    switch (command.type) {
      case "connect":
        if (!player) return this.loadSdk();
        return this.connect();
      case "disconnect":
        this.clearRetry();
        this.clearNotReady();
        this.deviceId = null;
        player?.disconnect();
        return;
      case "reconnect":
        return this.reconnect(command.recreate);
      case "setVolume":
        this.config = { ...this.config, volume: command.volume };
        await player?.setVolume(command.volume).catch((): undefined => undefined);
        return;
      case "setName":
        this.config = { ...this.config, deviceName: command.name };
        await player?.setName(command.name).catch((): undefined => undefined);
        return;
      case "activateElement":
        await player?.activateElement().catch((): undefined => undefined);
        return;
      case "player": {
        const ok = player && this.deviceId ? await this.runPlayer(player, command.action, command.value) : false;
        this.env.bridge.emit({ type: "result", requestId: command.requestId, ok });
        return;
      }
    }
  }

  private async runPlayer(player: SdkPlayer, action: EnginePlayerAction, value?: number): Promise<boolean> {
    try {
      switch (action) {
        case "togglePlay":
          await player.togglePlay();
          break;
        case "pause":
          await player.pause();
          break;
        case "resume":
          await player.resume();
          break;
        case "seek":
          await player.seek(Math.max(0, Math.floor(value ?? 0)));
          break;
        case "nextTrack":
          await player.nextTrack();
          break;
        case "previousTrack":
          await player.previousTrack();
          break;
        case "setVolume": {
          const volume = Math.max(0, Math.min(1, value ?? 1));
          await player.setVolume(volume);
          this.config = { ...this.config, volume };
          break;
        }
      }
      return true;
    } catch {
      return false;
    }
  }
}
