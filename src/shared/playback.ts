// Provider-neutral playback model shared by the main process, the desktop UI and integrations.
// The playback provider (Spotify Web API / Connect, with Spotlight's built-in engine as its default device)
// translates its own data into these types. Nothing here may depend on Electron or Node.

/** There is one provider. Kept as a type so snapshots and history records name their source. */
export type PlaybackProviderId = "connect";

export enum PlaybackState {
  Unknown = "unknown",
  Paused = "paused",
  Playing = "playing",
  Buffering = "buffering"
}

export enum RepeatMode {
  Off = "off",
  /** Repeat the current context (playlist, album, queue). */
  Context = "context",
  /** Repeat the current track. */
  Track = "track"
}

export type Artwork = {
  url: string;
  width: number;
  height: number;
};

export type Track = {
  /** Spotify base-62 id (22 characters). Local files may use an empty string. */
  id: string;
  /** spotify:track:<id> or spotify:episode:<id> */
  uri: string;
  title: string;
  artists: string[];
  album: string;
  albumId?: string;
  /** Preferred artwork, normally the largest https image. */
  artworkUrl?: string;
  artwork: Artwork[];
  durationMs: number;
  explicit?: boolean;
  /** null when the provider cannot tell. */
  liked?: boolean | null;
  kind?: "track" | "episode";
};

export type QueueItem = {
  id: string;
  uri: string;
  title: string;
  artists: string[];
  album?: string;
  artworkUrl?: string;
  durationMs: number;
};

export type Queue = {
  items: QueueItem[];
  /** Index of the current item in items, or -1 when the current track is not part of items. */
  currentIndex: number;
};

export type PlaybackDevice = {
  id: string;
  name: string;
  /** Spotify device type, e.g. "Computer", "Smartphone", "Speaker". */
  type: string;
  active?: boolean;
  volume?: number | null;
  restricted?: boolean;
  /** True for Spotlight's own built-in engine (the Web Playback SDK device "Spotlight Desktop" on this computer). */
  isEngine?: boolean;
};

export type PlaybackContext = {
  uri: string;
  title?: string;
};

export type PlayerSnapshot = {
  provider: PlaybackProviderId;
  track: Track | null;
  state: PlaybackState;
  progressMs: number;
  /** Date.now() when progressMs was sampled, so consumers can interpolate. */
  progressUpdatedAt: number;
  /** 0-100 */
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  queue: Queue | null;
  context?: PlaybackContext | null;
  device?: PlaybackDevice | null;
  /** Human readable, e.g. "AAC 256 kbps" or "Lossless (official app)". */
  audioQuality?: string;
};

export type PlayerCommand =
  | { type: "play" }
  | { type: "pause" }
  | { type: "playPause" }
  | { type: "next" }
  | { type: "previous" }
  | { type: "seekTo"; positionMs: number }
  | { type: "setVolume"; volume: number }
  | { type: "volumeUp"; step?: number }
  | { type: "volumeDown"; step?: number }
  | { type: "mute" }
  | { type: "unmute" }
  | { type: "toggleShuffle" }
  | { type: "setShuffle"; shuffle: boolean }
  | { type: "setRepeat"; repeat: RepeatMode }
  | { type: "cycleRepeat" }
  | { type: "toggleLike" }
  | { type: "playQueueIndex"; index: number; uri?: string }
  | { type: "playUri"; uri: string; contextUri?: string }
  /** Append a track or episode to the end of the queue. Spotify cannot insert at a position or "play next". */
  | { type: "addToQueue"; uri: string }
  | { type: "transferToDevice"; deviceId: string; play?: boolean };

/** Outcome of a command run through executeChecked / playback:executeChecked. */
export type CommandResult = {
  ok: boolean;
  /** Why it failed, written for the user. Only set when ok is false. */
  message?: string;
};

export type PlayerCommandType = PlayerCommand["type"];

/** Small Display / companion browse targets. Providers map these to their own pages or API calls. */
export type BrowsePage = "home" | "explore" | "library";

export type MediaItemKind = "track" | "episode" | "album" | "playlist" | "artist" | "show";

export type MediaItem = {
  uri: string;
  kind: MediaItemKind;
  title: string;
  subtitle?: string;
  artworkUrl?: string;
  durationMs?: number;
  /** Position of a track on its album (album pages). */
  trackNumber?: number;
};

export type MediaSection = {
  title: string;
  items: MediaItem[];
};

/** Result of a provider search/browse. null means there is nothing to show (e.g. signed out). */
export type BrowseResult = {
  title: string;
  sections: MediaSection[];
} | null;

/** What a context page (album, playlist, artist, Liked Songs) lists. */
export type ContextItemsKind = "album" | "playlist" | "artist" | "collection";

/**
 * One page of a context's contents (provider.getContextItems, IPC playback:getContextItems).
 * Albums and playlists list tracks (kind "track" / "episode"; play one with playUri {uri, contextUri: context}),
 * an artist lists their albums and singles (kind "album"; play with playUri {uri}). Spotify does not offer artist top tracks.
 */
export type ContextItemsPage = {
  /** The context that was asked for. */
  uri: string;
  kind: ContextItemsKind;
  items: MediaItem[];
  /** Offset of items[0]. */
  offset: number;
  /** Total items when Spotify says, otherwise null. */
  total: number | null;
  /** Offset to ask for next, or null when this was the last page. */
  nextOffset: number | null;
  /** Set when the list cannot be shown (e.g. a playlist Spotify does not let this app read): show it instead of an empty list. Playing the context still works. */
  message?: string;
};

