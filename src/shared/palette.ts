// Power-user and ambient features: command palette, sleep timer, ambient mode and playlist tools.
// Pure logic shared by src/main/sleep-timer.ts, src/main/playlist-tools.ts and the renderer
// components (CommandPalette.vue, SleepTimerChip.vue, AmbientMode.vue, AmbientScreensaver.vue).
// Nothing here may depend on Electron, Node or the DOM.
// OWNER: power-features.

import { isSpotifyUri, RepeatMode, type BrowseResult, type MediaItem, type MediaItemKind, type PlaybackProviderId, type PlayerCommand } from "./playback";

// ---------------------------------------------------------------------------------------------
// Sleep timer
// ---------------------------------------------------------------------------------------------

export const SLEEP_TIMER_PRESETS = [15, 30, 45, 60, 90] as const;
export const SLEEP_TIMER_MAX_MINUTES = 12 * 60;
export const SLEEP_TIMER_DEFAULT_FADE_SECONDS = 30;
export const SLEEP_TIMER_MAX_FADE_SECONDS = 120;

export type SleepTimerRequest = { kind: "minutes"; minutes: number } | { kind: "endOfTrack" };

export type SleepTimerStatus = {
  active: boolean;
  kind: SleepTimerRequest["kind"] | null;
  /** Epoch ms when playback pauses. For "endOfTrack" an estimate (null while unknown). */
  endsAt: number | null;
  /** True while the volume fades out. */
  fading: boolean;
  fadeSeconds: number;
};

export const INACTIVE_SLEEP_TIMER: SleepTimerStatus = Object.freeze({
  active: false,
  kind: null,
  endsAt: null,
  fading: false,
  fadeSeconds: SLEEP_TIMER_DEFAULT_FADE_SECONDS
});

/** Validates an untrusted sleep timer request (IPC). Minutes are whole numbers from 1 to 12 hours. */
export function parseSleepTimerRequest(input: unknown): SleepTimerRequest | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const value = input as Record<string, unknown>;
  if (value.kind === "endOfTrack") return { kind: "endOfTrack" };
  if (value.kind !== "minutes") return null;
  const minutes = value.minutes;
  if (typeof minutes !== "number" || !Number.isSafeInteger(minutes) || minutes < 1 || minutes > SLEEP_TIMER_MAX_MINUTES) return null;
  return { kind: "minutes", minutes };
}

/** Clamps the fade setting (sleepTimer.fadeSeconds) to 0-120 whole seconds. */
export function normalizeFadeSeconds(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return SLEEP_TIMER_DEFAULT_FADE_SECONDS;
  return Math.max(0, Math.min(SLEEP_TIMER_MAX_FADE_SECONDS, Math.round(value)));
}

/**
 * Volume during the fade-out: the original volume while more than fadeMs remain, then an eased
 * curve down to 0 at remainingMs = 0. Square-root easing keeps the start gentle and the end quiet.
 */
export function fadeVolume(originalVolume: number, remainingMs: number, fadeMs: number): number {
  const original = Math.max(0, Math.min(100, Number.isFinite(originalVolume) ? originalVolume : 0));
  if (!(fadeMs > 0) || remainingMs >= fadeMs) return Math.round(original);
  if (remainingMs <= 0) return 0;
  const fraction = remainingMs / fadeMs;
  return Math.max(0, Math.min(Math.round(original), Math.round(original * fraction * Math.sqrt(fraction))));
}

/** "12:04", "1:05:00" or "0:09" for a countdown. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil((Number.isFinite(ms) ? ms : 0) / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
}

// ---------------------------------------------------------------------------------------------
// Ambient mode
// ---------------------------------------------------------------------------------------------

export const AMBIENT_DEFAULT_IDLE_MINUTES = 10;
export const AMBIENT_MAX_IDLE_MINUTES = 240;

/** Clamps ambient.idleMinutes; 0 turns the idle clock off. */
export function normalizeIdleMinutes(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return AMBIENT_DEFAULT_IDLE_MINUTES;
  return Math.max(0, Math.min(AMBIENT_MAX_IDLE_MINUTES, Math.round(value)));
}

