import { EventEmitter } from "events";
import { emptyLyricsState, linesToPlain, lyricsTrackKey, parseLrc, type LyricsState, type LyricsTrack } from "../../shared/lyrics";
import type { PlayerSnapshot, Track } from "../../shared/playback";
import type { LyricsCache } from "./cache";
import { LrclibError, type LrclibClient, type LrclibResult } from "./lrclib";

// Follows the current track and publishes a LyricsState ("update" event) for the lyrics views.
// Lookups run in the background: cache first, then LRCLIB. A quick skip through several tracks only
// looks up the one that stays (debounced), and a stale lookup never overwrites a newer track.

export type PlayerStoreLike = {
  getState(): PlayerSnapshot;
  addEventListener(listener: (state: PlayerSnapshot) => void): void;
  removeEventListener(listener: (state: PlayerSnapshot) => void): void;
};

export type LyricsServiceOptions = {
  client: Pick<LrclibClient, "lookup">;
  cache: Pick<LyricsCache, "get" | "set" | "delete" | "flush">;
  isEnabled: () => boolean;
  /** Delay before looking up a new track (skipping quickly). 0 in tests. */
  debounceMs?: number;
  log?: (message: string, error?: unknown) => void;
};

/** Errors are remembered briefly so a dead network does not cause a request per state change. */
const ERROR_RETRY_MS = 60_000;

export function trackToLyricsTrack(track: Track | null | undefined): LyricsTrack | null {
  if (!track || !track.title?.trim()) return null;
  return {
    uri: track.uri,
    title: track.title,
    artists: track.artists ?? [],
    album: track.album || undefined,
    durationMs: track.durationMs > 0 ? track.durationMs : undefined,
    kind: track.kind
  };
}

export function resultToState(track: LyricsTrack, result: LrclibResult): LyricsState {
  const state = emptyLyricsState("notFound", track);
  switch (result.kind) {
    case "synced": {
      const lines = parseLrc(result.synced);
      if (lines.length) return { ...state, status: "synced", lines, plain: result.plain || linesToPlain(lines) };
      // Synced text without usable time tags: show it as plain lyrics.
      return { ...state, status: "plain", plain: result.plain || result.synced };
    }
    case "plain":
      return { ...state, status: "plain", plain: result.plain };
    case "instrumental":
      return { ...state, status: "instrumental" };
    default:
      return { ...state, message: "No lyrics found for this song." };
  }
}

function sameMetadata(a: LyricsTrack, b: LyricsTrack): boolean {
  return lyricsTrackKey({ ...a, uri: "" }) === lyricsTrackKey({ ...b, uri: "" });
}

export class LyricsService extends EventEmitter {
  private state: LyricsState = emptyLyricsState();
  private track: LyricsTrack | null = null;
  private controller: AbortController | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private store: PlayerStoreLike | null = null;
  private recentErrors = new Map<string, number>();
  private readonly listener = (snapshot: PlayerSnapshot) => this.onSnapshot(snapshot);

  constructor(private readonly options: LyricsServiceOptions) {
    super();
    this.setMaxListeners(20);
  }

  getState(): LyricsState {
    return this.state;
  }

  /** Follow the player state store. */
  attach(store: PlayerStoreLike): void {
    this.detach();
    this.store = store;
    store.addEventListener(this.listener);
    this.onSnapshot(store.getState());
  }

  detach(): void {
    this.store?.removeEventListener(this.listener);
    this.store = null;
    this.cancel();
  }

  dispose(): void {
    this.detach();
    this.removeAllListeners();
    void this.options.cache.flush();
  }

  /** Re-evaluate after lyrics.enabled changes. */
  settingsChanged(): void {
    const track = this.track;
    this.track = null;
    this.setTrack(track, 0);
  }

  /** Forget the cached result (and recent error) for the current track and look it up again. */
  async refresh(): Promise<void> {
    const track = this.track;
    if (!track) return;
    const key = lyricsTrackKey(track);
    this.recentErrors.delete(key);
    await this.options.cache.delete(key);
    this.track = null;
    this.setTrack(track, 0);
  }

  /**
   * Lyrics for any track (cache, then LRCLIB). Never throws: network failures resolve to an
   * "error" state. Episodes and tracks without a title resolve to "notFound" without a request.
   */
  async getLyrics(track: LyricsTrack, signal?: AbortSignal): Promise<LyricsState> {
    if (!this.options.isEnabled()) return emptyLyricsState("disabled", track);
    if (track.kind === "episode") return { ...emptyLyricsState("notFound", track), message: "Lyrics aren't available for podcasts." };
    const key = lyricsTrackKey(track);
    const cached = await this.options.cache.get(key).catch((): null => null);
    if (cached) return resultToState(track, cached);
    const failedAt = this.recentErrors.get(key);
    if (failedAt && Date.now() - failedAt < ERROR_RETRY_MS) return { ...emptyLyricsState("error", track), message: "Lyrics are unavailable right now." };
    try {
      const result = await this.options.client.lookup(track, signal);
      if (signal?.aborted) return emptyLyricsState("loading", track);
      this.recentErrors.delete(key);
      await this.options.cache.set(key, result).catch(error => this.options.log?.("Lyrics cache write failed", error));
      return resultToState(track, result);
    } catch (error) {
      if (signal?.aborted) return emptyLyricsState("loading", track);
      this.recentErrors.set(key, Date.now());
      if (this.recentErrors.size > 200) this.recentErrors.delete(this.recentErrors.keys().next().value as string);
      this.options.log?.("Lyrics lookup failed", error instanceof LrclibError ? error.message : error);
      return { ...emptyLyricsState("error", track), message: "Lyrics are unavailable right now. Check your connection and try again." };
    }
  }

  private onSnapshot(snapshot: PlayerSnapshot): void {
    const track = trackToLyricsTrack(snapshot.track);
    if (track && this.track && !this.track.uri && track.uri && sameMetadata(track, this.track)) {
      // The web player published the URI a moment after the title: same song, keep the current lookup.
      // Mutated in place: a lookup in flight compares its track object with this.track.
      this.track.uri = track.uri;
      return;
    }
    if (track && this.track && lyricsTrackKey(track) === lyricsTrackKey(this.track)) {
      // Same track. The web player may publish the duration a moment after the title: while the
      // lookup is still waiting, restart it with the duration (it enables LRCLIB's exact /api/get).
      if (this.timer && !this.track.durationMs && track.durationMs) this.setTrack(track, this.options.debounceMs ?? 400);
      return;
    }
    if (!track && !this.track) return;
    this.setTrack(track, this.options.debounceMs ?? 400);
  }

  private cancel(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.controller?.abort();
    this.controller = null;
  }

  private publish(state: LyricsState): void {
    this.state = state;
    this.emit("update", state);
  }

  private setTrack(track: LyricsTrack | null, delayMs: number): void {
    this.cancel();
    this.track = track;
    if (!track) return this.publish(emptyLyricsState());
    if (!this.options.isEnabled()) return this.publish(emptyLyricsState("disabled", track));
    this.publish(emptyLyricsState("loading", track));
    const controller = new AbortController();
    this.controller = controller;
    const run = () => {
      this.timer = null;
      void this.getLyrics(track, controller.signal).then(state => {
        if (controller.signal.aborted || this.track !== track) return;
        this.controller = null;
        this.publish(state);
      });
    };
    if (delayMs > 0) this.timer = setTimeout(run, delayMs);
    else run();
  }
}
