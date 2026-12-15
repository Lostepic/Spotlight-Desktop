import { normaliseName, playCounts, type HistoryEntry } from "../../shared/history";
import { PlaybackState, pickArtwork, type PlayerSnapshot, type Track } from "../../shared/playback";
import { ListeningSession } from "../integrations/listening-session";

// Turns player-state-store snapshots (either provider) into counted plays.
//
// Listening time comes from ListeningSession (the scrobbling logic: observed progress only, seeks,
// buffering and sleep gaps excluded). A play is written when it ends (another track starts, the
// same track restarts, or flush() at quit) and only if playCounts() agrees: 30 s, or half of a
// short track. The provider only republishes progress on drift, so a timer samples the
// interpolated progress every few seconds while playing.

export type SnapshotSource = {
  getState(): PlayerSnapshot;
  addEventListener(listener: (state: PlayerSnapshot) => void): void;
  removeEventListener(listener: (state: PlayerSnapshot) => void): void;
};

const TICK_MS = 5_000;

type Pending = { track: Track; provider: HistoryEntry["provider"]; startedAt: number; contextUri?: string };

/**
 * Session identity uses the title and artists rather than the URI: the web player can expose the
 * URI a moment after the title, which must not split one play into two.
 */
function sessionKey(track: Track): string {
  return `${normaliseName(track.title)}|${track.artists.map(normaliseName).join(",")}`;
}

export function entryFromTrack(pending: Pending, listenedMs: number): HistoryEntry {
  const { track } = pending;
  const entry: HistoryEntry = {
    playedAt: pending.startedAt,
    listenedMs: Math.round(listenedMs),
    durationMs: Math.max(0, Math.round(track.durationMs || 0)),
    uri: /^spotify:(track|episode):[A-Za-z0-9]{22}$/.test(track.uri) ? track.uri : "",
    title: track.title,
    artists: track.artists.filter(Boolean),
    album: track.album || "",
    provider: pending.provider,
    kind: track.kind === "episode" || track.uri.startsWith("spotify:episode:") ? "episode" : "track"
  };
  if (track.albumId) entry.albumId = track.albumId;
  const artwork = pickArtwork(track.artwork, 200) || track.artworkUrl || "";
  if (/^https:\/\//.test(artwork)) entry.artworkUrl = artwork;
  if (pending.contextUri && /^spotify:/.test(pending.contextUri)) entry.contextUri = pending.contextUri;
  return entry;
}

export class HistoryRecorder {
  private session = new ListeningSession();
  private sequence = 0;
  private pending: Pending | null = null;
  private lastState: PlayerSnapshot | null = null;
  private lastKey = "";
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly listener = (state: PlayerSnapshot) => this.update(state);
  private stopSource: (() => void) | null = null;

  constructor(
    private readonly sink: (entry: HistoryEntry) => void,
    private readonly enabled: () => boolean,
    private readonly clock: () => number = Date.now
  ) {}

  public start(source: SnapshotSource): void {
    source.addEventListener(this.listener);
    this.update(source.getState());
    this.timer = setInterval(() => {
      const state = source.getState();
      if (state.state === PlaybackState.Playing) this.update(state);
    }, TICK_MS);
    this.timer.unref?.();
    this.stopSource = () => source.removeEventListener(this.listener);
  }

  public stop(): void {
    this.stopSource?.();
    this.stopSource = null;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Identity of the play in progress, for the session (title/artists based). */
  private view(state: PlayerSnapshot): PlayerSnapshot {
    if (!state.track?.title) return { ...state, track: null };
    return { ...state, track: { ...state.track, uri: sessionKey(state.track) } };
  }

  public update(state: PlayerSnapshot, now = this.clock()): void {
    if (!this.enabled()) {
      this.pending = null;
      this.lastState = state;
      this.session.update(this.view(state), now);
      this.sequence = this.session.sequence;
      return;
    }
    const key = state.track?.title ? sessionKey(state.track) : "";
    // Account for listening up to now on the previous track before switching (Connect interpolates).
    if (this.lastState && key && key !== this.lastKey) this.session.update(this.view(this.lastState), now);
    const listenedBefore = this.session.listenedSeconds;
    this.session.update(this.view(state), now);
    if (this.session.sequence !== this.sequence) {
      this.sequence = this.session.sequence;
      this.finish(listenedBefore * 1000);
      this.pending = state.track ? { track: state.track, provider: state.provider, startedAt: now, contextUri: state.context?.uri } : null;
    } else if (this.pending && state.track && key === this.lastKey) {
      // Same play: keep the richest metadata (the web player fills the URI and artwork late).
      this.pending.track = {
        ...state.track,
        uri: state.track.uri || this.pending.track.uri,
        artwork: state.track.artwork?.length ? state.track.artwork : this.pending.track.artwork
      };
      if (!this.pending.contextUri && state.context?.uri) this.pending.contextUri = state.context.uri;
    }
    // The play starts when playback first runs, not when a paused track appeared.
    if (this.pending && this.session.startedAt) this.pending.startedAt = this.session.startedAt;
    if (key) {
      this.lastKey = key;
      this.lastState = state;
    }
  }

  /** Records the play in progress if it counts (app quit, history disabled). */
  public flush(now = this.clock()): void {
    if (this.lastState && this.lastState.state === PlaybackState.Playing) this.session.update(this.view(this.lastState), now);
    this.finish(this.session.listenedSeconds * 1000);
  }

  private finish(listenedMs: number): void {
    const pending = this.pending;
    this.pending = null;
    if (!pending || !this.enabled()) return;
    if (!playCounts(pending.track.durationMs, listenedMs)) return;
    this.sink(entryFromTrack(pending, listenedMs));
  }
}
