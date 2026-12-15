import playerStateStore from "../../player-state-store";
import { Artwork, PlaybackState, PlayerSnapshot, Track } from "../../../shared/playback";
import { spotifyWebLink } from "../../music-access";
import IIntegration from "../integration";
import MemoryStore from "../../memory-store";
import { MemoryStoreSchema } from "~shared/store/schema";
import DiscordClient from "./minimal-discord-client";
import log from "electron-log";
import { DiscordActivityType } from "./minimal-discord-client/types";

import { DISCORD_CLIENT_ID } from "./client-id";
import { isDiscordApplicationId } from "../../../shared/integrations/discord";

function getHighestResThumbnail(thumbnails: Artwork[]): string {
  if (thumbnails.length === 0) return "";

  return thumbnails.reduce(
    (accumulator, current) => (current.height * current.width <= accumulator.height * accumulator.width ? accumulator : current),
    thumbnails[0]
  ).url;
}

function getSmallImageKey(state: PlaybackState) {
  // Developer Note:
  // You can add "-invert" to the end of the image key to invert (Black with White Border)
  switch (state) {
    case PlaybackState.Playing: {
      return "play-border";
    }
    default: {
      return "pause-border";
    }
  }
}

function getSmallImageText(state: PlaybackState) {
  switch (state) {
    case PlaybackState.Playing: {
      return "Playing";
    }
    default: {
      return "Paused";
    }
  }
}

function stringLimit(str: string, limit: number, minimum: number) {
  if (str.length > limit) {
    return str.substring(0, limit - 3).trim() + "...";
  }
  if (str.length < minimum) {
    return str.padEnd(minimum, "​"); // There's a zero width space here
  }
  return str;
}

export default class DiscordPresence implements IIntegration {
  private memoryStore: MemoryStore<MemoryStoreSchema>;

  private discordClient: DiscordClient = null;
  private enabled = false;
  private ready = false;
  private showPlaybackButton = true;
  private activityDisplay = 1;
  private activityCleared = true;
  private activityDebounceTimeout: NodeJS.Timeout | null = null;
  private pauseTimeout: string | number | NodeJS.Timeout = null;
  private connectionRetryTimeout: NodeJS.Timeout | null = null;
  private stateCallback: (event: PlayerSnapshot) => void = null;

  private playbackState: PlaybackState | null = null;
  private track: Track | null = null;
  /** Seconds. */
  private progress: number | null = null;

  private connectionRetries: number = 0;
  private clientIdOverride = "";

  /** The user's override (integrations.discordClientId) if valid, else the id built into the app. */
  private get clientId(): string {
    return isDiscordApplicationId(this.clientIdOverride) ? this.clientIdOverride : DISCORD_CLIENT_ID;
  }

  private UpdateActivity() {
    if (this.activityDebounceTimeout) return;
    this.activityDebounceTimeout = setTimeout(() => {
      this.activityDebounceTimeout = null;
      if (!this.enabled || !this.ready || !this.discordClient) {
        return;
      }
      if (!this.track) {
        this.clearActivity();
        return;
      }
      const { title, artists, album, uri, artwork, artworkUrl, durationMs } = this.track;
      const thumbnail = getHighestResThumbnail(artwork ?? []) || artworkUrl || "";
      const playing = this.playbackState === PlaybackState.Playing;
      const albumLink = this.track.albumId ? spotifyWebLink(`spotify:album:${this.track.albumId}`) : null;
      this.discordClient.setActivity({
        type: DiscordActivityType.Listening,
        status_display_type: this.activityDisplay,
        details: stringLimit(title ?? "", 128, 2),
        details_url: spotifyWebLink(uri) ?? undefined,
        state: stringLimit(artists?.join(", ") ?? "", 128, 2),
        timestamps: {
          start: playing ? Date.now() - this.progress * 1000 : undefined,
          end: playing ? Date.now() + (durationMs / 1000 - this.progress) * 1000 : undefined
        },
        assets: {
          large_image: thumbnail && thumbnail.length <= 256 ? thumbnail : "spotlight-logo",
          large_text: album ? stringLimit(album, 128, 2) : undefined,
          large_url: albumLink ?? undefined,
          small_image: getSmallImageKey(this.playbackState),
          small_text: getSmallImageText(this.playbackState)
        },
        instance: false,
        buttons:
          this.showPlaybackButton && spotifyWebLink(uri)
            ? [
                {
                  label: "Listen on Spotify",
                  url: spotifyWebLink(uri)
                }
              ]
            : []
      });
      this.activityCleared = false;
    }, 1000);
  }