/** Whether the idle clock should show: paused (or stopped) for at least idleMinutes. */
export function idleClockDue(input: { playing: boolean; pausedSince: number | null; idleMinutes: number; now: number }): boolean {
  if (input.playing || input.pausedSince === null || !(input.idleMinutes > 0)) return false;
  return input.now - input.pausedSince >= input.idleMinutes * 60_000;
}

type Rgb = [number, number, number];

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function rgbToHsl([r, g, b]: Rgb): [number, number, number] {
  const red = r / 255;
  const green = g / 255;
  const blue = b / 255;
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const lightness = (max + min) / 2;
  if (max === min) return [0, 0, lightness];
  const delta = max - min;
  const saturation = lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min);
  let hue: number;
  if (max === red) hue = (green - blue) / delta + (green < blue ? 6 : 0);
  else if (max === green) hue = (blue - red) / delta + 2;
  else hue = (red - green) / delta + 4;
  return [hue * 60, saturation, lightness];
}

const hsl = (h: number, s: number, l: number) => `hsl(${Math.round(((h % 360) + 360) % 360)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%)`;

/**
 * Three colours for the ambient background from the artwork's dominant colour: the colour itself
 * and two analogous neighbours, kept dark enough for white text. Greyscale artwork stays neutral.
 * null (artwork unreadable) returns null so the theme colours are used instead.
 */
export function ambientPalette(color: Rgb | null, light = false): [string, string, string] | null {
  if (!color) return null;
  const [h, rawS] = rgbToHsl(color);
  const s = rawS < 0.1 ? 0 : clamp(rawS, 0.4, 0.8);
  const base = light ? 0.78 : 0.3;
  const spread = light ? -0.08 : 0.08;
  return [hsl(h, s, base), hsl(h + 28, s * 0.9, base + spread), hsl(h - 32, s * 0.8, base - spread / 2)];
}

// ---------------------------------------------------------------------------------------------
// Playlist tools (Connect / Web API)
// ---------------------------------------------------------------------------------------------

export type PlaylistToolsResult<T> = { ok: true; value: T } | { ok: false; message: string; reauth?: boolean };

// ---------------------------------------------------------------------------------------------
// Command palette
// ---------------------------------------------------------------------------------------------

/** Commands the host window (Index.vue) performs; it lists the ones it supports in `hostActions`. */
export type PaletteHostAction = "switchMode" | "openLyrics" | "openStats" | "openAmbient" | "openNowPlaying" | "openDevices" | "openQueue";

export type PaletteAction =
  | { kind: "player"; command: PlayerCommand }
  | { kind: "host"; action: PaletteHostAction }
  | { kind: "openSettings" }
  | { kind: "toggleSmallDisplay" }
  | { kind: "toggleCompact" }
  | { kind: "chooseTheme" }
  | { kind: "setTheme"; themeId: number }
  | { kind: "sleepTimer"; request: SleepTimerRequest }
  | { kind: "cancelSleepTimer" }
  | { kind: "playUri"; uri: string }
  | { kind: "searchWeb"; query: string }
  | { kind: "pickPlaylist" }
  | { kind: "addToPlaylist"; playlistUri: string; title: string };

export type PaletteGroup = "Suggested" | "Playback" | "Sleep timer" | "App" | "Theme" | "Results" | "Playlists";

export type PaletteEntry = {
  id: string;
  title: string;
  subtitle?: string;
  group: PaletteGroup;
  /** Material Symbols ligature. */
  icon: string;
  keywords?: string[];
  /** Keyboard shortcut hint shown on the right, e.g. "Space". */
  hint?: string;
  artworkUrl?: string;
  action: PaletteAction;
};