export const CONTEXT_PAGE_SIZE = 50;

export const SPOTIFY_ID_PATTERN = /^[A-Za-z0-9]{22}$/;
const SPOTIFY_URI_PATTERN = /^spotify:(track|episode|album|playlist|artist|show):[A-Za-z0-9]{22}$/;
const SPOTIFY_COLLECTION_URI_PATTERN = /^spotify:user:[A-Za-z0-9._-]{1,64}:collection$/;

export function isSpotifyUri(value: unknown): value is string {
  return typeof value === "string" && (SPOTIFY_URI_PATTERN.test(value) || SPOTIFY_COLLECTION_URI_PATTERN.test(value));
}

/**
 * Current playback position in milliseconds. Providers only publish progressMs when it changes
 * unexpectedly or every few seconds, so while playing it is advanced from
 * progressUpdatedAt to now. Clamped to the track duration; gaps over a minute are not extrapolated.
 */
export function currentProgressMs(state: Pick<PlayerSnapshot, "progressMs" | "progressUpdatedAt" | "state" | "track">, now = Date.now()): number {
  const base = typeof state.progressMs === "number" && Number.isFinite(state.progressMs) ? Math.max(0, state.progressMs) : 0;
  const sampledAt = state.progressUpdatedAt;
  const elapsed =
    state.state === PlaybackState.Playing && typeof sampledAt === "number" && Number.isFinite(sampledAt) ? Math.max(0, Math.min(now - sampledAt, 60_000)) : 0;
  const duration = state.track?.durationMs;
  const progress = base + elapsed;
  return typeof duration === "number" && Number.isFinite(duration) && duration > 0 ? Math.min(progress, duration) : progress;
}

export function emptySnapshot(provider: PlaybackProviderId): PlayerSnapshot {
  return {
    provider,
    track: null,
    state: PlaybackState.Unknown,
    progressMs: 0,
    progressUpdatedAt: Date.now(),
    volume: 50,
    muted: false,
    shuffle: false,
    repeat: RepeatMode.Off,
    queue: null,
    context: null,
    device: null
  };
}

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const repeatModes = new Set<string>(Object.values(RepeatMode));

/**
 * Validates an untrusted command (IPC, companion server, protocol handler).
 * Returns a normalized copy or null. Never trust a command that did not pass through here.
 */
export function parsePlayerCommand(input: unknown): PlayerCommand | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const value = input as Record<string, unknown>;
  switch (value.type) {
    case "play":
    case "pause":
    case "playPause":
    case "next":
    case "previous":
    case "mute":
    case "unmute":
    case "toggleShuffle":
    case "cycleRepeat":
    case "toggleLike":
      return { type: value.type };
    case "seekTo":
      return finite(value.positionMs) && value.positionMs >= 0 ? { type: "seekTo", positionMs: Math.floor(value.positionMs) } : null;
    case "setVolume":
      return finite(value.volume) && value.volume >= 0 && value.volume <= 100 ? { type: "setVolume", volume: value.volume } : null;
    case "volumeUp":
    case "volumeDown":
      if (value.step === undefined) return { type: value.type };
      return finite(value.step) && value.step > 0 && value.step <= 100 ? { type: value.type, step: value.step } : null;
    case "setShuffle":
      return typeof value.shuffle === "boolean" ? { type: "setShuffle", shuffle: value.shuffle } : null;
    case "setRepeat":
      return typeof value.repeat === "string" && repeatModes.has(value.repeat) ? { type: "setRepeat", repeat: value.repeat as RepeatMode } : null;
    case "playQueueIndex":
      if (!Number.isSafeInteger(value.index) || (value.index as number) < 0) return null;
      if (value.uri !== undefined && !isSpotifyUri(value.uri)) return null;
      return { type: "playQueueIndex", index: value.index as number, ...(value.uri !== undefined ? { uri: value.uri as string } : {}) };
    case "playUri":
      if (!isSpotifyUri(value.uri)) return null;
      if (value.contextUri !== undefined && !isSpotifyUri(value.contextUri)) return null;
      return { type: "playUri", uri: value.uri, ...(value.contextUri !== undefined ? { contextUri: value.contextUri as string } : {}) };
    case "addToQueue":
      return isSpotifyUri(value.uri) && /^spotify:(track|episode):/.test(value.uri) ? { type: "addToQueue", uri: value.uri } : null;
    case "transferToDevice":
      if (typeof value.deviceId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(value.deviceId)) return null;
      if (value.play !== undefined && typeof value.play !== "boolean") return null;
      return { type: "transferToDevice", deviceId: value.deviceId, ...(value.play !== undefined ? { play: value.play as boolean } : {}) };
    default:
      return null;
  }
}

/** Picks the smallest https artwork at least minWidth wide, or the largest available. */
export function pickArtwork(artwork: Artwork[] | undefined, minWidth = 0): string {
  const images = [...(artwork ?? [])].filter(image => /^https:\/\//.test(image.url)).sort((a, b) => a.width - b.width);
  return (images.find(image => image.width >= minWidth) ?? images.at(-1))?.url ?? "";
}
