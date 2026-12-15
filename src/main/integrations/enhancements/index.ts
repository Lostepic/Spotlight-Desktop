import { app, safeStorage } from "electron";
import Conf from "conf";
import fs from "fs/promises";
import path from "path";
import log from "electron-log";
import playerStateStore from "../../player-state-store";
import { currentProgressMs, PlaybackState, PlayerSnapshot, Track, pickArtwork } from "../../../shared/playback";
import { spotifyWebLink } from "../../music-access";
import { StoreSchema } from "~shared/store/schema";
import { ListeningSession, scrobbleThresholdReached } from "../listening-session";
import { LastFmScrobbler } from "../lastfm";
import { fetchArtwork } from "../artwork";
import { writeFileAtomic } from "../atomic-write";

/** Folder in Documents with now-playing.txt, now-playing.json and now-playing-artwork.jpg (for OBS and similar). */
export const NOW_PLAYING_EXPORT_FOLDER = "Spotlight Desktop";
const ARTWORK_FILE = "now-playing-artwork.jpg";
const EXPORT_INTERVAL_MS = 1_000;

type ScrobbleType = "playing_now" | "single";

/** Spotify serves podcast episodes too. Scrobblers only take music, as Spotify's own Last.fm link does. */
function scrobblable(track: Track | null): track is Track {
  return !!track?.title && !!track.artists?.length && track.kind !== "episode" && !track.uri?.startsWith("spotify:episode:");
}

/**
 * Identity of a play for the listening session. A provider can publish a track's URI a
 * moment after its title (or not at all when Spotify's markup changes), so plays are keyed by title and
 * artists rather than by URI; a late URI must not start a new play.
 */
function sessionView(state: PlayerSnapshot): PlayerSnapshot {
  const track = state.track;
  if (!track?.title) return { ...state, track: null };
  return { ...state, track: { ...track, uri: `meta:${track.title.trim().toLowerCase()}|${(track.artists ?? []).join(",").toLowerCase()}` } };
}

/** Now-playing export (OBS), ListenBrainz and Last.fm scrobbling, and local telemetry. Works with both playback providers. */
export default class Enhancements {
  private store: Conf<StoreSchema>;
  private integrationSettings: StoreSchema["integrations"];
  private currentUri = "";
  private lastExport = 0;
  private exportTimer: NodeJS.Timeout | null = null;
  private lastExportText = "";
  private lastExportPayload = "";
  private exportInProgress = false;
  private exportDirectoryReady = false;
  private exportedArtworkUrl: string | null = null;
  private artworkInProgress: string | null = null;
  private lastTelemetryWrite = 0;
  private lastProgress = 0;
  private listeningSession = new ListeningSession();
  private listenSequence = 0;
  private listenSubmitted = false;
  private playingNowSent = false;
  private lastFmSubmitted = false;
  private lastFmNowPlayingSent = false;
  private lastFm: LastFmScrobbler | null = null;
  private telemetry = { launches: 1, tracksPlayed: 0, bufferingEvents: 0, playbackSeconds: 0, lastUpdated: "" };
  private previousState: PlayerSnapshot | null = null;

  public provide(store: Conf<StoreSchema>): void {
    this.store = store;
    this.lastFm = new LastFmScrobbler(store);
    this.integrationSettings = store.get("integrations");
    store.onDidChange("integrations", value => {
      if (!value) return;
      const previous = this.integrationSettings;
      if (value.listenBrainzEnabled !== previous.listenBrainzEnabled) {
        this.listenSubmitted = false;
        this.playingNowSent = false;
      }
      if (value.lastFmEnabled !== previous.lastFmEnabled || value.lastFmSessionKey !== previous.lastFmSessionKey) {
        this.lastFmSubmitted = false;
        this.lastFmNowPlayingSent = false;
      }
      // Queued scrobbles belong to the account that was signed in when they were played.
      if (value.lastFmApiKey !== previous.lastFmApiKey || (previous.lastFmSessionKey && value.lastFmSessionKey !== previous.lastFmSessionKey)) {
        this.lastFm?.clear();
      }
      if (!value.nowPlayingExportEnabled && this.exportTimer) {
        clearTimeout(this.exportTimer);
        this.exportTimer = null;
      }
      this.integrationSettings = value;
    });
    playerStateStore.addEventListener(state => void this.onState(state));
  }