export type PaletteContext = {
  mode: PlaybackProviderId;
  ready: boolean;
  playing: boolean;
  liked: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  muted: boolean;
  volume: number;
  smallDisplay: boolean;
  compact: boolean;
  sleepTimerActive: boolean;
  /** Whether "Add current song to playlist" can work (playlists bridge present, a track with a URI). */
  playlistTools: boolean;
  hostActions: readonly PaletteHostAction[];
  /** Themes that can be applied directly (needs appearance.setTheme); empty = only "Choose theme". */
  themes: readonly { id: number; name: string; description?: string }[];
};

const player = (command: PlayerCommand): PaletteAction => ({ kind: "player", command });

const repeatTitles: Record<RepeatMode, string> = {
  [RepeatMode.Off]: "Repeat: all",
  [RepeatMode.Context]: "Repeat: one song",
  [RepeatMode.Track]: "Repeat: off"
};

/** The static command list for the current state. */
export function buildPaletteCommands(context: PaletteContext): PaletteEntry[] {
  const entries: PaletteEntry[] = [
    {
      id: "playPause",
      title: context.playing ? "Pause" : "Play",
      group: "Playback",
      icon: context.playing ? "pause" : "play_arrow",
      keywords: ["play", "pause", "resume", "stop", "toggle"],
      action: player({ type: "playPause" })
    },
    { id: "next", title: "Next song", group: "Playback", icon: "skip_next", keywords: ["skip", "forward"], action: player({ type: "next" }) },
    { id: "previous", title: "Previous song", group: "Playback", icon: "skip_previous", keywords: ["back", "restart"], action: player({ type: "previous" }) }
  ];
  if (context.ready) {
    entries.push({
      id: "toggleLike",
      title: context.liked ? "Remove from Liked Songs" : "Save to Liked Songs",
      group: "Playback",
      icon: "favorite",
      keywords: ["like", "love", "heart", "save", "unlike"],
      action: player({ type: "toggleLike" })
    });
  }
  entries.push(
    {
      id: "toggleShuffle",
      title: context.shuffle ? "Turn shuffle off" : "Turn shuffle on",
      group: "Playback",
      icon: "shuffle",
      keywords: ["shuffle", "random"],
      action: player({ type: "toggleShuffle" })
    },
    {
      id: "cycleRepeat",
      title: repeatTitles[context.repeat] ?? "Repeat",
      group: "Playback",
      icon: context.repeat === RepeatMode.Track ? "repeat_one" : "repeat",
      keywords: ["repeat", "loop"],
      action: player({ type: "cycleRepeat" })
    },
    { id: "volumeUp", title: "Volume up", group: "Playback", icon: "volume_up", keywords: ["louder", "sound"], action: player({ type: "volumeUp" }) },
    {
      id: "volumeDown",
      title: "Volume down",
      group: "Playback",
      icon: "volume_down",
      keywords: ["quieter", "softer", "sound"],
      action: player({ type: "volumeDown" })
    },
    {
      id: "mute",
      title: context.muted ? "Unmute" : "Mute",
      group: "Playback",
      icon: context.muted ? "volume_up" : "volume_off",
      keywords: ["mute", "silence", "sound"],
      action: player({ type: context.muted ? "unmute" : "mute" })
    }
  );
  if (context.playlistTools && context.ready) {
    entries.push({
      id: "pickPlaylist",
      title: "Add current song to playlist…",
      group: "Playback",
      icon: "playlist_add",
      keywords: ["playlist", "add", "save"],
      action: { kind: "pickPlaylist" }
    });
  }

  for (const minutes of SLEEP_TIMER_PRESETS) {
    entries.push({
      id: `sleep${minutes}`,
      title: `Sleep timer: ${minutes} minutes`,
      group: "Sleep timer",
      icon: "bedtime",
      keywords: ["sleep", "timer", "bedtime", "night", String(minutes)],
      action: { kind: "sleepTimer", request: { kind: "minutes", minutes } }
    });
  }
  entries.push({
    id: "sleepEndOfTrack",
    title: "Sleep timer: end of this song",
    group: "Sleep timer",
    icon: "bedtime",
    keywords: ["sleep", "timer", "bedtime", "track", "song", "end"],
    action: { kind: "sleepTimer", request: { kind: "endOfTrack" } }
  });
  if (context.sleepTimerActive) {
    entries.push({
      id: "sleepCancel",
      title: "Cancel sleep timer",
      group: "Sleep timer",
      icon: "bedtime_off",
      keywords: ["sleep", "timer", "stop", "off"],
      action: { kind: "cancelSleepTimer" }
    });
  }

  entries.push(
    {
      id: "openSettings",
      title: "Open settings",
      group: "App",
      icon: "settings",
      keywords: ["preferences", "options", "config"],
      action: { kind: "openSettings" }
    },
    {
      id: "toggleSmallDisplay",
      title: context.smallDisplay ? "Leave Small Display" : "Small Display mode",
      group: "App",
      icon: "tablet_mac",
      keywords: ["small", "display", "echo", "show", "touch", "kiosk"],
      action: { kind: "toggleSmallDisplay" }
    }
  );
  if (!context.smallDisplay && !context.compact) {
    entries.push({
      id: "toggleCompact",
      title: "Mini-player",
      group: "App",
      icon: "picture_in_picture_alt",
      keywords: ["compact", "mini", "small"],
      action: { kind: "toggleCompact" }
    });
  }
  const host = new Set(context.hostActions);
  const hostEntries: [PaletteHostAction, string, string, string[]][] = [
    [
      "switchMode",
      context.mode === "connect" ? "Switch to built-in player" : "Switch to Connect mode",
      "swap_horiz",
      ["mode", "connect", "web", "player", "official"]
    ],
    ["openAmbient", "Ambient mode", "wb_twilight", ["ambient", "screensaver", "clock", "fullscreen", "now playing"]],
    ["openNowPlaying", "Now Playing", "album", ["now playing", "current"]],
    ["openLyrics", "Lyrics", "lyrics", ["lyrics", "words", "sing"]],
    ["openStats", "Listening stats", "insights", ["stats", "top", "history", "wrapped"]],
    ["openQueue", "Up next", "queue_music", ["queue", "next"]],
    ["openDevices", "Choose device", "devices", ["device", "speaker", "output", "connect"]]
  ];
  for (const [action, title, icon, keywords] of hostEntries) {
    if (host.has(action)) entries.push({ id: action, title, group: "App", icon, keywords, action: { kind: "host", action } });
  }

  entries.push({
    id: "chooseTheme",
    title: "Choose theme…",
    group: "Theme",
    icon: "palette",
    keywords: ["theme", "colour", "color", "appearance", "dark", "light"],
    action: { kind: "chooseTheme" }
  });
  for (const theme of context.themes) {
    entries.push({
      id: `theme${theme.id}`,
      title: `Theme: ${theme.name}`,
      subtitle: theme.description,
      group: "Theme",
      icon: "palette",
      keywords: ["theme", "appearance"],
      action: { kind: "setTheme", themeId: theme.id }
    });
  }
  return entries;
}

