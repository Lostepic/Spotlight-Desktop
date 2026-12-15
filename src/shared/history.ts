// Local listening history ("Listening recap"). Types and pure helpers shared by the main process
// (src/main/history) and the Stats view (src/renderer/components/Stats*.vue). Nothing here may
// depend on Electron or Node.

/** One counted play, stored as one JSON line in userData/history/plays-YYYY-MM.jsonl. */
export type HistoryEntry = {
  /** Epoch ms when the play started. */
  playedAt: number;
  /** Time actually listened (seeks, pauses and buffering excluded), ms. */
  listenedMs: number;
  /** Track length, ms. 0 when unknown. */
  durationMs: number;
  /** spotify:track:<id> / spotify:episode:<id>, or "" when the player did not expose it. */
  uri: string;
  title: string;
  artists: string[];
  album: string;
  albumId?: string;
  artworkUrl?: string;
  /** Which playback provider recorded the play. "web" is only found in history written before 0.3.0 (the removed embedded player). */
  provider: "web" | "connect";
  kind: "track" | "episode";
  contextUri?: string;
};

export type HistoryPresetRange = "week" | "month" | "halfYear" | "all";
/** "week" = last 7 days, "month" = last 4 weeks, "halfYear" = last 6 months, "all", or a calendar year ("year-2026"). */
export type HistoryRange = HistoryPresetRange | `year-${number}`;

export type HistoryTopItem = {
  /** Stable aggregation key (URI or normalised name). */
  key: string;
  title: string;
  subtitle?: string;
  /** spotify: URI when known, so the UI can play it. */
  uri?: string;
  artworkUrl?: string;
  plays: number;
  minutes: number;
  /** First time this was ever played (whole history, not just the range). Epoch ms. */
  firstPlayedAt: number;
  lastPlayedAt: number;
};

export type HistoryHeatmap = {
  /** Local date (YYYY-MM-DD) of minutes[0]. */
  start: string;
  /** Weekday of start, 0 = Sunday. */
  startWeekday: number;
  /** Listening minutes per local day, from start to the end of the range (or today). */
  minutes: number[];
};

export type HistoryStreaks = {
  /** Consecutive days with at least one play, ending today or yesterday. */
  current: number;
  longest: number;
  longestStart?: string;
  longestEnd?: string;
};

export type HistoryTotals = {
  plays: number;
  minutes: number;
  podcastMinutes: number;
  tracks: number;
  artists: number;
  albums: number;
  activeDays: number;
  /** Tracks / artists first heard within the range. */
  newTracks: number;
  newArtists: number;
  topDay?: { date: string; minutes: number };
};

export type HistoryStats = {
  range: HistoryRange;
  /** Epoch ms bounds of the range (from inclusive, to exclusive). from is the first play for "all". */
  from: number;
  to: number;
  generatedAt: number;
  totals: HistoryTotals;
  topTracks: HistoryTopItem[];
  topTracksByMinutes: HistoryTopItem[];
  topArtists: HistoryTopItem[];
  topArtistsByMinutes: HistoryTopItem[];
  topAlbums: HistoryTopItem[];
  topAlbumsByMinutes: HistoryTopItem[];
  /** Artists first heard within the range, by plays. */
  discoveries: HistoryTopItem[];
  /** Tracks played most in the last 14 days (at least twice), independent of range. */
  onRepeat: HistoryTopItem[];
  heatmap: HistoryHeatmap;
  /** Listening minutes per local hour of day (24). */
  hours: number[];
  /** Listening minutes per weekday (7, Sunday first). */
  weekdays: number[];
  streaks: HistoryStreaks;
  /** Calendar years that have plays, newest first (for the custom year picker). */
  years: number[];
};

export type HistorySummary = {
  enabled: boolean;
  plays: number;
  firstPlayedAt: number | null;
  lastPlayedAt: number | null;
  bytes: number;
};

export type HistoryExportFormat = "csv" | "json";

export type SpotifyTopItem = { uri: string; title: string; subtitle?: string; artworkUrl?: string };
export type SpotifyRecentItem = SpotifyTopItem & { playedAt: number };

/** Spotify's own view (GET /me/top/*, GET /me/player/recently-played), shown separately as "From Spotify". */
export type SpotifyTopSummary = {
  state: "available" | "signedOut" | "error";
  message?: string;
  /** e.g. "Last 4 weeks" (Spotify's own short/medium/long term windows). */
  rangeLabel: string;
  topTracks: SpotifyTopItem[];
  topArtists: SpotifyTopItem[];
  recent: SpotifyRecentItem[];
};

export const HISTORY_PRESET_RANGES: { range: HistoryPresetRange; label: string }[] = [
  { range: "week", label: "7 days" },
  { range: "month", label: "4 weeks" },
  { range: "halfYear", label: "6 months" },
  { range: "all", label: "All time" }
];

/** Plays shorter than this never count. */
export const MIN_PLAY_MS = 30_000;
/** Days covered by "On repeat". */
export const ON_REPEAT_DAYS = 14;

