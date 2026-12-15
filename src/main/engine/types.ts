import type { EnginePlayerAction, EnginePlayerState, EngineStatus } from "../../shared/engine";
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
  /** The computer woke up from sleep while the engine was registered: the SDK's state and Spotify's device list may be stale. */
  resumed: [];
};

/** control(): true = done, false = failed or not possible (safe to use the Web API instead), "timeout" = no answer (the call may still have happened). */
export type EngineControlResult = boolean | "timeout";

/**
 * What the playback provider may use of the engine. Implemented by EngineHost; tests pass a fake.
 * The provider starts playback on the engine through the Web API (device id = deviceId), like on any other Connect
 * device. While the engine is the active device it uses control() for instant play/pause/seek/skip/volume and
 * playerState for instant state, and still polls the Web API (more slowly) for likes, devices and the full queue.
 */
export interface EngineHandle {
  /** Setting engine.enabled. */
  readonly enabled: boolean;
  /** Setting engine.autoActivate: play on the engine when nothing is active. */
  readonly autoActivate: boolean;
  /** The engine's Connect device id while it is ready, otherwise null. */
  readonly deviceId: string | null;
  readonly status: EngineStatus;
  /** The SDK's last player state while the engine is ready; null when playback is not on the engine. */
  readonly playerState: EnginePlayerState | null;
  /**
   * An SDK player call on the engine. Resolves false when the engine is not ready or the call failed (callers fall
   * back to the Web API) and "timeout" when it did not answer: next/previous may have been applied, so callers poll
   * instead of sending them again. value: seek position in ms, or volume 0..1.
   */
  control(action: EnginePlayerAction, value?: number): Promise<EngineControlResult>;
  /**
   * The engine's device is missing from /me/player/devices: recreate the player (throttled inside). force = Spotify
   * itself said the device does not exist (404): skip the grace period after registering.
   */
  recover(reason: string, force?: boolean): void;
  /**
   * Resolves with the device id once the engine is ready, or null after timeoutMs or right away when it cannot
   * become ready (disabled, unsupported, signed out, needs consent, account error).
   */
  whenReady(timeoutMs: number): Promise<string | null>;
  on<K extends keyof EngineHostEvents>(event: K, listener: (...args: EngineHostEvents[K]) => void): this;
  off<K extends keyof EngineHostEvents>(event: K, listener: (...args: EngineHostEvents[K]) => void): this;
}

/** The parts of the Spotify account the engine host needs. */
export type EngineAccount = Pick<SpotifyAccount, "isSignedIn" | "hasEngineScopes" | "getAccessToken" | "status" | "on" | "off">;