const TIME_PATTERN = /^(?:seek|go\s*to|jump\s*to)?\s*(\d{1,3}):([0-5]\d)$/i;
const VOLUME_PATTERN = /^(?:vol(?:ume)?)\s*(\d{1,3})\s*%?$|^(\d{1,3})\s*%$/i;
const SLEEP_PATTERN = /^sleep\s*(?:in|for)?\s*(\d{1,3})\s*(?:m|min|mins|minutes?)?$/i;

/** Typed shortcuts: "1:30" seeks, "vol 40" / "40%" sets the volume, "sleep 20" starts a timer. */
export function quickActions(query: string, context: Pick<PaletteContext, "ready">): PaletteEntry[] {
  const text = query.trim();
  const entries: PaletteEntry[] = [];
  const time = TIME_PATTERN.exec(text);
  if (time && context.ready) {
    const seconds = Number(time[1]) * 60 + Number(time[2]);
    entries.push({
      id: "quickSeek",
      title: `Go to ${time[1]}:${time[2]}`,
      group: "Suggested",
      icon: "fast_forward",
      action: player({ type: "seekTo", positionMs: seconds * 1000 })
    });
  }
  const volume = VOLUME_PATTERN.exec(text);
  if (volume) {
    const value = Number(volume[1] ?? volume[2]);
    if (value >= 0 && value <= 100)
      entries.push({
        id: "quickVolume",
        title: `Set volume to ${value}%`,
        group: "Suggested",
        icon: "volume_up",
        action: player({ type: "setVolume", volume: value })
      });
  }
  const sleep = SLEEP_PATTERN.exec(text);
  if (sleep) {
    const minutes = Number(sleep[1]);
    if (minutes >= 1 && minutes <= SLEEP_TIMER_MAX_MINUTES) {
      entries.push({
        id: "quickSleep",
        title: `Sleep timer: ${minutes} minute${minutes === 1 ? "" : "s"}`,
        group: "Suggested",
        icon: "bedtime",
        action: { kind: "sleepTimer", request: { kind: "minutes", minutes } }
      });
    }
  }
  return entries;
}