  private async onState(state: PlayerSnapshot): Promise<void> {
    const settings = this.integrationSettings;
    const track = state.track;
    const uri = track?.uri ?? "";
    const progress = currentProgressMs(state) / 1000;
    this.listeningSession.update(sessionView(state));
    if (this.listenSequence !== this.listeningSession.sequence) {
      this.listenSequence = this.listeningSession.sequence;
      this.listenSubmitted = false;
      this.playingNowSent = false;
      this.lastFmSubmitted = false;
      this.lastFmNowPlayingSent = false;
    }

    if (uri && uri !== this.currentUri) {
      this.currentUri = uri;
      this.lastProgress = 0;
      this.telemetry.tracksPlayed++;
    }

    if (settings.nowPlayingExportEnabled) this.scheduleExport(state);

    if (scrobblable(track) && state.state === PlaybackState.Playing) {
      const duration = track.durationMs / 1000;
      const reached = scrobbleThresholdReached(duration, this.listeningSession.listenedSeconds);
      if (settings.listenBrainzEnabled) {
        if (!this.playingNowSent) {
          this.playingNowSent = true;
          void this.submitListen(state, "playing_now");
        }
        if (reached && !this.listenSubmitted) {
          this.listenSubmitted = true;
          void this.submitListen(state, "single");
        }
      }
      if (settings.lastFmEnabled) {
        if (!this.lastFmNowPlayingSent) {
          this.lastFmNowPlayingSent = true;
          void this.submitLastFm(state, "playing_now");
        }
        if (reached && !this.lastFmSubmitted) {
          this.lastFmSubmitted = true;
          void this.submitLastFm(state, "single");
        }
      }
    }

    if (settings.localTelemetryEnabled) {
      if (state.state === PlaybackState.Buffering && this.previousState?.state !== PlaybackState.Buffering) this.telemetry.bufferingEvents++;
      const progressDelta = progress - this.lastProgress;
      if (state.state === PlaybackState.Playing && progressDelta > 0 && progressDelta < 15) this.telemetry.playbackSeconds += progressDelta;
      if (Date.now() - this.lastTelemetryWrite >= 30_000) {
        this.lastTelemetryWrite = Date.now();
        void this.writeTelemetry();
      }
    }
    this.lastProgress = progress;
    this.previousState = state;
  }

  /** At most one export per interval, always followed by one for the latest state (e.g. a pause). */
  private scheduleExport(state: PlayerSnapshot): void {
    const wait = EXPORT_INTERVAL_MS - (Date.now() - this.lastExport);
    if (wait <= 0 && !this.exportTimer) {
      void this.exportNowPlaying(state);
      return;
    }
    if (this.exportTimer) return;
    this.exportTimer = setTimeout(
      () => {
        this.exportTimer = null;
        if (this.integrationSettings?.nowPlayingExportEnabled) void this.exportNowPlaying(playerStateStore.getState());
      },
      Math.max(wait, 50)
    );
  }

  private exportDirectory(): string {
    return path.join(app.getPath("documents"), NOW_PLAYING_EXPORT_FOLDER);
  }

  private async exportNowPlaying(state: PlayerSnapshot): Promise<void> {
    if (this.exportInProgress) return;
    this.lastExport = Date.now();
    const directory = this.exportDirectory();
    const track = state.track;
    const artworkUrl = pickArtwork(track?.artwork, 600) || track?.artworkUrl || "";
    const payload = {
      title: track?.title ?? "",
      artist: track?.artists?.join(", ") ?? "",
      artists: track?.artists ?? [],
      album: track?.album ?? "",
      uri: track?.uri ?? "",
      url: (track?.uri && spotifyWebLink(track.uri)) || "",
      artwork: artworkUrl,
      artworkFile: artworkUrl ? path.join(directory, ARTWORK_FILE) : "",
      duration: Math.round((track?.durationMs ?? 0) / 1000),
      progress: Math.floor(currentProgressMs(state) / 1000),
      playing: state.state === PlaybackState.Playing,
      kind: track?.kind ?? "track",
      provider: state.provider,
      device: state.device?.name ?? ""
    };
    const signature = JSON.stringify(payload);
    if (signature === this.lastExportPayload) return;
    const text = payload.title ? `${payload.artist} — ${payload.title}` : "";
    this.exportInProgress = true;
    try {
      if (!this.exportDirectoryReady) {
        await fs.mkdir(directory, { recursive: true });
        this.exportDirectoryReady = true;
      }
      const writes: Array<Promise<void>> = [
        this.atomicWrite(directory, "now-playing.json", JSON.stringify({ ...payload, updatedAt: new Date().toISOString() }, null, 2))
      ];
      if (text !== this.lastExportText) {
        writes.push(this.atomicWrite(directory, "now-playing.txt", text));
      }
      const results = await Promise.allSettled(writes);
      const failed = results.find(result => result.status === "rejected");
      if (failed?.status === "rejected") throw failed.reason;
      this.lastExportText = text;
      this.lastExportPayload = signature;
    } catch (error) {
      this.exportDirectoryReady = false;
      log.warn("Now-playing export failed", error);
    } finally {
      this.exportInProgress = false;
    }
    void this.exportArtwork(directory, artworkUrl);
  }

