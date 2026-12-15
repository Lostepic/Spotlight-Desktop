import { app, safeStorage } from "electron";
import Conf from "conf";
import fs from "fs/promises";
import path from "path";
import log from "electron-log";
import playerStateStore from "../../player-state-store";
import { PlaybackState, PlayerSnapshot, pickArtwork } from "../../../shared/playback";
import { spotifyWebLink } from "../../music-access";
import { StoreSchema } from "~shared/store/schema";
import { ListeningSession } from "../listening-session";

/** Now-playing export (OBS), ListenBrainz scrobbling and local telemetry. */
export default class Enhancements {
  private store: Conf<StoreSchema>;
  private integrationSettings: StoreSchema["integrations"];
  private currentUri = "";
  private lastExport = 0;
  private lastExportText = "";
  private lastExportPayload = "";
  private exportInProgress = false;
  private exportDirectoryReady = false;
  private lastTelemetryWrite = 0;
  private lastProgress = 0;
  private listeningSession = new ListeningSession();
  private listenSequence = 0;
  private listenSubmitted = false;
  private playingNowSent = false;
  private telemetry = { launches: 1, tracksPlayed: 0, bufferingEvents: 0, playbackSeconds: 0, lastUpdated: "" };
  private previousState: PlayerSnapshot | null = null;

  public provide(store: Conf<StoreSchema>): void {
    this.store = store;
    this.integrationSettings = store.get("integrations");
    store.onDidChange("integrations", value => {
      if (!value) return;
      if (value.listenBrainzEnabled !== this.integrationSettings.listenBrainzEnabled) {
        this.listeningSession = new ListeningSession();
        this.listenSequence = 0;
        this.listenSubmitted = false;
        this.playingNowSent = false;
      }
      this.integrationSettings = value;
    });
    playerStateStore.addEventListener(state => void this.onState(state));
  }

  private async onState(state: PlayerSnapshot): Promise<void> {
    const settings = this.integrationSettings;
    const uri = state.track?.uri ?? "";
    const progress = state.progressMs / 1000;
    this.listeningSession.update(state);
    if (this.listenSequence !== this.listeningSession.sequence) {
      this.listenSequence = this.listeningSession.sequence;
      this.listenSubmitted = false;
      this.playingNowSent = false;
    }

    if (uri && uri !== this.currentUri) {
      this.currentUri = uri;
      this.lastProgress = 0;
      this.telemetry.tracksPlayed++;
    }

    if (settings.nowPlayingExportEnabled && Date.now() - this.lastExport >= 1_000) void this.exportNowPlaying(state);

    const duration = (state.track?.durationMs ?? 0) / 1000;
    if (settings.listenBrainzEnabled && uri && state.state === PlaybackState.Playing) {
      if (!this.playingNowSent) {
        this.playingNowSent = true;
        void this.submitListen(state, "playing_now");
      }
      const threshold = Math.min(duration / 2, 240);
      if (Number.isFinite(duration) && duration > 30 && !this.listenSubmitted && this.listeningSession.listenedSeconds >= threshold) {
        this.listenSubmitted = true;
        void this.submitListen(state, "single");
      }
    }

    if (settings.localTelemetryEnabled) {
      if (state.state === PlaybackState.Buffering && this.previousState?.state !== PlaybackState.Buffering) this.telemetry.bufferingEvents++;
      const progressDelta = progress - this.lastProgress;
      if (state.state === PlaybackState.Playing && progressDelta > 0 && progressDelta < 5) this.telemetry.playbackSeconds += progressDelta;
      if (Date.now() - this.lastTelemetryWrite >= 30_000) {
        this.lastTelemetryWrite = Date.now();
        void this.writeTelemetry();
      }
    }
    this.lastProgress = progress;
    this.previousState = state;
  }

  private async exportNowPlaying(state: PlayerSnapshot): Promise<void> {
    if (this.exportInProgress) return;
    this.lastExport = Date.now();
    const directory = path.join(app.getPath("documents"), "Spotlight Desktop");
    const track = state.track;
    const payload = {
      title: track?.title ?? "",
      artist: track?.artists?.join(", ") ?? "",
      album: track?.album ?? "",
      uri: track?.uri ?? "",
      url: (track?.uri && spotifyWebLink(track.uri)) || "",
      artwork: pickArtwork(track?.artwork) || track?.artworkUrl || "",
      duration: Math.round((track?.durationMs ?? 0) / 1000),
      progress: Math.floor(state.progressMs / 1000),
      playing: state.state === PlaybackState.Playing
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
      const atomicWrite = async (name: string, value: string) => {
        const destination = path.join(directory, name);
        await fs.writeFile(destination + ".tmp", value, "utf8");
        await fs.rename(destination + ".tmp", destination);
      };
      const writes: Array<Promise<void>> = [atomicWrite("now-playing.json", JSON.stringify({ ...payload, updatedAt: new Date().toISOString() }, null, 2))];
      if (text !== this.lastExportText) {
        writes.push(atomicWrite("now-playing.txt", text));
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

  private async submitListen(state: PlayerSnapshot, listenType: "playing_now" | "single"): Promise<void> {
    const token = this.getListenBrainzToken();
    const track = state.track;
    if (!token || !track?.title || !track.artists?.length) return;
    const listen = {
      track_metadata: {
        artist_name: track.artists.join(", "),
        track_name: track.title,
        release_name: track.album || undefined,
        additional_info: {
          origin_url: spotifyWebLink(track.uri) ?? undefined,
          spotify_id: spotifyWebLink(track.uri) ?? undefined,
          duration_ms: track.durationMs || undefined,
          media_player: "Spotlight Desktop",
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
      await fs.writeFile(path.join(app.getPath("userData"), "local-performance.json"), JSON.stringify(this.telemetry, null, 2), "utf8");
    } catch (error) {
      log.warn("Local telemetry write failed", error);
    }
  }
}
