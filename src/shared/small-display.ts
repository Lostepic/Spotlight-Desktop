import {
  PlaybackState,
  pickArtwork,
  RepeatMode,
  type BrowsePage,
  type MediaItem,
  type PlaybackDevice,
  type PlayerCommand,
  type PlayerSnapshot
} from "./playback";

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

/** A transient playback condition the player screens explain in one line (offline, built-in player starting). */
export type PlaybackNotice = { kind: "offline" | "startingPlayer" | "reconnecting"; icon: string; text: string };

/**
 * What to tell the user while playback is not available for a temporary reason. `status.issue` carries
 * "offline" / "startingPlayer" once the connection layer reports them; the engine state covers the same
 * conditions earlier (the built-in player is starting, or the SDK lost its connection and reconnects by itself).
 * Other issues (Premium required, no device ...) have their own banners. Copy is short and says what happens next.
 */
export function playbackNotice(
  status: { state?: string; issue?: string; message?: string } | null | undefined,
  engine?: { state?: string } | null
): PlaybackNotice | null {
  if (status?.state !== "signedIn") return null;
  if (status.issue === "offline")
    return {
      kind: "offline",
      icon: "wifi_off",
      text: status.message?.slice(0, 200) || "You are offline. Spotlight reconnects as soon as the network is back."
    };
  if (status.issue === "startingPlayer" || engine?.state === "starting")
    return { kind: "startingPlayer", icon: "hourglass_top", text: "Starting the built-in player. Playback is ready in a moment." };
  if (engine?.state === "notReady") return { kind: "reconnecting", icon: "sync_problem", text: "The built-in player lost its connection and is reconnecting." };
  return null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Links: what Spotlight accepts from the command line, spotlight:// deep links, dropped text and the palette.
// Spotlight never registers the spotify: protocol; these only read what is handed to it.

const LINK_MAX = 300;
const LINK_KINDS = "track|episode|album|playlist|artist|show";
const WEB_LINK_PATH = new RegExp(`^/(?:intl-[a-z]{2,3}(?:-[A-Za-z]{2,4})?/)?(?:embed/)?(${LINK_KINDS})/([A-Za-z0-9]{22})/?$`);
const URI_FORMS = [
  new RegExp(`^spotify:(${LINK_KINDS}):([A-Za-z0-9]{22})$`),
  // Legacy playlist URIs include the owner: spotify:user:<name>:playlist:<id>
  /^spotify:user:[A-Za-z0-9._-]{1,64}:(playlist):([A-Za-z0-9]{22})$/
];

/**
 * Turns pasted or dropped text into a canonical Spotify URI (spotify:<kind>:<id>), or null. Accepts spotify: URIs,
 * https://open.spotify.com/<kind>/<id> links (with an optional intl-xx prefix, embed/ and query string) and
 * spotlight://play/... and spotlight://open/... links. Nothing else: no other host, scheme, port or credentials.
 */
export function parseSpotifyLink(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const text = input.trim();
  if (!text || text.length > LINK_MAX || /[\s<>"'`\\]/.test(text)) return null;
  for (const form of URI_FORMS) {
    const match = form.exec(text);
    if (match) return `spotify:${match[1]}:${match[2]}`;
  }
  if (!URL.canParse(text)) return null;
  const url = new URL(text);
  if (url.protocol === "https:" && url.hostname === "open.spotify.com" && !url.port && !url.username && !url.password) {
    const match = WEB_LINK_PATH.exec(url.pathname);
    return match ? `spotify:${match[1]}:${match[2]}` : null;
  }
  if (url.protocol === "spotlight:" && (url.hostname === "play" || url.hostname === "open")) {
    const parts = url.pathname.split("/").filter(Boolean);
    let decoded: string[];
    try {
      decoded = parts.map(decodeURIComponent);
    } catch {
      return null;
    }
    const uri = decoded.length === 1 ? decoded[0] : decoded.length === 2 ? `spotify:${decoded[0]}:${decoded[1]}` : "";
    return uri && uri !== text ? parseSpotifyLink(uri) : null;
  }
  return null;
}

/** spotlight://control/<command>: the commands the Windows jump list sends. Anything else is ignored. */
export const LINK_CONTROL_COMMANDS = ["playPause", "next", "previous"] as const;
export type LinkControlCommand = (typeof LINK_CONTROL_COMMANDS)[number];

/** What a link asks Spotlight to do: play a URI, open its page in the app, or run a transport command. */
export type LinkRequest = { type: "play"; uri: string } | { type: "open"; uri: string } | { type: "control"; command: LinkControlCommand };

/** Parses one command-line argument or protocol URL. "open" is only for spotlight://open/...; all other links play. */
export function parseLinkRequest(input: unknown): LinkRequest | null {
  if (typeof input !== "string") return null;
  const text = input.trim();
  if (text.startsWith("spotlight://control/")) {
    const command = text.slice("spotlight://control/".length).replace(/\/+$/, "");
    return (LINK_CONTROL_COMMANDS as readonly string[]).includes(command) ? { type: "control", command: command as LinkControlCommand } : null;
  }
  const uri = parseSpotifyLink(text);
  if (!uri) return null;
  return text.startsWith("spotlight://open/") ? { type: "open", uri } : { type: "play", uri };
}

/** Links worth handling in a process command line (the first argument is the executable). */
export function linkRequestsFromArgv(argv: readonly unknown[]): LinkRequest[] {
  const requests: LinkRequest[] = [];
  for (const argument of argv.slice(1)) {
    const request = parseLinkRequest(argument);
    if (request) requests.push(request);
    if (requests.length >= 3) break;
  }
  return requests;
}

/** Albums and playlists have a page of tracks in the app; everything else plays straight away. */
export function opensDetailPage(uri: string): boolean {
  return /^spotify:(album|playlist):/.test(uri);
}

/** The page of an album or playlist: its header and (first page of) tracks. Built from playback:getContextItems. */
export type MediaDetail = {
  uri: string;
  kind: "album" | "playlist" | "artist" | "collection";
  title: string;
  subtitle?: string;
  artworkUrl?: string;
  tracks: MediaItem[];
  /** Offset to ask for next, or null when everything is loaded. */
  nextOffset: number | null;
  total: number | null;
  /** Shown instead of an empty list (for example a playlist Spotify does not let this app read). */
  message?: string;
};