const normalize = (value: string) => value.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * Fuzzy subsequence score of query against text, or null when not every query character appears in
 * order. Higher is better: contiguous runs, word starts and an early first match score more.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const needle = normalize(query).replace(/\s+/g, "");
  if (!needle) return 0;
  const haystack = normalize(text);
  if (!haystack) return null;
  const direct = haystack.indexOf(normalize(query).trim());
  let score = 0;
  let position = 0;
  let previous = -2;
  let first = -1;
  for (const char of needle) {
    const found = haystack.indexOf(char, position);
    if (found < 0) return null;
    if (first < 0) first = found;
    const wordStart = found === 0 || /[\s\-_:/(]/.test(haystack[found - 1]);
    score += 1;
    if (found === previous + 1) score += 3;
    if (wordStart) score += 4;
    previous = found;
    position = found + 1;
  }
  if (direct === 0) score += 12;
  else if (direct > 0) score += 6;
  score -= Math.min(first, 10) * 0.3;
  score -= Math.max(0, haystack.length - needle.length) * 0.02;
  return score;
}

function entryScore(query: string, entry: PaletteEntry): number | null {
  let best = fuzzyScore(query, entry.title);
  for (const keyword of entry.keywords ?? []) {
    const score = fuzzyScore(query, keyword);
    // Keywords help find a command but rank below a title match.
    if (score !== null && (best === null || score - 2 > best)) best = score - 2;
  }
  if (entry.subtitle) {
    const score = fuzzyScore(query, entry.subtitle);
    if (score !== null && (best === null || score - 4 > best)) best = score - 4;
  }
  return best;
}

/** Ranks entries for a query. An empty query keeps the original order. Stable for equal scores. */
export function rankPaletteEntries(query: string, entries: readonly PaletteEntry[], limit = 50): PaletteEntry[] {
  if (!query.trim()) return entries.slice(0, limit);
  return entries
    .map((entry, index) => ({ entry, index, score: entryScore(query, entry) }))
    .filter((item): item is { entry: PaletteEntry; index: number; score: number } => item.score !== null)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit)
    .map(item => item.entry);
}

const kindIcons: Record<MediaItemKind, string> = {
  track: "music_note",
  episode: "podcasts",
  album: "album",
  playlist: "queue_music",
  artist: "person",
  show: "podcasts"
};
const kindOrder: Record<MediaItemKind, number> = { track: 0, artist: 1, album: 2, playlist: 3, episode: 4, show: 5 };
const kindLabels: Record<MediaItemKind, string> = {
  track: "Song",
  episode: "Episode",
  album: "Album",
  playlist: "Playlist",
  artist: "Artist",
  show: "Podcast"
};

