import Conf from "conf";
import log from "electron-log";
import type { StoreSchema } from "~shared/store/schema";
import type { Track } from "../../../shared/playback";
import { LastFmError, LastFmScrobble, LastFmTrack, LASTFM_SCROBBLE_BATCH, scrobble, updateNowPlaying } from "./client";
import { readLastFmSession, writeLastFmSession } from "./credentials";

/** Scrobbles kept while Last.fm is unreachable. Only held in memory. */
const MAX_PENDING = 200;
/** Last.fm rejects scrobbles older than two weeks. */
const MAX_AGE_SECONDS = 14 * 24 * 60 * 60;
const RETRY_DELAY_MS = 60_000;

/**
 * Last.fm metadata from a Spotify track. Last.fm matches on the primary artist (as Spotify's own Last.fm
 * scrobbler does); featured artists are usually part of the track title already.
 */
export function lastFmTrack(track: Track): LastFmTrack | null {
  const artist = track.artists?.find(name => typeof name === "string" && name.trim())?.trim();
  const title = track.title?.trim();
  if (!artist || !title) return null;
  return {
    artist,
    track: title,
    album: track.album?.trim() || undefined,
    duration: track.durationMs > 0 ? Math.round(track.durationMs / 1000) : undefined
  };
}

/** Sends "now playing" updates and scrobbles, keeping failed scrobbles for a later retry. */
export class LastFmScrobbler {
  private pending: LastFmScrobble[] = [];
  private flushing = false;
  private retryTimer: NodeJS.Timeout | null = null;

  constructor(private readonly store: Conf<StoreSchema>) {}

  public get queued(): number {
    return this.pending.length;
  }

  public async nowPlaying(track: Track): Promise<void> {
    const session = readLastFmSession(this.store);
    const metadata = lastFmTrack(track);
    if (!session || !metadata) return;
    try {
      await updateNowPlaying(session, metadata);
    } catch (error) {
      this.handleError(error, "now playing");
    }
  }

  /** startedAt: Date.now() when the play began. */
  public async scrobble(track: Track, startedAt: number): Promise<void> {
    const metadata = lastFmTrack(track);
    if (!metadata || !startedAt) return;
    this.pending.push({ ...metadata, timestamp: Math.floor(startedAt / 1000) });
    if (this.pending.length > MAX_PENDING) this.pending.splice(0, this.pending.length - MAX_PENDING);
    await this.flush();
  }

  /** Drops queued scrobbles, e.g. after signing out or switching accounts. */
  public clear(): void {
    this.pending = [];
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  public async flush(): Promise<void> {
    if (this.flushing) return;
    this.flushing = true;
    try {
      while (this.pending.length) {
        const session = readLastFmSession(this.store);
        if (!session) return;
        const oldest = Math.floor(Date.now() / 1000) - MAX_AGE_SECONDS;
        this.pending = this.pending.filter(entry => entry.timestamp > oldest);
        const batch = this.pending.slice(0, LASTFM_SCROBBLE_BATCH);
        if (!batch.length) return;
        try {
          const ignored = await scrobble(session, batch);
          if (ignored) log.info(`Last.fm ignored ${ignored} scrobble(s)`);
          this.pending.splice(0, batch.length);
        } catch (error) {
          if (!this.handleError(error, "scrobble")) this.pending.splice(0, batch.length);
          return;
        }
      }
    } finally {
      this.flushing = false;
    }
  }

  /** Returns true when the failure is temporary and queued scrobbles should be kept. */
  private handleError(error: unknown, action: string): boolean {
    if (error instanceof LastFmError) {
      log.warn(`Last.fm ${action} failed`, `${error.code} ${error.message}`);
      if (error.invalidSession) {
        // The user revoked access or the API account was removed. Ask them to sign in again.
        writeLastFmSession(this.store, null);
        this.clear();
        return false;
      }
      if (error.retryable) {
        this.scheduleRetry();
        return true;
      }
      return false;
    }
    log.warn(`Last.fm ${action} failed`);
    this.scheduleRetry();
    return true;
  }

  private scheduleRetry(): void {
    if (this.retryTimer || !this.pending.length) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.flush();
    }, RETRY_DELAY_MS);
    this.retryTimer.unref?.();
  }
}
