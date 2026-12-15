import { Artwork, PlaybackState, PlayerSnapshot, Track } from "../../../shared/playback";
import { DiscordActivity, DiscordActivityStatusDisplayType, DiscordActivityType } from "./minimal-discord-client/types";

/** Rich Presence asset uploaded to the Discord application (see docs/INTEGRATIONS.md). */
export const DISCORD_LOGO_ASSET = "spotlight";
/** Small badge shown on the artwork while paused (when "keep while paused" is on). */
export const DISCORD_PAUSED_ASSET = "pause";
/** Discord's limit for details, state and image texts. */
export const DISCORD_TEXT_MAX = 128;
/** Discord's limit for image keys and external image URLs. */
export const DISCORD_IMAGE_MAX = 256;
/** A seek (or drift) larger than this moves the progress bar. Smaller differences are sampling jitter. */
export const DISCORD_SEEK_TOLERANCE_MS = 2_000;

export type PresenceOptions = {
  /** Add an "Open in Spotify" button when the track or episode has a real id. */
  showButton: boolean;
  /** What the member list shows after "Listening to": 0 app name, 1 state (artists), 2 details (title). */
  displayType: DiscordActivityStatusDisplayType;
  /** Keep the activity while paused, marked "Paused", instead of clearing it. */
  showPaused: boolean;
};

const ZERO_WIDTH_SPACE = "​";

/**
 * Fit text to Discord's 2..max character rule: collapse whitespace, truncate on a code point boundary
 * with an ellipsis, pad 1-character strings. Returns undefined for empty text (Discord rejects "").
 */
export function discordText(value: string | null | undefined, max = DISCORD_TEXT_MAX): string | undefined {
  const text = (value ?? "").replace(/\s+/g, " ").trim();
  if (!text) return undefined;
  const chars = Array.from(text);
  if (chars.length > max)
    return (
      chars
        .slice(0, max - 1)
        .join("")
        .trimEnd() + "…"
    );
  return chars.length < 2 ? text.padEnd(2, ZERO_WIDTH_SPACE) : text;
}

function isEpisode(track: Track): boolean {
  return track.kind === "episode" || track.uri.startsWith("spotify:episode:");
}

/** https://open.spotify.com/track/<id> (or /episode/) when the provider knows the real id. */
export function openSpotifyLink(track: Track): string | undefined {
  const match = /^spotify:(track|episode):([A-Za-z0-9]{22})$/.exec(track.uri ?? "");
  return match && match[2] === track.id ? `https://open.spotify.com/${match[1]}/${match[2]}` : undefined;
}

function albumLink(track: Track): string | undefined {
  return track.albumId && /^[A-Za-z0-9]{22}$/.test(track.albumId) ? `https://open.spotify.com/album/${track.albumId}` : undefined;
}

function usableImage(url: string | undefined): string | undefined {
  return url && url.startsWith("https://") && url.length <= DISCORD_IMAGE_MAX ? url : undefined;
}

/** The largest https artwork that fits Discord's limit, else the app logo asset. */
export function largeImage(track: Track): string {
  const candidates: Artwork[] = [...(track.artwork ?? [])].sort((a, b) => b.width * b.height - a.width * a.height);
  return usableImage(track.artworkUrl) ?? candidates.map(art => usableImage(art.url)).find(Boolean) ?? DISCORD_LOGO_ASSET;
}

/**
 * The Discord activity for a player snapshot, or null when the activity should be cleared
 * (nothing loaded, or paused while options.showPaused is off).
 */
export function buildActivity(snapshot: PlayerSnapshot | null, options: PresenceOptions, now: number): DiscordActivity | null {
  const track = snapshot?.track;
  if (!track || !discordText(track.title)) return null;
  const playing = snapshot.state === PlaybackState.Playing || snapshot.state === PlaybackState.Buffering;
  if (!playing && !options.showPaused) return null;

  const episode = isEpisode(track);
  const artists = track.artists.filter(Boolean).join(", ");
  // Episodes: the show name reads better than the publisher.
  const subtitle = episode ? track.album || artists : artists;
  const link = openSpotifyLink(track);
  const image = largeImage(track);
  const activity: DiscordActivity = {
    type: DiscordActivityType.Listening,
    status_display_type: options.displayType,
    details: discordText(track.title),
    details_url: link,
    state: discordText(playing ? subtitle : subtitle ? `Paused · ${subtitle}` : "Paused"),
    assets: {
      large_image: image,
      large_text: discordText(track.album),
      large_url: episode ? link : (albumLink(track) ?? link),
      // The app logo as a badge on the artwork, since the member list may not show the app name;
      // a pause badge instead while paused.
      ...(playing
        ? image === DISCORD_LOGO_ASSET
          ? {}
          : { small_image: DISCORD_LOGO_ASSET, small_text: "Spotlight Desktop" }
        : { small_image: DISCORD_PAUSED_ASSET, small_text: "Paused" })
    },
    instance: false
  };

  const durationMs = Math.max(0, track.durationMs || 0);
  if (playing) {
    const sampledAt = snapshot.progressUpdatedAt > 0 && snapshot.progressUpdatedAt <= now ? snapshot.progressUpdatedAt : now;
    const progressMs = Math.max(0, snapshot.progressMs || 0);
    const position = Math.min(progressMs + (snapshot.state === PlaybackState.Playing ? now - sampledAt : 0), durationMs || Infinity);
    const start = Math.round(now - position);
    activity.timestamps = durationMs > 0 ? { start, end: start + durationMs } : { start };
  }
  if (options.showButton && link) activity.buttons = [{ label: "Open in Spotify", url: link }];
  return activity;
}

/**
 * Keep the previous timestamps when the new ones differ only by sampling jitter, so periodic
 * progress updates do not resend the activity. A real seek moves them.
 */
export function stabilizeTimestamps(previous: DiscordActivity | null, next: DiscordActivity | null): DiscordActivity | null {
  const before = previous?.timestamps;
  const after = next?.timestamps;
  if (!before || !after || before.start === undefined || after.start === undefined) return next;
  if (previous.details !== next.details || previous.details_url !== next.details_url) return next;
  if ((before.end === undefined) !== (after.end === undefined)) return next;
  if (before.end !== undefined && before.end - before.start !== after.end - after.start) return next;
  if (Math.abs(before.start - after.start) > DISCORD_SEEK_TOLERANCE_MS) return next;
  return { ...next, timestamps: before };
}

/** A sample activity for the "Test presence" action. */
export function testActivity(now: number, durationMs: number): DiscordActivity {
  return {
    type: DiscordActivityType.Listening,
    status_display_type: DiscordActivityStatusDisplayType.Details,
    details: "Spotlight Desktop",
    state: "Rich Presence test",
    timestamps: { start: now, end: now + durationMs },
    assets: { large_image: DISCORD_LOGO_ASSET, large_text: "Spotlight Desktop" },
    instance: false
  };
}
