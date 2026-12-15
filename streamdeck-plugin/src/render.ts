import { artistLine, currentProgressMs, formatTime, marquee, truncate } from "./logic.js";
import type { ConnectionStatus, PlayerSnapshot } from "./types.js";

// State -> image mapping. Everything here is a pure function that returns SVG text or plain
// objects, so key images need no native canvas and can be unit tested.

export type KeyKind = "playPause" | "next" | "previous" | "like" | "shuffle" | "repeat" | "volumeUp" | "volumeDown" | "mute" | "nowPlaying";

export type KeyView = {
  status: ConnectionStatus;
  snapshot: PlayerSnapshot | null;
  /** Artwork of the current track as a data URL, when it has been fetched. */
  art?: string | null;
  /** Local time, for progress interpolation. */
  now: number;
  /** Increments while a key is visible; drives the Now Playing marquee. */
  tick?: number;
  /** (local now - serverTime) when the snapshot arrived. */
  clockOffsetMs?: number;
};

const SIZE = 144;
const FONT = "'Segoe UI', 'Helvetica Neue', Arial, sans-serif";
export const COLORS = {
  background: "#14141f",
  foreground: "#f4f4f8",
  muted: "#8a8a99",
  accent: "#ff4f8b",
  warm: "#ffb347",
  cool: "#7b5cff"
} as const;

const S_PATH = "M 664 352 C 624 268, 392 262, 384 388 C 378 480, 646 544, 640 636 C 632 762, 400 756, 360 672";

