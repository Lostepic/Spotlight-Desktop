import { currentProgressMs, PlaybackState, PlayerSnapshot } from "../../shared/playback";

/** Tracks one play using observed playback, rather than a timer or seek position. Times are in seconds. */
export class ListeningSession {
  public sequence = 0;
  public listenedSeconds = 0;
  public startedAt = 0;
  private trackUri = "";
  private lastProgress = 0;
  private lastUpdate = 0;
  private wasPlaying = false;

  public update(state: PlayerSnapshot, now = Date.now()): void {
    const track = state.track;
    // Interpolated: the provider only republishes progressMs every few seconds or on drift.
    const progress = currentProgressMs(state, now) / 1000;
    const playing = state.state === PlaybackState.Playing;
    if (!track?.uri) {
      this.wasPlaying = false;
      this.lastUpdate = now;
      return;
    }

    const duration = track.durationMs / 1000;
    const restarted = duration > 0 && this.lastProgress >= duration - 3 && progress <= 3 && this.lastProgress - progress > duration / 2;
    const newPlay = track.uri !== this.trackUri || restarted;
    if (newPlay) {
      this.sequence++;
      this.listenedSeconds = 0;
      this.startedAt = playing ? now : 0;
      this.trackUri = track.uri;
    } else {
      const elapsed = Math.max(0, (now - this.lastUpdate) / 1000);
      const delta = progress - this.lastProgress;
      // Exclude seeks, buffering and long gaps caused by sleep or suspension.
      if (this.wasPlaying && delta >= 0 && delta <= elapsed + 2) {
        this.listenedSeconds += Math.min(delta, elapsed, 10);
      }
    }
    if (!this.startedAt && playing) this.startedAt = now;
    // Metadata, volume and queue events can repeat the same progress sample.
    // Preserve the clock until playback advances or changes state.
    if (newPlay || progress !== this.lastProgress || playing !== this.wasPlaying) this.lastUpdate = now;
    this.lastProgress = progress;
    this.wasPlaying = playing;
  }
}

/**
 * Standard scrobbling rule (Last.fm and ListenBrainz): the track is longer than 30 seconds and has been
 * listened to for half its length or four minutes, whichever comes first. Seconds.
 */
export function scrobbleThresholdReached(durationSeconds: number, listenedSeconds: number): boolean {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 30) return false;
  return listenedSeconds >= Math.min(durationSeconds / 2, 240);
}
