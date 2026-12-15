import { EventEmitter } from "events";
import type Conf from "conf";
import type MemoryStore from "../memory-store";
import type { EngineHandle } from "../engine/types";
import type { MemoryStoreSchema, StoreSchema } from "../../shared/store/schema";
import type {
  BrowsePage,
  BrowseResult,
  CommandResult,
  ContextItemsPage,
  MediaItem,
  PlaybackDevice,
  PlaybackProviderId,
  PlayerCommand,
  PlayerSnapshot
} from "../../shared/playback";

/** What the application gives the provider. Providers must not reach into application.ts. */
export interface PlaybackProviderContext {
  readonly store: Conf<StoreSchema>;
  readonly memoryStore: MemoryStore<MemoryStoreSchema>;
  /**
   * Spotlight's built-in engine (a Connect device on this computer). Absent in tests and when the app runs without
   * one; the provider then behaves like a pure remote control.
   */
  readonly engine?: EngineHandle | null;
}

export type PlaybackProviderEvents = {
  /** A partial (or full) snapshot. The PlaybackManager merges it into the player-state-store. */
  snapshot: [Partial<PlayerSnapshot>];
};

/**
 * The way Spotlight plays music. There is exactly one provider (ConnectProvider: Web API control, with the
 * built-in engine as the default device).
 *
 * Lifecycle: start() at app start, stop() when the app quits.
 * A provider reports state only by emitting "snapshot"; it never writes the player-state-store directly.
 * execute() must validate preconditions itself and must not throw for ordinary "can't do that now" cases.
 */
export interface PlaybackProvider {
  readonly id: PlaybackProviderId;

  start(): Promise<void>;
  stop(): Promise<void>;
  execute(command: PlayerCommand): Promise<void>;

  on<K extends keyof PlaybackProviderEvents>(event: K, listener: (...args: PlaybackProviderEvents[K]) => void): this;
  off<K extends keyof PlaybackProviderEvents>(event: K, listener: (...args: PlaybackProviderEvents[K]) => void): this;

  /** Like execute(), but reports whether the command worked (and why not). */
  executeChecked?(command: PlayerCommand): Promise<CommandResult>;

  // Optional capabilities. The manager returns an empty result when a provider lacks one.

  /** Search. null when there is nothing to show (e.g. signed out). */
  search?(query: string): Promise<BrowseResult>;
  /** Browse a top-level page. Same null convention as search. */
  browse?(page: BrowsePage): Promise<BrowseResult>;
  /** Spotify Connect devices available to the account (the engine is marked isEngine). */
  listDevices?(): Promise<PlaybackDevice[]>;
  /** The user's playlists (companion server /playlists). */
  listPlaylists?(): Promise<MediaItem[]>;
  /** A queue view (Small Display "Up Next") opened or closed; providers may refresh the queue more eagerly while watched. */
  setQueueWatched?(watched: boolean): void;
  /** Whether any window that shows live playback progress is visible; providers may poll more slowly while none is. */
  setPollingVisibility?(visible: boolean): void;
  /** One page of an album's / playlist's / artist's / Liked Songs' contents (null when not available). */
  getContextItems?(uri: string, offset?: number): Promise<ContextItemsPage | null>;
  /** Which songs/albums are in the user's library; null when unknown. */
  libraryContains?(uris: string[]): Promise<boolean[] | null>;
  /** Save (true) or remove (false) a song, episode or album in the library. */
  setSaved?(uri: string, saved: boolean): Promise<CommandResult>;
}

/** Convenience base class with a typed emitter. Providers may extend it. */
export abstract class BasePlaybackProvider extends EventEmitter<PlaybackProviderEvents> implements PlaybackProvider {
  public abstract readonly id: PlaybackProviderId;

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