  private async atomicWrite(directory: string, name: string, value: string | Buffer): Promise<void> {
    const destination = path.join(directory, name);
    await fs.writeFile(destination + ".tmp", value, typeof value === "string" ? "utf8" : undefined);
    await fs.rename(destination + ".tmp", destination);
  }

  /** Keeps now-playing-artwork.jpg in step with the track. Removed when there is no artwork, so OBS never shows a stale cover. */
  private async exportArtwork(directory: string, url: string): Promise<void> {
    if (url === this.exportedArtworkUrl || url === this.artworkInProgress) return;
    this.artworkInProgress = url;
    try {
      if (!url) {
        await fs.rm(path.join(directory, ARTWORK_FILE), { force: true });
      } else {
        const data = await fetchArtwork(url);
        // A newer track may have started while this one downloaded.
        if (this.artworkInProgress !== url) return;
        await this.atomicWrite(directory, ARTWORK_FILE, data);
      }
      this.exportedArtworkUrl = url;
    } catch (error) {
      log.warn("Now-playing artwork export failed", error instanceof Error ? error.message : error);
    } finally {
      if (this.artworkInProgress === url) this.artworkInProgress = null;
    }
  }

  private getListenBrainzToken(): string | null {
    const encrypted = this.store.get("integrations.listenBrainzToken");
    if (typeof encrypted !== "string" || !encrypted || !safeStorage.isEncryptionAvailable()) return null;
    try {
      return safeStorage.decryptString(Buffer.from(encrypted, "hex"));
    } catch {
      return null;
    }
  }

  private async submitLastFm(state: PlayerSnapshot, type: ScrobbleType): Promise<void> {
    const track = state.track;
    if (!this.lastFm || !track) return;
    if (type === "playing_now") await this.lastFm.nowPlaying(track);
    else await this.lastFm.scrobble(track, this.listeningSession.startedAt);
  }

  private async submitListen(state: PlayerSnapshot, listenType: ScrobbleType): Promise<void> {
    const token = this.getListenBrainzToken();
    const track = state.track;
    if (!token || !track?.title || !track.artists?.length) return;
    const albumLink = track.albumId ? spotifyWebLink(`spotify:album:${track.albumId}`) : null;
    const listen = {
      track_metadata: {
        artist_name: track.artists.join(", "),
        track_name: track.title,
        release_name: track.album || undefined,
        additional_info: {
          artist_names: track.artists,
          origin_url: spotifyWebLink(track.uri) ?? undefined,
          spotify_id: spotifyWebLink(track.uri) ?? undefined,
          spotify_album_id: albumLink ?? undefined,
          duration_ms: track.durationMs || undefined,
          // The built-in engine plays in Spotlight itself; any other Connect device (e.g. the official app) is Spotify's.
          media_player: state.device?.isEngine ? "Spotlight Desktop" : "Spotify",
          music_service: "spotify.com",
          submission_client: "Spotlight Desktop",
          submission_client_version: app.getVersion()
        }
      },
      ...(listenType === "single" ? { listened_at: Math.floor(this.listeningSession.startedAt / 1000) } : {})
    };
    try {
      const response = await fetch("https://api.listenbrainz.org/1/submit-listens", {
        method: "POST",
        signal: AbortSignal.timeout(8_000),
        headers: { "Authorization": `Token ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ listen_type: listenType, payload: [listen] })
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
    } catch (error) {
      log.warn("ListenBrainz submission failed", error instanceof Error ? error.message : error);
    }
  }

  private async writeTelemetry(): Promise<void> {
    this.telemetry.lastUpdated = new Date().toISOString();
    try {
      await writeFileAtomic(path.join(app.getPath("userData"), "local-performance.json"), JSON.stringify(this.telemetry, null, 2));
    } catch (error) {
      log.warn("Local telemetry write failed", error);
    }
  }
}