/**
 * A play counts after 30 seconds, or half the track when it is shorter than a minute (the same idea
 * as scrobbling, relaxed so short songs and partial listens show up in stats).
 */
export function playCounts(durationMs: number, listenedMs: number): boolean {
  if (!Number.isFinite(listenedMs) || listenedMs <= 0) return false;
  const duration = Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 0;
  const threshold = duration > 0 ? Math.min(MIN_PLAY_MS, duration / 2) : MIN_PLAY_MS;
  return listenedMs >= Math.max(threshold, 5_000);
}

export function isHistoryRange(value: unknown): value is HistoryRange {
  if (value === "week" || value === "month" || value === "halfYear" || value === "all") return true;
  if (typeof value !== "string") return false;
  const match = /^year-(\d{4})$/.exec(value);
  return !!match && Number(match[1]) >= 2000 && Number(match[1]) <= 2200;
}

export function historyRangeLabel(range: HistoryRange): string {
  const preset = HISTORY_PRESET_RANGES.find(item => item.range === range);
  if (preset) return preset.label;
  return range.slice(5);
}

/** Local start of the day containing ms. */
export function startOfDay(ms: number): number {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function pad(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

/** Local calendar date, YYYY-MM-DD. */
export function dayKey(ms: number): string {
  const date = new Date(ms);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Adds whole local days (DST safe). */
export function addDays(ms: number, days: number): number {
  const date = new Date(ms);
  date.setDate(date.getDate() + days);
  return date.getTime();
}

/** [from, to) bounds of a range in epoch ms. "all" starts at 0. */
export function rangeBounds(range: HistoryRange, now: number): { from: number; to: number } {
  const today = startOfDay(now);
  const tomorrow = addDays(today, 1);
  switch (range) {
    case "week":
      return { from: addDays(today, -6), to: tomorrow };
    case "month":
      return { from: addDays(today, -27), to: tomorrow };
    case "halfYear": {
      const date = new Date(today);
      date.setMonth(date.getMonth() - 6);
      return { from: date.getTime(), to: tomorrow };
    }
    case "all":
      return { from: 0, to: tomorrow };
    default: {
      const year = Number(range.slice(5));
      return { from: new Date(year, 0, 1).getTime(), to: new Date(year + 1, 0, 1).getTime() };
    }
  }
}

export function normaliseName(value: string): string {
  return value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
}

/** Spotify track/episode URI or a key derived from the title and artists (a provider may not expose the id). */
export function trackKey(entry: Pick<HistoryEntry, "uri" | "title" | "artists">): string {
  if (/^spotify:(track|episode):[A-Za-z0-9]{22}$/.test(entry.uri)) return entry.uri;
  return `t:${normaliseName(entry.title)}|${entry.artists.map(normaliseName).join(",")}`;
}

export function albumKey(entry: Pick<HistoryEntry, "album" | "albumId" | "artists">): string {
  if (entry.albumId && /^[A-Za-z0-9]{22}$/.test(entry.albumId)) return `spotify:album:${entry.albumId}`;
  return `a:${normaliseName(entry.album)}|${normaliseName(entry.artists[0] ?? "")}`;
}

export function artistKey(name: string): string {
  return normaliseName(name);
}

export function formatMinutes(minutes: number): string {
  const rounded = Math.round(minutes);
  if (rounded < 60) return `${rounded} min`;
  const hours = Math.floor(rounded / 60);
  const rest = rounded % 60;
  return rest ? `${hours.toLocaleString()} h ${rest} min` : `${hours.toLocaleString()} h`;
}

/** Minimal ipcRenderer surface, so a preload can build the bridge without this file importing Electron. */
export type HistoryIpcRenderer = {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>;
  on(channel: string, listener: (event: unknown, ...args: unknown[]) => void): unknown;
  removeListener(channel: string, listener: (event: unknown, ...args: unknown[]) => void): unknown;
};

/** The `history` member of the main window's `window.spotlight` bridge. Build it in the preload with createHistoryBridge(ipcRenderer). */
export type HistoryBridge = ReturnType<typeof createHistoryBridge>;

export function createHistoryBridge(ipc: HistoryIpcRenderer) {
  return {
    getStats: (range: HistoryRange) => ipc.invoke("history:getStats", range) as Promise<HistoryStats | null>,
    getSummary: () => ipc.invoke("history:getSummary") as Promise<HistorySummary | null>,
    fromSpotify: (range: HistoryRange) => ipc.invoke("history:fromSpotify", range) as Promise<SpotifyTopSummary | null>,
    /** Asks for confirmation in a native dialog first. */
    clear: () => ipc.invoke("history:clear") as Promise<boolean>,
    exportHistory: (format: HistoryExportFormat) => ipc.invoke("history:export", format) as Promise<boolean>,
    /** PNG data URL from the recap card canvas; main shows a save dialog. */
    saveRecapImage: (pngDataUrl: string) => ipc.invoke("history:saveRecap", pngDataUrl) as Promise<boolean>,
    onChanged: (callback: () => void) => {
      const listener = () => callback();
      ipc.on("history:changed", listener);
      return (): void => {
        ipc.removeListener("history:changed", listener);
      };
    }
  };
}
