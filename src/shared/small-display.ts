import { RepeatMode, type BrowsePage } from "./playback";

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
  provider: "web" | "connect";
  device: string;
};

export type SmallDisplayPresentation = { enabled: boolean; browsing: boolean; theme: number };
export type SmallDisplayBrowsePage = BrowsePage;
// The desktop shell reserves these same CSS pixels around the player view.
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
  provider: "web",
  device: ""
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
