import { PlaybackState, pickArtwork, RepeatMode, type BrowsePage, type PlaybackDevice, type PlayerCommand, type PlayerSnapshot } from "./playback";

// OWNER: ui agent. Shared by the main process (src/main/small-display.ts) and the main window
// renderer, which reuses the Small Display components at desktop scale.

/** A bounded snapshot for the local touch UI, not the full player queue. Times are in seconds. */
export type SmallDisplayPlayer = {
  title: string;
  artist: string;
  album: string;
  artwork: string;
  ready: boolean;
  playing: boolean;
  buffering: boolean;
  liked: boolean;
  shuffle: boolean;
  repeatMode: RepeatMode;
  duration: number;
  progress: number;
  volume: number;
  muted: boolean;
  provider: "connect";
  /** The active device is Spotlight's built-in engine (this computer). */
  engine: boolean;
  /** Name of the Connect device, empty when unknown. */
  device: string;
  /** Spotify device type ("Computer", "Smartphone", "Speaker", ...), empty when unknown. */
  deviceType: string;
  /** Provider supplied, e.g. "AAC 256 kbps". Empty when unknown. */
  audioQuality: string;
};

export type SmallDisplayPresentation = {
  enabled: boolean;
  browsing: boolean;
  /** appearance.themePreset, see src/shared/themes.ts. */
  theme: number;
  /** appearance.compactMode (mini-player), only meaningful when enabled is false. */
  compact: boolean;
  /** Tint the accent colours from the current album artwork. */
  artworkTint: boolean;
  /** ambient.idleMinutes: show the idle clock after this many minutes without playback (0 = off). Absent = default. */
  ambientIdleMinutes?: number;
};
export type SmallDisplayBrowsePage = BrowsePage;
// Heights of the Small Display browse header and toolbar (CSS pixels).
export const SMALL_DISPLAY_SEARCH_HEIGHT = 56;
export const SMALL_DISPLAY_TABS_HEIGHT = 60;
export const SMALL_DISPLAY_QUERY_LIMIT = 180;

export function smallDisplaySearchQuery(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  const query = value.trim();
  if (!query || query.length > SMALL_DISPLAY_QUERY_LIMIT) return;
  return query;
}
export function smallDisplayBrowsePage(page: unknown): SmallDisplayBrowsePage | undefined {
  return page === "home" || page === "explore" || page === "library" ? page : undefined;
}
/** id is the Spotify URI of the item. */
export type SmallDisplayQueueItem = { index: number; id: string; title: string; artist: string; artwork: string; duration: string; current: boolean };
export const QUEUE_PAGE_SIZE = 60;
export type SmallDisplayQueue = { items: SmallDisplayQueueItem[]; start: number; hasMore: boolean };
export type SmallDisplayCommand = "previous" | "playPause" | "next" | "toggleLike" | "shuffle" | "repeatMode" | "seekTo" | "setVolume" | "mute" | "unmute";

export const EMPTY_SMALL_DISPLAY_PLAYER: SmallDisplayPlayer = {
  title: "Ready when you are",
  artist: "Choose something in Browse music",
  album: "",
  artwork: "",
  ready: false,
  playing: false,
  buffering: false,
  liked: false,
  shuffle: false,
  repeatMode: RepeatMode.Off,
  duration: 0,
  progress: 0,
  volume: 50,
  muted: false,
  provider: "connect",
  engine: false,
  device: "",
  deviceType: "",
  audioQuality: ""
};

const repeatModes = new Set<string>(Object.values(RepeatMode));

export function validSmallDisplayCommand(command: unknown, value: unknown, duration: number): command is SmallDisplayCommand {
  if (typeof command !== "string") return false;
  if (["previous", "playPause", "next", "toggleLike", "shuffle", "mute", "unmute"].includes(command)) return value === undefined;
  if (command === "repeatMode") return typeof value === "string" && repeatModes.has(value);
  if (typeof value !== "number" || !Number.isFinite(value)) return false;
  if (command === "setVolume") return value >= 0 && value <= 100;
  return command === "seekTo" && Number.isFinite(duration) && duration > 0 && value >= 0 && value <= duration;
}