  private clearActivity(): void {
    if (!this.ready || !this.discordClient || this.activityCleared) return;
    this.discordClient.clearActivity();
    this.activityCleared = true;
  }

  private playerStateChanged(state: PlayerSnapshot) {
    if (!this.ready) return;

    const { track, progressMs, state: playbackState } = state;
    if (!track) {
      this.track = null;
      this.clearActivity();
      return;
    }
    const oldState = this.playbackState ?? null;
    const oldUri = this.track?.uri ?? null;
    const oldProgress = this.progress ?? null;
    const metadataChanged = this.track?.title !== track.title || this.track?.artworkUrl !== track.artworkUrl;
    this.playbackState = playbackState;
    this.track = track;
    this.progress = Math.floor(progressMs / 1000);
    if (
      metadataChanged ||
      oldState !== this.playbackState ||
      oldUri !== track.uri ||
      Math.abs(this.progress - oldProgress) > 1 ||
      oldProgress > this.progress
    ) {
      this.UpdateActivity();
    }

    if (playbackState === PlaybackState.Playing) {
      clearTimeout(this.pauseTimeout);
      this.pauseTimeout = null;
    } else if (oldState !== playbackState || oldUri !== track.uri) {
      clearTimeout(this.pauseTimeout);
      this.pauseTimeout = setTimeout(() => {
        this.clearActivity();
        this.pauseTimeout = null;
      }, 30 * 1000);
    }
  }

  public provide(memoryStore: MemoryStore<MemoryStoreSchema>, showPlaybackButton = true, activityDisplay = 1, clientIdOverride = ""): void {
    this.memoryStore = memoryStore;
    const previousClientId = this.clientId;
    this.clientIdOverride = typeof clientIdOverride === "string" ? clientIdOverride.trim() : "";
    if (this.enabled && this.clientId !== previousClientId) {
      // Activities belong to one application. Reconnect as the new one.
      log.info("Discord application id changed, reconnecting");
      this.disable();
      this.enable();
    }
    const display = [0, 1, 2].includes(activityDisplay) ? activityDisplay : 1;
    if (this.showPlaybackButton !== showPlaybackButton || this.activityDisplay !== display) {
      this.showPlaybackButton = showPlaybackButton;
      this.activityDisplay = display;
      if (this.ready && !this.activityCleared) this.UpdateActivity();
    }
  }

  private retryDiscordConnection() {
    if (!this.enabled || this.connectionRetryTimeout) return;
    this.connectionRetries = Math.min(this.connectionRetries + 1, 5);
    const delay = Math.min(5_000 * 2 ** (this.connectionRetries - 1), 60_000);
    this.memoryStore.set("discordPresenceConnectionFailed", true);
    this.connectionRetryTimeout = setTimeout(() => {
      this.connectionRetryTimeout = null;
      if (!this.enabled || !this.discordClient) return;
      this.discordClient.connect().catch(() => this.retryDiscordConnection());
    }, delay);
    this.connectionRetryTimeout.unref();
  }

  public enable(): void {
    this.enabled = true;
    if (this.discordClient) return;
    const clientId = this.clientId;
    if (!clientId) {
      log.info("Discord presence has no application id configured");
      return;
    }
    this.discordClient = new DiscordClient(clientId);

    this.discordClient.on("connect", () => {
      if (!this.enabled) return;
      clearTimeout(this.connectionRetryTimeout);
      this.connectionRetryTimeout = null;
      this.ready = true;
      this.connectionRetries = 0;
      this.track = null;
      this.playbackState = null;
      this.activityCleared = true;
      this.memoryStore.set("discordPresenceConnectionFailed", false);
      this.playerStateChanged(playerStateStore.getState());
    });
    this.discordClient.on("close", () => {
      log.info("Discord connection closed");
      this.ready = false;
      this.retryDiscordConnection();
    });
    this.discordClient.connect().catch(() => this.retryDiscordConnection());
    this.stateCallback = event => {
      this.playerStateChanged(event);
    };

    playerStateStore.addEventListener(this.stateCallback);
  }

  public disable(): void {
    this.enabled = false;
    this.connectionRetries = 0;
    this.memoryStore.set("discordPresenceConnectionFailed", false);

    clearTimeout(this.activityDebounceTimeout);
    clearTimeout(this.pauseTimeout);
    clearTimeout(this.connectionRetryTimeout);
    this.activityDebounceTimeout = this.pauseTimeout = this.connectionRetryTimeout = null;

    if (this.stateCallback) {
      playerStateStore.removeEventListener(this.stateCallback);
    }

    if (!this.discordClient) return;
    this.ready = false;
    this.discordClient.destroy();
    this.discordClient = null;
  }
}
