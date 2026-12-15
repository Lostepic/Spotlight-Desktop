// Synced lyrics model shared by the main-process lyrics service (src/main/lyrics) and the lyrics
// views (src/renderer/components/Lyrics*.vue). Lyrics come from LRCLIB (https://lrclib.net), an
// open lyrics database; Spotify's own (licensed) lyrics are never read. Nothing here may depend on
// Electron or Node.

export type LyricWord = {
  /** Start of the word in track time (ms). */
  timeMs: number;
  text: string;
};

export type LyricLine = {
  /** Start of the line in track time (ms), after the file's [offset:] tag is applied. */
  timeMs: number;
  /** Empty for an instrumental break. */
  text: string;
  /** Enhanced LRC (A2) word timing, when the source has it. */
  words?: LyricWord[];
};

export type LyricsStatus =
  /** No track, or nothing requested yet. */
  | "idle"
  /** Setting lyrics.enabled is off. */
  | "disabled"
  | "loading"
  | "synced"
  | "plain"
  | "instrumental"
  | "notFound"
  /** Network or service failure; may succeed on refresh. */
  | "error";

export type LyricsState = {
  status: LyricsStatus;
  /** Identifies the track the state belongs to (see lyricsTrackKey). Empty when idle/disabled. */
  trackKey: string;
  title?: string;
  artist?: string;
  /** Timed lines, sorted by timeMs (status "synced"). */
  lines: LyricLine[];
  /** Unsynced text (status "plain", and also kept for "synced" when the source has it). */
  plain: string;
  /** User-facing message for "notFound" / "error". */
  message?: string;
  source: "lrclib";
};

/** What the lyrics service needs to look a track up. Built from the provider-neutral Track. */
export type LyricsTrack = {
  uri?: string;
  title: string;
  artists: string[];
  album?: string;
  durationMs?: number;
  kind?: "track" | "episode";
};

export const LYRICS_ATTRIBUTION = "Lyrics from LRCLIB";
export const LYRICS_ATTRIBUTION_URL = "https://lrclib.net";
/** Hard limits so a hostile or broken response cannot flood the UI. */
export const MAX_LYRICS_TEXT = 256 * 1024;
export const MAX_LYRIC_LINES = 3000;

export function emptyLyricsState(status: LyricsStatus = "idle", track?: LyricsTrack | null): LyricsState {
  return {
    status,
    trackKey: track ? lyricsTrackKey(track) : "",
    title: track?.title,
    artist: track?.artists.join(", "),
    lines: [],
    plain: "",
    source: "lrclib"
  };
}

/**
 * Lower-cases, strips accents, "feat." credits, bracketed/dashed version suffixes ("Remastered 2011",
 * "Radio Edit", "Live") and punctuation so titles from Spotify and LRCLIB can be compared.
 */
export function normalizeForMatch(value: string): string {
  return (value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s[-\u2013\u2014]\s.*$/, "")
    .replace(/[([{][^)\]}]*[)\]}]/g, " ")
    .replace(/\b(feat|ft|featuring)\.?\s.*$/, "")
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** Title without version suffixes, for searching. Keeps the original when cleaning would empty it. */
export function cleanTitleForSearch(title: string): string {
  const cleaned = (title ?? "")
    .replace(/\s[-\u2013\u2014]\s.*$/, "")
    .replace(/\s*[([][^)\]]*(feat|ft\.|with |remaster|version|edit|live|mono|stereo|mix|deluxe)[^)\]]*[)\]]/gi, "")
    .trim();
  return cleaned || (title ?? "").trim();
}

/** Stable cache/identity key: the Spotify URI when known, otherwise normalized title + first artist. */
export function lyricsTrackKey(track: LyricsTrack): string {
  if (track.uri && /^spotify:(track|episode):[A-Za-z0-9]{22}$/.test(track.uri)) return track.uri;
  return `meta:${normalizeForMatch(track.title)}|${normalizeForMatch(track.artists[0] ?? "")}`;
}

