import { EventEmitter } from "events";
import type { IpcMainEvent, IpcMainInvokeEvent, WebContentsView } from "electron";
import type Conf from "conf";
import type MemoryStore from "../memory-store";
import type { MemoryStoreSchema, StoreSchema } from "../../shared/store/schema";
import type { BrowsePage, BrowseResult, MediaItem, PlaybackDevice, PlaybackProviderId, PlayerCommand, PlayerSnapshot } from "../../shared/playback";

/** What the application gives every provider. Providers must not reach into application.ts. */
export interface PlaybackProviderContext {
  readonly store: Conf<StoreSchema>;
  readonly memoryStore: MemoryStore<MemoryStoreSchema>;
  /** The embedded open.spotify.com view. null while it is (re)created, crashed, or in connect mode. */
  getPlayerView(): WebContentsView | null;
  /** True when an IPC event comes from the player view's main frame on open.spotify.com. */
  isPlayerViewSender(event: IpcMainEvent | IpcMainInvokeEvent): boolean;
}

export type PlaybackProviderEvents = {
  /** A partial (or full) snapshot. The PlaybackManager merges it into the player-state-store. */
  snapshot: [Partial<PlayerSnapshot>];
};

/**
 * One way of playing music. Exactly one provider is active at a time (setting playback.mode).
 *
 * Lifecycle: start() is called when the provider becomes active, stop() when it is replaced or the app quits.
 * A provider reports state only by emitting "snapshot"; it never writes the player-state-store directly.
 * execute() must validate preconditions itself and must not throw for ordinary "can't do that now" cases.
 */
export interface PlaybackProvider {
  readonly id: PlaybackProviderId;
  /** True when this provider needs the embedded open.spotify.com view (the web player). */
  readonly usesPlayerView: boolean;

  start(): Promise<void>;
  stop(): Promise<void>;
  execute(command: PlayerCommand): Promise<void>;

  on<K extends keyof PlaybackProviderEvents>(event: K, listener: (...args: PlaybackProviderEvents[K]) => void): this;
  off<K extends keyof PlaybackProviderEvents>(event: K, listener: (...args: PlaybackProviderEvents[K]) => void): this;

  // Optional capabilities. The manager returns an empty result when a provider lacks one.

  /** Search. Return null when the provider showed the results itself (the web player navigates its view). */
  search?(query: string): Promise<BrowseResult>;
  /** Browse a top-level page. Same null convention as search. */
  browse?(page: BrowsePage): Promise<BrowseResult>;
  /** Spotify Connect devices available to the account. */
  listDevices?(): Promise<PlaybackDevice[]>;
  /** The user's playlists (companion server /playlists). */
  listPlaylists?(): Promise<MediaItem[]>;
  /** Called when the embedded player view was created or replaced (web provider only). */
  playerViewChanged?(): void;
  /** A queue view (Small Display "Up Next") opened or closed; providers may refresh the queue more eagerly while watched. */
  setQueueWatched?(watched: boolean): void;
}

/** Convenience base class with a typed emitter. Providers may extend it. */
export abstract class BasePlaybackProvider extends EventEmitter<PlaybackProviderEvents> implements PlaybackProvider {
  public abstract readonly id: PlaybackProviderId;
  public abstract readonly usesPlayerView: boolean;

  constructor(protected readonly context: PlaybackProviderContext) {
    super();
  }

  public abstract start(): Promise<void>;
  public abstract stop(): Promise<void>;
  public abstract execute(command: PlayerCommand): Promise<void>;

  protected emitSnapshot(snapshot: Partial<PlayerSnapshot>): void {
    this.emit("snapshot", snapshot);
  }
}
