import { Notification, NotificationConstructorOptions, nativeImage } from "electron";
import log from "electron-log";
import playerStateStore from "../../player-state-store";
import { Artwork, PlaybackState, PlayerSnapshot, Track } from "../../../shared/playback";
import IIntegration from "../integration";
import { fetchArtwork } from "../artwork";

// Visualiser - https://apps.microsoft.com/store/detail/notifications-visualizer/9NBLGGH5XSL1?hl=en-gb&gl=gb&rtc=1
// Documentation / Examples - https://learn.microsoft.com/en-us/windows/apps/design/shell/tiles-and-notifications/adaptive-interactive-toasts?tabs=xml

/** Smallest artwork larger than 100px: enough for a toast, cheap to download. */
function notificationArtwork(track: Track): string | null {
  let best: Artwork | null = null;
  for (const image of track.artwork ?? []) {
    if (image.width > 100 && image.height > 100 && (!best || image.width < best.width)) best = image;
  }
  return best?.url ?? track.artworkUrl ?? null;
}

function trackBody(track: Track): string {
  const artists = track.artists?.join(", ") ?? "";
  return track.album && track.kind !== "episode" ? `${artists}\n${track.album}` : artists;
}

/** Title + artists: the web player may publish the URI after the title (or not at all), which must not notify twice. */
function trackKey(track: Track): string {
  return `${track.title}\u0000${track.artists?.join(",") ?? ""}`;
}

export default class NowPlayingNotifications implements IIntegration {
  private isEnabled = false;
  private lastUri: string | null = null;
  private current: Notification | null = null;
  private playerStateFunction: ((state: PlayerSnapshot) => void) | null = null;

  private display(track: Track, image: Buffer | null) {
    // A late artwork download must not announce a track that is no longer playing.
    if (!this.isEnabled || this.lastUri !== trackKey(track) || !Notification.isSupported()) return;
    const options: NotificationConstructorOptions = {
      title: track.title,
      body: trackBody(track),
      silent: true,
      urgency: "low" // Linux only
    };
    if (image) {
      const icon = nativeImage.createFromBuffer(image);
      if (!icon.isEmpty()) options.icon = icon;
    }

    // Replace the previous toast so skipping through tracks does not pile them up.
    this.current?.close();
    const notification = new Notification(options);
    this.current = notification;
    notification.show();
    setTimeout(() => {
      notification.close();
      if (this.current === notification) this.current = null;
    }, 5 * 1000);
  }

  private updateTrack(state: PlayerSnapshot): void {
    if (!this.isEnabled) return;

    const track = state.track;
    if (!track?.title || state.state !== PlaybackState.Playing || this.lastUri === trackKey(track)) return;
    this.lastUri = trackKey(track);

    const artwork = notificationArtwork(track);
    if (!artwork) {
      this.display(track, null);
      return;
    }
    fetchArtwork(artwork).then(
      data => this.display(track, data),
      error => {
        log.debug("Notification artwork unavailable", error instanceof Error ? error.message : error);
        this.display(track, null);
      }
    );
  }

  public provide(): void {
    // Nothing to provide. Notifications only follow the player state store.
  }

  public enable(): void {
    if (this.isEnabled) return;
    this.isEnabled = true;
    this.lastUri = null;
    this.playerStateFunction = (state: PlayerSnapshot) => this.updateTrack(state);
    playerStateStore.addEventListener(this.playerStateFunction);
  }

  public disable(): void {
    if (!this.isEnabled) return;
    this.isEnabled = false;
    if (this.playerStateFunction) playerStateStore.removeEventListener(this.playerStateFunction);
    this.playerStateFunction = null;
    this.current?.close();
    this.current = null;
  }
}