/** Maps a validated Small Display command to the provider-neutral command. */
export function toPlayerCommand(command: SmallDisplayCommand, value?: unknown): PlayerCommand | null {
  switch (command) {
    case "previous":
    case "playPause":
    case "next":
    case "toggleLike":
    case "mute":
    case "unmute":
      return { type: command };
    case "shuffle":
      return { type: "toggleShuffle" };
    case "repeatMode":
      return repeatModes.has(value as string) ? { type: "setRepeat", repeat: value as RepeatMode } : null;
    case "seekTo":
      return typeof value === "number" && Number.isFinite(value) && value >= 0 ? { type: "seekTo", positionMs: Math.round(value * 1000) } : null;
    case "setVolume":
      return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100 ? { type: "setVolume", volume: value } : null;
  }
  return null;
}

export const NEXT_REPEAT_MODE: Readonly<Record<RepeatMode, RepeatMode>> = {
  [RepeatMode.Off]: RepeatMode.Context,
  [RepeatMode.Context]: RepeatMode.Track,
  [RepeatMode.Track]: RepeatMode.Off
};

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const total = Math.round(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
}

const httpsUrl = (value: string | undefined) => (value && /^https:\/\//.test(value) ? value : "");

/** A page of up to QUEUE_PAGE_SIZE items around requestedIndex (default: the current track). */
export function smallDisplayQueue(state: Pick<PlayerSnapshot, "queue">, requestedIndex?: number): SmallDisplayQueue {
  const queue = state.queue;
  if (!queue || !queue.items.length) return { items: [], start: 0, hasMore: false };
  const size = queue.items.length;
  const current = queue.currentIndex;
  const anchor = Math.max(0, Math.min(requestedIndex ?? Math.max(0, current), size - 1));
  const start = Math.floor(anchor / QUEUE_PAGE_SIZE) * QUEUE_PAGE_SIZE;
  const limit = Math.min(size, start + QUEUE_PAGE_SIZE);
  const items: SmallDisplayQueue["items"] = [];
  for (let index = start; index < limit; index++) {
    const item = queue.items[index];
    if (!item?.uri) continue;
    items.push({
      index,
      id: item.uri,
      title: item.title?.slice(0, 250) || "Untitled track",
      artist: item.artists?.join(", ").slice(0, 180) ?? "",
      artwork: httpsUrl(item.artworkUrl),
      duration: formatDuration(item.durationMs),
      current: index === current
    });
  }
  return { items, start, hasMore: limit < size };
}

/**
 * Converts a provider snapshot into the bounded touch UI model. While playing, progress is advanced
 * from progressUpdatedAt to now so slow pollers (Connect) do not lag behind.
 */
export function smallDisplaySnapshot(state: PlayerSnapshot, now = Date.now()): SmallDisplayPlayer {
  const track = state.track;
  const finite = (value: number | undefined, fallback = 0) => (typeof value === "number" && Number.isFinite(value) ? value : fallback);
  const duration = Math.max(0, finite(track?.durationMs) / 1000);
  const playing = state.state === PlaybackState.Playing;
  const sampledAt = finite(state.progressUpdatedAt, NaN);
  const elapsed = playing && Number.isFinite(sampledAt) ? Math.max(0, Math.min(now - sampledAt, 60_000)) : 0;
  return {
    title: track?.title?.slice(0, 500) || EMPTY_SMALL_DISPLAY_PLAYER.title,
    artist: track?.artists?.join(", ").slice(0, 300) || EMPTY_SMALL_DISPLAY_PLAYER.artist,
    album: track?.album?.slice(0, 300) ?? "",
    artwork: pickArtwork(track?.artwork, 480) || httpsUrl(track?.artworkUrl),
    ready: !!track?.uri,
    playing,
    buffering: state.state === PlaybackState.Buffering,
    liked: track?.liked === true,
    shuffle: state.shuffle === true,
    repeatMode: repeatModes.has(state.repeat) ? state.repeat : RepeatMode.Off,
    duration,
    progress: Math.max(0, Math.min((finite(state.progressMs) + elapsed) / 1000, duration || Number.MAX_SAFE_INTEGER)),
    volume: Math.max(0, Math.min(100, finite(state.volume, 50))),
    muted: state.muted === true,
    provider: "connect",
    engine: state.device?.isEngine === true,
    device: state.device?.name?.slice(0, 120) ?? "",
    deviceType: state.device?.type?.slice(0, 40) ?? "",
    audioQuality: state.audioQuality?.slice(0, 60) ?? ""
  };
}

export type DeviceBadge = { label: string; icon: string; hint: string };

/** Quality note for the built-in engine (Spotify's Web Playback SDK streams like Spotify's web player). */
export const ENGINE_QUALITY_HINT = "Built-in player · up to 256 kbps AAC";
/** Shown on Spotify app devices (desktop, phone, tablet): they keep their own quality setting. */
export const APP_QUALITY_HINT = "Lossless with Premium in the Spotify app";

const deviceIcons: Record<string, string> = {
  computer: "computer",
  smartphone: "smartphone",
  tablet: "tablet",
  speaker: "speaker",
  tv: "tv",
  avr: "speaker_group",
  stb: "connected_tv",
  audiodongle: "cast",
  gameconsole: "sports_esports",
  castvideo: "cast",
  castaudio: "cast",
  automobile: "directions_car",
  smartwatch: "watch"
};
/** Device types on which Spotify Connect devices are normally the official Spotify app. */
const appDeviceTypes = new Set(["computer", "smartphone", "tablet"]);

export function deviceIcon(type: string | undefined): string {
  return deviceIcons[(type ?? "").toLowerCase()] ?? "devices";
}

/** Current device for the player bar, Now Playing and the mini-player. */
export function deviceBadge(player: Pick<SmallDisplayPlayer, "engine" | "device" | "deviceType" | "audioQuality">): DeviceBadge {
  if (player.engine) return { label: player.device || "Spotlight Desktop", icon: "graphic_eq", hint: player.audioQuality || "Built-in player" };
  if (!player.device) return { label: "No active device", icon: "devices_off", hint: "Choose where to play" };
  const app = appDeviceTypes.has((player.deviceType ?? "").toLowerCase());
  return {
    label: player.device,
    icon: deviceIcon(player.deviceType),
    hint: player.audioQuality || (app ? "Spotify app · up to lossless" : "Spotify Connect")
  };
}

export type DeviceRow = {
  /** Display name; the engine gets " (this app)". */
  name: string;
  icon: string;
  /** Second line. */
  detail: string;
  /** Short tag next to the name ("Built-in", "Lossless"), empty for none. */
  tag: string;
};

/** How the "Play on" picker and Settings describe a Spotify Connect device. */
export function describePlaybackDevice(device: Pick<PlaybackDevice, "name" | "type" | "active" | "restricted" | "isEngine">): DeviceRow {
  const name = (device.name || "Unnamed device").slice(0, 120);
  if (device.isEngine)
    return { name: `${name} (this app)`, icon: "graphic_eq", detail: device.active ? "Playing here · built-in player" : ENGINE_QUALITY_HINT, tag: "Built-in" };
  const type = (device.type ?? "").toLowerCase();
  const app = appDeviceTypes.has(type);
  const state = device.restricted ? "Cannot be controlled" : device.active ? "Playing now" : "";
  const kind = app ? APP_QUALITY_HINT : device.type || "Spotify Connect device";
  return { name, icon: deviceIcon(device.type), detail: state ? `${state} · ${kind}` : kind, tag: app ? "Lossless" : "" };
}

/** The built-in engine first, then the active device, then the rest by name. */
export function sortPlaybackDevices<T extends Pick<PlaybackDevice, "name" | "active" | "isEngine">>(devices: readonly T[]): T[] {
  const rank = (device: T) => (device.isEngine ? 0 : device.active ? 1 : 2);
  return [...devices].sort((a, b) => rank(a) - rank(b) || (a.name ?? "").localeCompare(b.name ?? ""));
}
