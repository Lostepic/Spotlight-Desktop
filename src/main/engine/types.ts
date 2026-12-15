import type { EnginePlayerState, EngineStatus } from "../../shared/engine";
import type { SpotifyAccount } from "../spotify-api/account";

// OWNER: engine agent (shared with the provider through PlaybackProviderContext.engine).

export type EngineHostEvents = {
  /** Registered as a Connect device ("ready" from the SDK). */
  ready: [deviceId: string];
  /** The device went offline ("not_ready"), or the engine window was closed. */
  notReady: [deviceId: string];
  /** "player_state_changed" (null = playback moved to another device). Faster than polling the Web API. */
  playerState: [state: EnginePlayerState | null];
  /** Every status change (also published as memory key engineStatus). */
  status: [status: EngineStatus];
};

/**
 * What the playback provider may use of the engine. Implemented by EngineHost; tests pass a fake.
 * The provider never talks to the engine window directly: it plays on the engine through the Web API
 * (device id = deviceId), exactly like on any other Connect device.
 */
export interface EngineHandle {
  /** Setting engine.enabled. */
  readonly enabled: boolean;
  /** Setting engine.autoActivate: play on the engine when nothing is active. */
  readonly autoActivate: boolean;
  /** The engine's Connect device id while it is ready, otherwise null. */
  readonly deviceId: string | null;
  readonly status: EngineStatus;
  /**
   * Resolves with the device id once the engine is ready, or null after timeoutMs or right away when it cannot
   * become ready (disabled, unsupported, signed out, needs consent, account error).
   */
  whenReady(timeoutMs: number): Promise<string | null>;
  on<K extends keyof EngineHostEvents>(event: K, listener: (...args: EngineHostEvents[K]) => void): this;
  off<K extends keyof EngineHostEvents>(event: K, listener: (...args: EngineHostEvents[K]) => void): this;
}

/** The parts of the Spotify account the engine host needs. */
export type EngineAccount = Pick<SpotifyAccount, "isSignedIn" | "hasEngineScopes" | "getAccessToken" | "on" | "off">;
