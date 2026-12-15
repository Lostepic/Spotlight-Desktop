import { EventEmitter } from "events";
import { emptySnapshot, PlaybackProviderId, PlayerSnapshot } from "../../shared/playback";

export { PlaybackState, RepeatMode } from "../../shared/playback";
export type { PlayerSnapshot, Track, Queue, QueueItem } from "../../shared/playback";

/** Kept as an alias so integrations written against the old store read naturally. */
export type PlayerState = PlayerSnapshot;

/**
 * Holds the provider-neutral snapshot of whatever the active playback provider reports.
 * Only the PlaybackManager writes to it. Everything else reads getState() or subscribes.
 *
 * Snapshots are immutable: update() replaces top-level fields, so listeners can compare
 * identities (e.g. `previous.queue === next.queue`) to skip work.
 */
class PlayerStateStore {
  private state: PlayerSnapshot = emptySnapshot("connect");
  private eventEmitter = new EventEmitter();

  constructor() {
    this.eventEmitter.setMaxListeners(50);
    this.eventEmitter.on("error", error => {
      console.log("PlayerStateStore EventEmitter threw an error", error);
    });
  }

  public getState(): PlayerSnapshot {
    return this.state;
  }

  /** Merge a partial snapshot from the active provider and notify listeners. */
  public update(partial: Partial<PlayerSnapshot>): void {
    const next: PlayerSnapshot = { ...this.state, ...partial };
    if (partial.progressMs !== undefined && partial.progressUpdatedAt === undefined) next.progressUpdatedAt = Date.now();
    this.state = Object.freeze(next) as PlayerSnapshot;
    this.eventEmitter.emit("stateChanged", this.state);
  }

  /** Clear everything, e.g. when the active provider changes. */
  public reset(provider: PlaybackProviderId): void {
    this.state = Object.freeze(emptySnapshot(provider)) as PlayerSnapshot;
    this.eventEmitter.emit("stateChanged", this.state);
  }

  public addEventListener(listener: (state: PlayerSnapshot) => void): void {
    this.eventEmitter.addListener("stateChanged", listener);
  }

  public removeEventListener(listener: (state: PlayerSnapshot) => void): void {
    this.eventEmitter.removeListener("stateChanged", listener);
  }
}

export default new PlayerStateStore();