/** Turns a provider search result into playable palette entries, songs first, at most `limit`. */
export function searchResultEntries(result: BrowseResult, limit = 8): PaletteEntry[] {
  if (!result) return [];
  const seen = new Set<string>();
  const items: MediaItem[] = [];
  for (const section of result.sections ?? []) {
    for (const item of section.items ?? []) {
      if (!item || !isSpotifyUri(item.uri) || seen.has(item.uri)) continue;
      seen.add(item.uri);
      items.push(item);
    }
  }
  // Interleave: the best few songs, then the best of each other kind.
  const byKind = new Map<MediaItemKind, MediaItem[]>();
  for (const item of items) byKind.set(item.kind, [...(byKind.get(item.kind) ?? []), item]);
  const picked: MediaItem[] = [...(byKind.get("track") ?? []).slice(0, Math.max(1, Math.ceil(limit / 2)))];
  const others = [...byKind.entries()].filter(([kind]) => kind !== "track").sort(([a], [b]) => kindOrder[a] - kindOrder[b]);
  for (let round = 0; picked.length < limit && others.some(([, list]) => list.length > round); round++) {
    for (const [, list] of others) if (list[round] && picked.length < limit) picked.push(list[round]);
  }
  for (const item of byKind.get("track") ?? []) if (picked.length < limit && !picked.includes(item)) picked.push(item);
  return picked.map(item => ({
    id: `result:${item.uri}`,
    title: item.title || "Untitled",
    subtitle: [kindLabels[item.kind], item.subtitle].filter(Boolean).join(" • "),
    group: "Results" as const,
    icon: kindIcons[item.kind] ?? "music_note",
    artworkUrl: item.artworkUrl && /^https:\/\//.test(item.artworkUrl) ? item.artworkUrl : undefined,
    action: { kind: "playUri", uri: item.uri } as PaletteAction
  }));
}

/** Playlist picker entries from writable playlists. */
export function playlistEntries(playlists: readonly MediaItem[]): PaletteEntry[] {
  return playlists
    .filter(item => item.kind === "playlist" && isSpotifyUri(item.uri))
    .map(item => ({
      id: `playlist:${item.uri}`,
      title: item.title || "Untitled playlist",
      subtitle: item.subtitle,
      group: "Playlists" as const,
      icon: "queue_music",
      artworkUrl: item.artworkUrl && /^https:\/\//.test(item.artworkUrl) ? item.artworkUrl : undefined,
      action: { kind: "addToPlaylist", playlistUri: item.uri, title: item.title || "playlist" } as PaletteAction
    }));
}

/** Matches Ctrl+K (Windows/Linux) or Cmd+K (macOS), without Shift/Alt. */
export function isPaletteShortcut(event: { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }, mac: boolean): boolean {
  if (event.shiftKey || event.altKey || event.key.toLowerCase() !== "k") return false;
  return mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

// ---------------------------------------------------------------------------------------------
// Renderer bridge (added to window.spotlight by the main window preload, see wiring in the hand-off)
// ---------------------------------------------------------------------------------------------

export type PowerBridge = {
  sleepTimer: {
    start(request: SleepTimerRequest): void;
    cancel(): void;
    getStatus(): Promise<SleepTimerStatus>;
    onStatus(callback: (status: SleepTimerStatus) => void): () => void;
  };
  playlists: {
    listWritable(): Promise<PlaylistToolsResult<MediaItem[]>>;
    addCurrent(playlistUri: string): Promise<PlaylistToolsResult<{ title: string }>>;
  };
  palette: {
    /** Main pushes "palette:open" when Ctrl/Cmd+K is pressed while the web player view has focus. */
    onOpen(callback: () => void): () => void;
    /** Hides the embedded player view while a full-window overlay (palette, ambient) is open. */
    setOverlay(open: boolean): void;
  };
  appearance: {
    setTheme(themeId: number): void;
  };
};

/** The members of PowerBridge the current preload actually provides. */
export type PartialPowerBridge = { [K in keyof PowerBridge]?: Partial<PowerBridge[K]> };