const TIME_TAG = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const WORD_TAG = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g;
const META_TAG = /^\[([a-z#]+):(.*)\]\s*$/i;

function toMs(minutes: string, seconds: string, fraction: string | undefined): number {
  const fractionMs = fraction ? Math.round(Number(`0.${fraction}`) * 1000) : 0;
  return Number(minutes) * 60_000 + Number(seconds) * 1000 + fractionMs;
}

function parseWords(body: string, offsetMs: number): { text: string; words?: LyricWord[] } {
  WORD_TAG.lastIndex = 0;
  if (!WORD_TAG.test(body)) return { text: body.trim() };
  WORD_TAG.lastIndex = 0;
  const words: LyricWord[] = [];
  let match: RegExpExecArray | null;
  const marks: { index: number; end: number; timeMs: number }[] = [];
  while ((match = WORD_TAG.exec(body)))
    marks.push({ index: match.index, end: match.index + match[0].length, timeMs: toMs(match[1], match[2], match[3]) - offsetMs });
  const lead = body.slice(0, marks[0].index).trim();
  if (lead) words.push({ timeMs: marks[0].timeMs, text: lead });
  marks.forEach((mark, i) => {
    const raw = body.slice(mark.end, i + 1 < marks.length ? marks[i + 1].index : body.length);
    let text = raw.replace(/\s+/g, " ");
    // One separating space per gap: keep it on the end of the previous word.
    if (text.startsWith(" ") && words.length) {
      if (!words[words.length - 1].text.endsWith(" ")) words[words.length - 1].text += " ";
      text = text.trimStart();
    }
    if (text.trim()) words.push({ timeMs: Math.max(0, mark.timeMs), text });
    // Whitespace-only segments still separate words ("<a> Hello <b> <c>world").
    else if (text && words.length && !words[words.length - 1].text.endsWith(" ")) words[words.length - 1].text += " ";
  });
  if (words.length) {
    words[0].text = words[0].text.trimStart();
    words[words.length - 1].text = words[words.length - 1].text.trimEnd();
  }
  const text = words
    .map(word => word.text)
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  return words.length > 1 ? { text, words } : { text };
}

/**
 * Parses LRC text: several time tags per line ("[00:12.00][01:30.00]Chorus"), [offset:+/-ms]
 * (positive shows lyrics sooner), metadata tags (ignored), "[mm:ss]", "[mm:ss.xx]", "[mm:ss.xxx]",
 * "[mm:ss:xx]" and enhanced/A2 word tags ("<00:12.30> word"). Lines are sorted by time; an empty
 * line is kept as an instrumental break. Returns [] when the text has no time tags.
 */
export function parseLrc(source: string): LyricLine[] {
  if (typeof source !== "string" || !source) return [];
  const text = source.length > MAX_LYRICS_TEXT ? source.slice(0, MAX_LYRICS_TEXT) : source;
  const rows = (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).split(/\r\n|\r|\n/);
  let offsetMs = 0;
  for (const row of rows) {
    const meta = META_TAG.exec(row.trim());
    if (meta && meta[1].toLowerCase() === "offset") {
      const value = Number(meta[2].trim());
      if (Number.isFinite(value)) offsetMs = Math.max(-600_000, Math.min(600_000, Math.round(value)));
    }
  }
  const lines: LyricLine[] = [];
  for (const row of rows) {
    const trimmed = row.trim();
    if (!trimmed.startsWith("[")) continue;
    TIME_TAG.lastIndex = 0;
    const times: number[] = [];
    let cursor = 0;
    let match: RegExpExecArray | null;
    while ((match = TIME_TAG.exec(trimmed)) && match.index === cursor) {
      const seconds = Number(match[2]);
      if (seconds < 60) times.push(toMs(match[1], match[2], match[3]) - offsetMs);
      cursor = match.index + match[0].length;
    }
    if (!times.length) continue;
    const { text: body, words } = parseWords(trimmed.slice(cursor), offsetMs);
    for (const time of times) {
      lines.push(words ? { timeMs: Math.max(0, time), text: body, words } : { timeMs: Math.max(0, time), text: body });
      if (lines.length >= MAX_LYRIC_LINES) break;
    }
    if (lines.length >= MAX_LYRIC_LINES) break;
  }
  // Stable sort keeps file order for equal times.
  return lines
    .map((line, index) => ({ line, index }))
    .sort((a, b) => a.line.timeMs - b.line.timeMs || a.index - b.index)
    .map(entry => entry.line);
}

/** Index of the line being sung at progressMs (binary search), or -1 before the first line. */
export function activeLineIndex(lines: readonly LyricLine[], progressMs: number): number {
  let low = 0;
  let high = lines.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (lines[middle].timeMs <= progressMs) {
      found = middle;
      low = middle + 1;
    } else high = middle - 1;
  }
  return found;
}

/** Number of words of a line already reached at progressMs (for karaoke word highlighting). */
export function activeWordCount(line: LyricLine | undefined, progressMs: number): number {
  if (!line?.words) return 0;
  let count = 0;
  for (const word of line.words) {
    if (word.timeMs <= progressMs) count++;
    else break;
  }
  return count;
}

/** Plain lyrics split into display lines (trailing blank lines dropped, runs of blanks collapsed). */
export function plainLyricsLines(plain: string): string[] {
  const rows = (plain ?? "").slice(0, MAX_LYRICS_TEXT).split(/\r\n|\r|\n/);
  const result: string[] = [];
  for (const row of rows) {
    const text = row.trim();
    if (!text && (!result.length || result[result.length - 1] === "")) continue;
    result.push(text);
    if (result.length >= MAX_LYRIC_LINES) break;
  }
  while (result.length && result[result.length - 1] === "") result.pop();
  return result;
}

/** Plain text derived from timed lines, for sources that only provide synced lyrics. */
export function linesToPlain(lines: readonly LyricLine[]): string {
  return lines
    .map(line => line.text)
    .join("\n")
    .trim();
}

/** Renderer-side bridge (main window preload `window.spotlight.lyrics`). */
export type LyricsBridge = {
  get(): Promise<LyricsState | null>;
  refresh(): void;
  /** Turns lyrics on (setting lyrics.enabled) after the user agreed in the lyrics view. */
  enable?(): void;
  onUpdate(callback: (value: LyricsState) => void): () => void;
};