export function escapeXml(text: string): string {
  return text.replace(/[<>&"']/g, char => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[char] as string);
}

/** Encodes SVG as a data URL accepted by setImage and layout pixmaps. */
export function svgToDataUrl(svg: string): string {
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function frame(body: string, size = SIZE): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${size}" height="${size}" viewBox="0 0 ${SIZE} ${SIZE}">` +
    `<defs><linearGradient id="g" x1="0.2" y1="0.15" x2="0.8" y2="0.85"><stop offset="0" stop-color="${COLORS.warm}"/><stop offset=".5" stop-color="${COLORS.accent}"/><stop offset="1" stop-color="${COLORS.cool}"/></linearGradient></defs>` +
    `<rect width="${SIZE}" height="${SIZE}" fill="${COLORS.background}"/>` +
    body +
    `</svg>`
  );
}

function image(href: string, x: number, y: number, width: number, height: number): string {
  const safe = escapeXml(href);
  return `<image x="${x}" y="${y}" width="${width}" height="${height}" preserveAspectRatio="xMidYMid slice" href="${safe}" xlink:href="${safe}"/>`;
}

function text(value: string, y: number, size: number, options: { weight?: number; fill?: string; anchor?: "middle" | "start"; x?: number } = {}): string {
  const anchor = options.anchor ?? "middle";
  const x = options.x ?? (anchor === "middle" ? SIZE / 2 : 10);
  return (
    `<text x="${x}" y="${y}" font-family="${escapeXml(FONT)}" font-size="${size}" font-weight="${options.weight ?? 600}" ` +
    `fill="${options.fill ?? COLORS.foreground}" text-anchor="${anchor}">${escapeXml(value)}</text>`
  );
}

/** The Spotlight "S", centred, scaled from the 1024 px app icon. */
function logo(scale = 0.1, opacity = 1): string {
  const offset = (SIZE - 1024 * scale) / 2;
  return `<g opacity="${opacity}" transform="translate(${offset} ${offset - 6}) scale(${scale})"><path d="${S_PATH}" fill="none" stroke="url(#g)" stroke-width="118" stroke-linecap="round"/></g>`;
}

const GLYPHS = {
  play: (fill: string) => `<path d="M58 44 L104 72 L58 100 Z" fill="${fill}" stroke="${fill}" stroke-width="6" stroke-linejoin="round"/>`,
  pause: (fill: string) =>
    `<rect x="50" y="44" width="15" height="56" rx="4" fill="${fill}"/><rect x="79" y="44" width="15" height="56" rx="4" fill="${fill}"/>`,
  next: (fill: string) =>
    `<path d="M34 46 L64 68 L64 46 L96 68 L96 46 L106 46 L106 98 L96 98 L96 76 L64 98 L64 76 L34 98 Z" fill="${fill}" stroke="${fill}" stroke-width="4" stroke-linejoin="round"/>`,
  previous: (fill: string) =>
    `<path d="M110 46 L80 68 L80 46 L48 68 L48 46 L38 46 L38 98 L48 98 L48 76 L80 98 L80 76 L110 98 Z" fill="${fill}" stroke="${fill}" stroke-width="4" stroke-linejoin="round"/>`,
  heart: (fill: string, filled: boolean) =>
    `<path d="M72 108 C 32 82, 28 52, 48 43 C 60 38, 69 45, 72 52 C 75 45, 84 38, 96 43 C 116 52, 112 82, 72 108 Z" fill="${filled ? fill : "none"}" stroke="${fill}" stroke-width="8" stroke-linejoin="round"/>`,
  shuffle: (stroke: string) =>
    `<g fill="none" stroke="${stroke}" stroke-width="8" stroke-linecap="round" stroke-linejoin="round">` +
    `<path d="M32 50 H50 C70 50, 74 94, 94 94 H108"/><path d="M32 94 H50 C70 94, 74 50, 94 50 H108"/>` +
    `<path d="M98 40 L110 50 L98 60"/><path d="M98 84 L110 94 L98 104"/></g>`,
  repeat: (stroke: string) =>
    `<g fill="none" stroke="${stroke}" stroke-width="8" stroke-linecap="round" stroke-linejoin="round">` +
    `<path d="M40 70 V60 Q40 46 54 46 H100"/><path d="M92 36 L102 46 L92 56"/>` +
    `<path d="M104 74 V84 Q104 98 90 98 H44"/><path d="M52 88 L42 98 L52 108"/></g>`,
  speaker: (fill: string) => `<path d="M30 58 H48 L70 40 V104 L48 86 H30 Z" fill="${fill}" stroke="${fill}" stroke-width="4" stroke-linejoin="round"/>`
};

function caption(status: ConnectionStatus): string | null {
  switch (status) {
    case "connected":
      return null;
    case "connecting":
      return "Connecting";
    case "pairing":
      return "Pairing";
    case "unauthorized":
      return "Pair again";
    case "unpaired":
      return "Not paired";
    default:
      return "Offline";
  }
}

/** Dimmed glyph with a status caption, for every key while Spotlight is not connected. */
function offline(glyph: string, status: ConnectionStatus): string {
  return frame(`<g opacity="0.3">${glyph}</g>` + text(caption(status) ?? "Offline", 132, 20, { fill: COLORS.muted }));
}

function artBackground(view: KeyView, dim: number): string {
  if (view.art) return image(view.art, 0, 0, SIZE, SIZE) + `<rect width="${SIZE}" height="${SIZE}" fill="#000" opacity="${dim}"/>`;
  return logo(0.12, 0.35);
}

export function renderPlayPause(view: KeyView): string {
  const playing = view.snapshot?.state === "playing" || view.snapshot?.state === "buffering";
  const glyph = playing ? GLYPHS.pause(COLORS.foreground) : GLYPHS.play(COLORS.foreground);
  if (view.status !== "connected") return offline(glyph, view.status);
  if (!view.snapshot?.track) return frame(logo(0.1, 0.25) + `<g opacity="0.6">${GLYPHS.play(COLORS.foreground)}</g>`);
  return frame(
    artBackground(view, 0.25) +
      `<circle cx="72" cy="72" r="40" fill="#000" opacity="0.55"/>` +
      `<g transform="translate(72 72) scale(0.62) translate(-72 -72)">${glyph}</g>`
  );
}

export function renderNext(view: KeyView): string {
  const glyph = GLYPHS.next(COLORS.foreground);
  return view.status === "connected" ? frame(glyph) : offline(glyph, view.status);
}

export function renderPrevious(view: KeyView): string {
  const glyph = GLYPHS.previous(COLORS.foreground);
  return view.status === "connected" ? frame(glyph) : offline(glyph, view.status);
}

export function renderLike(view: KeyView): string {
  const liked = view.snapshot?.track?.liked;
  if (view.status !== "connected") return offline(GLYPHS.heart(COLORS.foreground, false), view.status);
  if (!view.snapshot?.track || liked === null || liked === undefined) {
    return frame(`<g opacity="0.45">${GLYPHS.heart(COLORS.muted, false)}</g>`);
  }
  return frame(liked ? GLYPHS.heart(COLORS.accent, true) : GLYPHS.heart(COLORS.foreground, false));
}

export function renderShuffle(view: KeyView): string {
  if (view.status !== "connected") return offline(GLYPHS.shuffle(COLORS.foreground), view.status);
  const on = !!view.snapshot?.shuffle;
  return frame(GLYPHS.shuffle(on ? COLORS.accent : COLORS.muted) + (on ? `<circle cx="72" cy="124" r="5" fill="${COLORS.accent}"/>` : ""));
}

export function renderRepeat(view: KeyView): string {
  if (view.status !== "connected") return offline(GLYPHS.repeat(COLORS.foreground), view.status);
  const mode = view.snapshot?.repeat ?? "off";
  if (mode === "off") return frame(GLYPHS.repeat(COLORS.muted));
  const badge =
    mode === "track" ? `<circle cx="72" cy="72" r="15" fill="${COLORS.accent}"/>` + text("1", 80, 22, { weight: 800, fill: COLORS.background }) : "";
  return frame(GLYPHS.repeat(COLORS.accent) + badge + `<circle cx="72" cy="124" r="5" fill="${COLORS.accent}"/>`);
}

export function renderVolume(view: KeyView, direction: "up" | "down"): string {
  const sign =
    direction === "up"
      ? `<path d="M88 72 H116 M102 58 V86" stroke="${COLORS.foreground}" stroke-width="9" stroke-linecap="round"/>`
      : `<path d="M88 72 H116" stroke="${COLORS.foreground}" stroke-width="9" stroke-linecap="round"/>`;
  const glyph = `<g transform="translate(0 -8)">${GLYPHS.speaker(COLORS.foreground)}${sign}</g>`;
  if (view.status !== "connected") return offline(glyph, view.status);
  const snapshot = view.snapshot;
  const label = snapshot ? (snapshot.muted ? "Muted" : `${Math.round(snapshot.volume)}%`) : "";
  return frame(glyph + text(label, 130, 22, { fill: snapshot?.muted ? COLORS.accent : COLORS.foreground }));
}

export function renderMute(view: KeyView): string {
  const muted = !!view.snapshot?.muted;
  const waves = `<g fill="none" stroke="${COLORS.foreground}" stroke-width="8" stroke-linecap="round"><path d="M86 58 Q96 72 86 86"/><path d="M98 48 Q114 72 98 96"/></g>`;
  const cross = `<path d="M86 58 L112 84 M112 58 L86 84" stroke="${COLORS.accent}" stroke-width="9" stroke-linecap="round"/>`;
  const glyph = `<g transform="translate(0 -6)">${GLYPHS.speaker(muted ? COLORS.accent : COLORS.foreground)}${muted ? cross : waves}</g>`;
  if (view.status !== "connected") return offline(GLYPHS.speaker(COLORS.foreground) + waves, view.status);
  return frame(glyph + text(muted ? "Muted" : "On", 130, 20, { fill: muted ? COLORS.accent : COLORS.muted }));
}

/** Characters of the title that fit across a key at the Now Playing font size. */
export const NOW_PLAYING_TITLE_CHARS = 12;

export function renderNowPlaying(view: KeyView): string {
  if (view.status !== "connected") return frame(logo(0.11, 0.5) + text(caption(view.status) ?? "Offline", 132, 20, { fill: COLORS.muted }));
  const track = view.snapshot?.track;
  if (!track) return frame(logo(0.11, 0.5) + text("Nothing playing", 132, 17, { fill: COLORS.muted }));
  const title = marquee(track.title || "Unknown", NOW_PLAYING_TITLE_CHARS, view.tick ?? 0);
  const artist = truncate(artistLine(track), 15);
  const paused = view.snapshot?.state !== "playing" && view.snapshot?.state !== "buffering";
  const pausedBadge = paused
    ? `<circle cx="122" cy="22" r="16" fill="#000" opacity="0.6"/><g transform="translate(122 22) scale(0.24) translate(-72 -72)">${GLYPHS.pause(COLORS.foreground)}</g>`
    : "";
  return frame(
    artBackground(view, 0) +
      pausedBadge +
      `<rect y="92" width="${SIZE}" height="52" fill="#000" opacity="0.68"/>` +
      text(title, 114, 19, { weight: 700, anchor: "start", x: 8 }) +
      text(artist, 136, 15, { weight: 500, anchor: "start", x: 8, fill: "#d4d4dc" })
  );
}

export function renderKey(kind: KeyKind, view: KeyView): string {
  switch (kind) {
    case "playPause":
      return renderPlayPause(view);
    case "next":
      return renderNext(view);
    case "previous":
      return renderPrevious(view);
    case "like":
      return renderLike(view);
    case "shuffle":
      return renderShuffle(view);
    case "repeat":
      return renderRepeat(view);
    case "volumeUp":
      return renderVolume(view, "up");
    case "volumeDown":
      return renderVolume(view, "down");
    case "mute":
      return renderMute(view);
    case "nowPlaying":
      return renderNowPlaying(view);
  }
}

/** Values for the custom touch strip layout layouts/now-playing.json (keys: art, track, artist, time, progress). */
export type DialFeedback = {
  art: string;
  track: string;
  artist: string;
  time: string;
  progress: { value: number; bar_fill_c: string };
};

export type DialOverlay = { kind: "volume"; volume: number } | { kind: "seek"; positionMs: number } | null;

export function dialFeedback(view: KeyView, overlay: DialOverlay = null): DialFeedback {
  const fallbackArt = svgToDataUrl(frame(logo(0.11, 1)));
  if (view.status !== "connected") {
    return {
      art: fallbackArt,
      track: "Spotlight",
      artist: caption(view.status) ?? "Offline",
      time: "",
      progress: { value: 0, bar_fill_c: COLORS.muted }
    };
  }
  const snapshot = view.snapshot;
  const track = snapshot?.track ?? null;
  const art = view.art ?? fallbackArt;
  if (overlay?.kind === "volume") {
    return {
      art,
      track: track ? track.title : "Spotlight",
      artist: track ? artistLine(track) : "",
      time: `Volume ${overlay.volume}%`,
      progress: { value: overlay.volume, bar_fill_c: COLORS.warm }
    };
  }
  if (!track || !snapshot) {
    return { art, track: "Nothing playing", artist: "", time: "", progress: { value: 0, bar_fill_c: COLORS.muted } };
  }
  const duration = Math.max(0, track.durationMs || 0);
  const position = overlay?.kind === "seek" ? overlay.positionMs : currentProgressMs(snapshot, view.now, view.clockOffsetMs ?? 0);
  const percent = duration > 0 ? Math.round((position / duration) * 1000) / 10 : 0;
  const prefix = overlay?.kind === "seek" ? "Seek " : snapshot.state === "playing" ? "" : "Paused  ";
  return {
    art,
    track: track.title || "Unknown",
    artist: artistLine(track),
    time: `${prefix}${formatTime(position)} / ${formatTime(duration)}`,
    progress: { value: percent, bar_fill_c: overlay?.kind === "seek" ? COLORS.cool : COLORS.accent }
  };
}

/**
 * Monochrome white-on-transparent icon for the Stream Deck action list (manifest Actions[].Icon).
 * Used by scripts/generate-images.mjs, not at runtime.
 */
export function actionListIcon(kind: KeyKind | "dial" | "category"): string {
  const white = "#ffffff";
  const plus = `<path d="M88 72 H116 M102 58 V86" stroke="${white}" stroke-width="9" stroke-linecap="round"/>`;
  const minus = `<path d="M88 72 H116" stroke="${white}" stroke-width="9" stroke-linecap="round"/>`;
  const cross = `<path d="M86 58 L112 84 M112 58 L86 84" stroke="${white}" stroke-width="9" stroke-linecap="round"/>`;
  const s = `<g transform="translate(12 12) scale(0.1171875)"><path d="${S_PATH}" fill="none" stroke="${white}" stroke-width="130" stroke-linecap="round"/></g>`;
  const bodies: Record<KeyKind | "dial" | "category", string> = {
    playPause: GLYPHS.play(white),
    next: GLYPHS.next(white),
    previous: GLYPHS.previous(white),
    like: GLYPHS.heart(white, false),
    shuffle: GLYPHS.shuffle(white),
    repeat: GLYPHS.repeat(white),
    volumeUp: GLYPHS.speaker(white) + plus,
    volumeDown: GLYPHS.speaker(white) + minus,
    mute: GLYPHS.speaker(white) + cross,
    nowPlaying: s,
    category: s,
    dial: `<circle cx="72" cy="72" r="40" fill="none" stroke="${white}" stroke-width="9"/><path d="M72 72 L72 40" stroke="${white}" stroke-width="9" stroke-linecap="round"/>`
  };
  return `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="22 22 100 100">${bodies[kind]}</svg>`;
}
