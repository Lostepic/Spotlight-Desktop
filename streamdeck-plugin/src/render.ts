import { artistLine, currentProgressMs, estimateTextWidth, fitText, formatTime, scrollOffset } from "./logic.js";
import type { ConnectionStatus, PlayerSnapshot } from "./types.js";

// State -> image mapping. Everything here is a pure function that returns SVG text or plain
// objects, so key images need no native canvas and can be unit tested.
//
// Look: dark rounded tiles (#1a1a2a -> #0d0d16), the brand gradient (#ffb347 -> #ff4f8b -> #7b5cff)
// for active and accent states, bold glyphs on a shared 144 px grid and 26 px corner radius.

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
  /** True for a moment after the key was pressed: glyphs take the accent gradient. */
  pressed?: boolean;
};

const SIZE = 144;
const RADIUS = 26;
const FONT = "'Segoe UI', 'Helvetica Neue', Arial, sans-serif";
export const COLORS = {
  background: "#14141f",
  tileTop: "#1a1a2a",
  tileBottom: "#0d0d16",
  foreground: "#f4f4f8",
  muted: "#8a8a99",
  caption: "#a9a9b8",
  off: "#2a2a3c",
  accent: "#ff4f8b",
  warm: "#ffb347",
  cool: "#7b5cff"
} as const;

/** Gradient reference used for every active glyph. */
const BRAND = "url(#g)";
/** Brand gradient as a Stream Deck layout bar colour. */
export const BRAND_BAR = `0:${COLORS.warm},0.5:${COLORS.accent},1:${COLORS.cool}`;
const SEEK_BAR = `0:${COLORS.cool},1:${COLORS.accent}`;
const IDLE_BAR = `0:${COLORS.muted},1:${COLORS.muted}`;

const S_PATH = "M 664 352 C 624 268, 392 262, 384 388 C 378 480, 646 544, 640 636 C 632 762, 400 756, 360 672";

export function escapeXml(text: string): string {
  return text.replace(/[<>&"']/g, char => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[char] as string);
}

/** Encodes SVG as a data URL accepted by setImage and layout pixmaps. */
export function svgToDataUrl(svg: string): string {
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function round(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

const GRADIENT_DEFS =
  `<linearGradient id="g" gradientUnits="userSpaceOnUse" x1="22" y1="22" x2="122" y2="122"><stop offset="0" stop-color="${COLORS.warm}"/><stop offset=".5" stop-color="${COLORS.accent}"/><stop offset="1" stop-color="${COLORS.cool}"/></linearGradient>` +
  `<linearGradient id="gx" gradientUnits="userSpaceOnUse" x1="14" y1="0" x2="130" y2="0"><stop offset="0" stop-color="${COLORS.warm}"/><stop offset=".5" stop-color="${COLORS.accent}"/><stop offset="1" stop-color="${COLORS.cool}"/></linearGradient>`;

/** A 144 px dark rounded tile with a soft top highlight and a hairline edge. */
function frame(body: string, options: { pressed?: boolean; art?: boolean } = {}): string {
  const pressed = options.pressed
    ? `<rect width="${SIZE}" height="${SIZE}" fill="url(#g)" opacity=".22"/><rect x="3" y="3" width="138" height="138" rx="${RADIUS - 3}" fill="none" stroke="url(#g)" stroke-width="5" opacity=".95"/>`
    : "";
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">` +
    `<defs>${GRADIENT_DEFS}` +
    `<linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${COLORS.tileTop}"/><stop offset="1" stop-color="${COLORS.tileBottom}"/></linearGradient>` +
    `<linearGradient id="shine" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".09"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>` +
    `<linearGradient id="scrim" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#05050a" stop-opacity="0"/><stop offset="1" stop-color="#05050a" stop-opacity=".88"/></linearGradient>` +
    `<clipPath id="tile"><rect width="${SIZE}" height="${SIZE}" rx="${RADIUS}"/></clipPath></defs>` +
    `<g clip-path="url(#tile)"><rect width="${SIZE}" height="${SIZE}" fill="url(#bg)"/>` +
    (options.art ? "" : `<rect width="${SIZE}" height="64" fill="url(#shine)"/>`) +
    body +
    pressed +
    `</g>` +
    `<rect x=".75" y=".75" width="${SIZE - 1.5}" height="${SIZE - 1.5}" rx="${RADIUS - 0.75}" fill="none" stroke="#fff" stroke-opacity=".09" stroke-width="1.5"/>` +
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

/**
 * One line of text that fits maxWidth, or scrolls (hold, glide, repeat) when it is longer.
 * The id must be unique within the SVG.
 */
function scrollingText(id: string, value: string, x: number, y: number, size: number, weight: number, fill: string, maxWidth: number, tick: number): string {
  const width = estimateTextWidth(value, size, weight);
  const { offset, period } = scrollOffset(width, maxWidth, tick);
  if (period === 0) return text(value, y, size, { weight, fill, anchor: "start", x });
  return (
    `<clipPath id="${id}"><rect x="${x}" y="${y - size}" width="${maxWidth}" height="${size + 8}"/></clipPath>` +
    `<g clip-path="url(#${id})">` +
    text(value, y, size, { weight, fill, anchor: "start", x: round(x - offset, 1) }) +
    text(value, y, size, { weight, fill, anchor: "start", x: round(x - offset + period, 1) }) +
    `</g>`
  );
}

/** The Spotlight "S", centred, scaled from the 1024 px app icon. */
function logo(scale = 0.1, opacity = 1, dy = 0): string {
  const offset = (SIZE - 1024 * scale) / 2;
  return `<g opacity="${opacity}" transform="translate(${offset} ${offset - 6 + dy}) scale(${scale})"><path d="${S_PATH}" fill="none" stroke="url(#g)" stroke-width="118" stroke-linecap="round"/></g>`;
}

/**
 * Glyphs on the 144 px grid, all centred on (72, 72) and about 64 to 80 px across. `fill` can be a
 * colour or the brand gradient reference.
 */
const GLYPHS = {
  play: (fill: string) => `<path d="M58 42 L58 102 L104 72 Z" fill="${fill}" stroke="${fill}" stroke-width="12" stroke-linejoin="round"/>`,
  pause: (fill: string) =>
    `<rect x="48" y="42" width="18" height="60" rx="6" fill="${fill}"/><rect x="78" y="42" width="18" height="60" rx="6" fill="${fill}"/>`,
  next: (fill: string) =>
    `<path d="M44 46 L88 72 L44 98 Z" fill="${fill}" stroke="${fill}" stroke-width="10" stroke-linejoin="round"/>` +
    `<rect x="94" y="42" width="14" height="60" rx="5" fill="${fill}"/>`,
  previous: (fill: string) =>
    `<path d="M100 46 L56 72 L100 98 Z" fill="${fill}" stroke="${fill}" stroke-width="10" stroke-linejoin="round"/>` +
    `<rect x="36" y="42" width="14" height="60" rx="5" fill="${fill}"/>`,
  heart: (fill: string, filled: boolean) =>
    `<path d="M72 112 C 28 84, 22 50, 44 40 C 58 34, 69 42, 72 50 C 75 42, 86 34, 100 40 C 122 50, 116 84, 72 112 Z" fill="${filled ? fill : "none"}" stroke="${fill}" stroke-width="${filled ? 6 : 9}" stroke-linejoin="round"/>`,
  shuffle: (stroke: string) =>
    `<g fill="none" stroke="${stroke}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round">` +
    `<path d="M32 52 H50 C70 52, 74 92, 94 92 H106"/><path d="M32 92 H50 C70 92, 74 52, 94 52 H106"/>` +
    `<path d="M96 40 L108 52 L96 64"/><path d="M96 80 L108 92 L96 104"/></g>`,
  repeat: (stroke: string) =>
    `<g fill="none" stroke="${stroke}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round">` +
    `<path d="M38 74 V62 Q38 46 54 46 H102"/><path d="M92 35 L103 46 L92 57"/>` +
    `<path d="M106 70 V82 Q106 98 90 98 H42"/><path d="M52 87 L41 98 L52 109"/></g>`,
  speaker: (fill: string) => `<path d="M26 60 H44 L70 38 V106 L44 84 H26 Z" fill="${fill}" stroke="${fill}" stroke-width="7" stroke-linejoin="round"/>`,
  /** Sound waves for a volume of 0..100 (1 to 3 arcs); `waves` overrides the count. */
  waves: (stroke: string, volume = 100) => {
    const count = volume < 1 ? 0 : volume < 34 ? 1 : volume < 67 ? 2 : 3;
    const arcs = ["M84 60 Q94 72 84 84", "M96 50 Q112 72 96 94", "M108 40 Q130 72 108 104"].slice(0, count);
    return `<g fill="none" stroke="${stroke}" stroke-width="8" stroke-linecap="round">${arcs.map(d => `<path d="${d}"/>`).join("")}</g>`;
  }
};

/** Glyph moved and scaled around the tile centre. */
function placed(glyph: string, options: { scale?: number; dx?: number; dy?: number } = {}): string {
  const { scale = 1, dx = 0, dy = 0 } = options;
  return `<g transform="translate(${72 + dx} ${72 + dy}) scale(${scale}) translate(-72 -72)">${glyph}</g>`;
}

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

/** Dimmed glyph with a short status caption, for every key while Spotlight is not connected. */
function offline(glyph: string, status: ConnectionStatus): string {
  const label = caption(status) ?? "Offline";
  const dot = status === "connecting" || status === "pairing" ? COLORS.warm : COLORS.muted;
  return frame(
    `<g opacity="0.3">${placed(glyph, { scale: 0.74, dy: -12 })}</g>` +
      `<circle cx="${round(72 - estimateTextWidth(label, 19, 600) / 2 - 10)}" cy="124" r="3.5" fill="${dot}"/>` +
      text(label, 131, 19, { fill: COLORS.caption, x: 77 })
  );
}

function artBackground(view: KeyView): string {
  if (view.art) return image(view.art, 0, 0, SIZE, SIZE);
  return logo(0.12, 0.3);
}

function isPlaying(snapshot: PlayerSnapshot | null | undefined): boolean {
  return snapshot?.state === "playing" || snapshot?.state === "buffering";
}

/** Arc along a circle from the top, clockwise, for progress 0..1. */
function arc(cx: number, cy: number, r: number, progress: number): string {
  const p = Math.min(Math.max(progress, 0), 0.9999);
  if (p <= 0) return "";
  const angle = p * Math.PI * 2;
  const x = round(cx + r * Math.sin(angle));
  const y = round(cy - r * Math.cos(angle));
  return `M${cx} ${cy - r} A${r} ${r} 0 ${p > 0.5 ? 1 : 0} 1 ${x} ${y}`;
}

function progressFraction(view: KeyView): number {
  const track = view.snapshot?.track;
  if (!view.snapshot || !track || !(track.durationMs > 0)) return 0;
  const position = currentProgressMs(view.snapshot, view.now, view.clockOffsetMs ?? 0);
  // 1 % steps: the ring only changes the key image about every two seconds.
  return Math.round(Math.min(1, Math.max(0, position / track.durationMs)) * 100) / 100;
}

export function renderPlayPause(view: KeyView): string {
  const playing = isPlaying(view.snapshot);
  const glyph = playing ? GLYPHS.pause(COLORS.foreground) : GLYPHS.play(COLORS.foreground);
  if (view.status !== "connected") return offline(glyph, view.status);
  if (!view.snapshot?.track) {
    return frame(logo(0.1, 0.22) + `<circle cx="72" cy="72" r="34" fill="none" stroke="#fff" stroke-opacity=".12" stroke-width="3"/>${placed(GLYPHS.play(COLORS.muted), { scale: 0.5 })}`, {
      pressed: view.pressed
    });
  }
  const ring = arc(72, 72, 41, progressFraction(view));
  return frame(
    artBackground(view) +
      `<rect y="40" width="${SIZE}" height="104" fill="url(#scrim)"/>` +
      `<circle cx="72" cy="72" r="41" fill="none" stroke="#fff" stroke-opacity=".28" stroke-width="5"/>` +
      (ring ? `<path d="${ring}" fill="none" stroke="url(#g)" stroke-width="5" stroke-linecap="round"/>` : "") +
      `<circle cx="72" cy="72" r="34" fill="${COLORS.tileBottom}" fill-opacity=".78"/>` +
      `<circle cx="72" cy="72" r="34" fill="none" stroke="#fff" stroke-opacity=".16" stroke-width="1.5"/>` +
      placed(playing ? GLYPHS.pause(COLORS.foreground) : GLYPHS.play(COLORS.foreground), { scale: 0.56 }),
    { pressed: view.pressed, art: !!view.art }
  );
}

/** Soft disc behind a glyph, so a bare glyph key still has a clear target. */
function disc(opacity = 0.05, cy = 72): string {
  return `<circle cx="72" cy="${cy}" r="52" fill="#fff" fill-opacity="${opacity}" stroke="#fff" stroke-opacity=".08" stroke-width="1.5"/>`;
}

export function renderNext(view: KeyView): string {
  if (view.status !== "connected") return offline(GLYPHS.next(COLORS.foreground), view.status);
  return frame(disc() + GLYPHS.next(view.pressed ? BRAND : COLORS.foreground), { pressed: view.pressed });
}

export function renderPrevious(view: KeyView): string {
  if (view.status !== "connected") return offline(GLYPHS.previous(COLORS.foreground), view.status);
  return frame(disc() + GLYPHS.previous(view.pressed ? BRAND : COLORS.foreground), { pressed: view.pressed });
}

export function renderLike(view: KeyView): string {
  const liked = view.snapshot?.track?.liked;
  if (view.status !== "connected") return offline(GLYPHS.heart(COLORS.foreground, false), view.status);
  if (!view.snapshot?.track || liked === null || liked === undefined) {
    return frame(`<g opacity="0.45">${GLYPHS.heart(COLORS.muted, false)}</g>`, { pressed: view.pressed });
  }
  if (liked) {
    return frame(
      `<circle cx="72" cy="72" r="56" fill="${COLORS.accent}" fill-opacity=".12"/>` + GLYPHS.heart(BRAND, true),
      { pressed: view.pressed }
    );
  }
  return frame(GLYPHS.heart(COLORS.foreground, false), { pressed: view.pressed });
}

/** A key with a glyph in a gradient disc when on, a plain muted glyph when off, and a label. */
function toggleKey(view: KeyView, glyph: (stroke: string) => string, on: boolean, label: string, extra = ""): string {
  const body = on
    ? `<circle cx="72" cy="62" r="48" fill="${BRAND}"/>${placed(glyph(COLORS.tileBottom), { scale: 0.78, dy: -10 })}${extra}`
    : `<circle cx="72" cy="62" r="48" fill="#fff" fill-opacity=".04" stroke="#fff" stroke-opacity=".1" stroke-width="2"/>${placed(glyph("#7d7d8e"), { scale: 0.78, dy: -10 })}`;
  return frame(body + text(label, 131, 19, { fill: on ? COLORS.foreground : COLORS.muted, weight: 600 }), { pressed: view.pressed });
}

export function renderShuffle(view: KeyView): string {
  if (view.status !== "connected") return offline(GLYPHS.shuffle(COLORS.foreground), view.status);
  const on = !!view.snapshot?.shuffle;
  return toggleKey(view, GLYPHS.shuffle, on, on ? "Shuffle on" : "Shuffle off");
}

export function renderRepeat(view: KeyView): string {
  if (view.status !== "connected") return offline(GLYPHS.repeat(COLORS.foreground), view.status);
  const mode = view.snapshot?.repeat ?? "off";
  const badge =
    mode === "track"
      ? `<circle cx="72" cy="62" r="17" fill="${COLORS.tileBottom}"/>` + text("1", 71, 24, { weight: 800, fill: COLORS.foreground })
      : "";
  return toggleKey(view, GLYPHS.repeat, mode !== "off", mode === "track" ? "Repeat one" : mode === "context" ? "Repeat all" : "Repeat off", badge);
}

/** Ten level segments filled with the brand gradient up to the volume. */
function levelBar(volume: number, y: number): string {
  const segments = 10;
  const left = 14;
  const gap = 3;
  const width = (SIZE - 2 * left - gap * (segments - 1)) / segments;
  const filled = Math.round((Math.min(100, Math.max(0, volume)) / 100) * segments);
  let out = "";
  for (let i = 0; i < segments; i++) {
    const x = round(left + i * (width + gap), 1);
    out += `<rect x="${x}" y="${y}" width="${round(width, 1)}" height="10" rx="3" fill="${i < filled ? "url(#gx)" : COLORS.off}"/>`;
  }
  return out;
}

export function renderVolume(view: KeyView, direction: "up" | "down"): string {
  const sign =
    direction === "up"
      ? `<path d="M96 72 H122 M109 59 V85" stroke="${COLORS.foreground}" stroke-width="9" stroke-linecap="round"/>`
      : `<path d="M96 72 H122" stroke="${COLORS.foreground}" stroke-width="9" stroke-linecap="round"/>`;
  const speaker = (fill: string) => GLYPHS.speaker(fill) + sign;
  const glyph = (fill: string) => `<g transform="translate(-6 0)">${speaker(fill)}</g>`;
  if (view.status !== "connected") return offline(glyph(COLORS.foreground), view.status);
  const snapshot = view.snapshot;
  const muted = !!snapshot?.muted;
  const volume = snapshot ? Math.round(snapshot.volume) : 0;
  const label = snapshot ? (muted ? "Muted" : `${volume}%`) : "";
  return frame(
    placed(glyph(view.pressed ? BRAND : COLORS.foreground), { scale: 0.74, dy: -41 }) +
      text(label, 98, 30, { weight: 700, fill: muted ? COLORS.accent : COLORS.foreground }) +
      levelBar(muted ? 0 : volume, 114),
    { pressed: view.pressed }
  );
}

export function renderMute(view: KeyView): string {
  const muted = !!view.snapshot?.muted;
  const volume = view.snapshot?.volume ?? 100;
  if (view.status !== "connected") return offline(GLYPHS.speaker(COLORS.foreground) + GLYPHS.waves(COLORS.foreground), view.status);
  const glyph = muted
    ? `<g transform="translate(-4 0)">${GLYPHS.speaker(BRAND)}</g>` +
      `<path d="M30 34 L116 110" stroke="${COLORS.tileBottom}" stroke-width="20" stroke-linecap="round"/>` +
      `<path d="M30 34 L116 110" stroke="${BRAND}" stroke-width="9" stroke-linecap="round"/>`
    : `<g transform="translate(-10 0)">${GLYPHS.speaker(COLORS.foreground)}${GLYPHS.waves(COLORS.foreground, Math.max(volume, 40))}</g>`;
  return frame(placed(glyph, { scale: 0.85, dy: -12 }) + text(muted ? "Muted" : "Sound on", 131, 19, { fill: muted ? COLORS.foreground : COLORS.muted }), { pressed: view.pressed });
}

/** Width in pixels of the Now Playing text column. */
const NOW_PLAYING_TEXT_WIDTH = 124;

export function renderNowPlaying(view: KeyView): string {
  if (view.status !== "connected") return offline(logo(0.1, 1, 0).replace(/<g /, '<g '), view.status).replace(/<g opacity="0.3"><g /, '<g opacity="0.3"><g ');
  const track = view.snapshot?.track;
  if (!track) return frame(logo(0.1, 0.4, -8) + text("Nothing playing", 128, 18, { fill: COLORS.caption }), { pressed: view.pressed });
  const tick = view.tick ?? 0;
  const paused = !isPlaying(view.snapshot);
  const fraction = progressFraction(view);
  const pausedBadge = paused
    ? `<circle cx="120" cy="24" r="16" fill="${COLORS.tileBottom}" fill-opacity=".75"/>${placed(GLYPHS.pause(COLORS.foreground), { scale: 0.26 }).replace("translate(72 72)", "translate(120 24)")}`
    : "";
  return frame(
    artBackground(view) +
      `<rect y="52" width="${SIZE}" height="92" fill="url(#scrim)"/>` +
      pausedBadge +
      scrollingText("t", track.title || "Unknown", 10, 108, 21, 700, COLORS.foreground, NOW_PLAYING_TEXT_WIDTH, tick) +
      text(fitText(artistLine(track) || "Unknown artist", 16, 500, NOW_PLAYING_TEXT_WIDTH), 129, 16, { weight: 500, anchor: "start", x: 10, fill: "#d8d8e2" }) +
      `<rect x="10" y="136" width="124" height="4" rx="2" fill="#fff" fill-opacity=".22"/>` +
      (fraction > 0 ? `<rect x="10" y="136" width="${round(124 * fraction, 1)}" height="4" rx="2" fill="url(#gx)"/>` : ""),
    { pressed: view.pressed, art: !!view.art }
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

// ---------------------------------------------------------------------------------------------
// Touch strip (Stream Deck +): each dial owns a 200 x 100 segment.
// ---------------------------------------------------------------------------------------------

/** Layout files under the plugin folder. "now-playing" is the manifest default. */
export type DialLayoutName = "now-playing" | "volume";
export const DIAL_LAYOUT_FILES: Record<DialLayoutName, string> = {
  "now-playing": "layouts/now-playing.json",
  volume: "layouts/volume.json"
};

export type DialFrame = {
  layout: DialLayoutName;
  /** Values for the items of that layout: strings for pixmaps and text, objects for bars. */
  values: Record<string, string | { value: number; bar_fill_c: string }>;
};

export type DialOverlay = { kind: "volume"; volume: number } | { kind: "seek"; positionMs: number } | null;

const STRIP_W = 200;
const STRIP_H = 100;

function stripSvg(body: string, defs = ""): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${STRIP_W}" height="${STRIP_H}" viewBox="0 0 ${STRIP_W} ${STRIP_H}">` +
    `<defs>${GRADIENT_DEFS}${defs}</defs>${body}</svg>`
  );
}

/** Small one-entry memo: art stays the same for a whole track, while the strip redraws every second. */
function memo<T>(compute: (input: string) => T): (input: string) => T {
  let lastInput: string | null = null;
  let lastValue: T | null = null;
  return input => {
    if (lastInput !== input || lastValue === null) {
      lastValue = compute(input);
      lastInput = input;
    }
    return lastValue;
  };
}

/** Darkened, blurred artwork across the whole segment (an unblurred, darkened copy where SVG blur is not drawn). */
const stripBackground = memo((art: string): string => {
  const safe = escapeXml(art);
  const body = art
    ? `<rect width="200" height="100" fill="${COLORS.tileBottom}"/>` +
      `<image x="-30" y="-80" width="260" height="260" preserveAspectRatio="xMidYMid slice" href="${safe}" xlink:href="${safe}" filter="url(#blur)" opacity=".9"/>` +
      `<rect width="200" height="100" fill="#05050a" fill-opacity=".62"/>` +
      `<rect width="200" height="100" fill="url(#fade)"/>`
    : `<rect width="200" height="100" fill="url(#plain)"/>` +
      `<g opacity=".08" transform="translate(112 -34) scale(.17)"><path d="${S_PATH}" fill="none" stroke="url(#g)" stroke-width="118" stroke-linecap="round"/></g>`;
  const defs =
    `<filter id="blur" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="9"/></filter>` +
    `<linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#05050a" stop-opacity="0"/><stop offset="1" stop-color="#05050a" stop-opacity=".5"/></linearGradient>` +
    `<linearGradient id="plain" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${COLORS.tileTop}"/><stop offset="1" stop-color="${COLORS.tileBottom}"/></linearGradient>`;
  return svgToDataUrl(stripSvg(body, defs));
});

/** 60 px rounded cover tile for the strip; a pause badge marks a paused track. */
const stripArtTile = memo((key: string): string => {
  const [paused, art] = [key.startsWith("1"), key.slice(1)];
  const safe = escapeXml(art);
  const content = art
    ? `<image x="0" y="0" width="60" height="60" preserveAspectRatio="xMidYMid slice" href="${safe}" xlink:href="${safe}"/>`
    : `<rect width="60" height="60" fill="${COLORS.tileTop}"/><g transform="translate(6.6 3) scale(.0468)"><path d="${S_PATH}" fill="none" stroke="url(#g)" stroke-width="118" stroke-linecap="round"/></g>`;
  const badge = paused
    ? `<rect width="60" height="60" fill="#05050a" fill-opacity=".45"/><circle cx="30" cy="30" r="15" fill="${COLORS.tileBottom}" fill-opacity=".8"/><rect x="24" y="22" width="4.5" height="16" rx="1.6" fill="#fff"/><rect x="31.5" y="22" width="4.5" height="16" rx="1.6" fill="#fff"/>`
    : "";
  return svgToDataUrl(
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="60" height="60" viewBox="0 0 60 60">` +
      `<defs>${GRADIENT_DEFS.replace(/x1="22" y1="22" x2="122" y2="122"/, 'x1="0" y1="0" x2="60" y2="60"')}<clipPath id="r"><rect width="60" height="60" rx="10"/></clipPath></defs>` +
      `<g clip-path="url(#r)">${content}${badge}</g><rect x=".5" y=".5" width="59" height="59" rx="9.5" fill="none" stroke="#fff" stroke-opacity=".16"/></svg>`
  );
});

/** Speaker icon for the volume overlay, with 0 to 3 sound waves. */
function volumeIcon(volume: number): string {
  return svgToDataUrl(
    `<svg xmlns="http://www.w3.org/2000/svg" width="56" height="56" viewBox="12 12 120 120"><defs>${GRADIENT_DEFS}</defs>` +
      `<g transform="translate(-4 0)">${GLYPHS.speaker(BRAND)}${volume < 1 ? `<path d="M88 62 L116 90 M116 62 L88 90" stroke="${COLORS.foreground}" stroke-width="9" stroke-linecap="round"/>` : GLYPHS.waves(BRAND, volume)}</g></svg>`
  );
}

function plainValue(value: number): number {
  return Math.round(value * 2) / 2;
}

export function dialFeedback(view: KeyView, overlay: DialOverlay = null): DialFrame {
  const art = view.art ?? "";
  if (view.status !== "connected") {
    return {
      layout: "now-playing",
      values: {
        bg: stripBackground(""),
        art: stripArtTile("0"),
        track: "Spotlight",
        artist: caption(view.status) ?? "Offline",
        time: "",
        progress: { value: 0, bar_fill_c: IDLE_BAR }
      }
    };
  }
  const snapshot = view.snapshot;
  const track = snapshot?.track ?? null;
  if (overlay?.kind === "volume") {
    return {
      layout: "volume",
      values: {
        bg: stripBackground(art),
        icon: volumeIcon(overlay.volume),
        label: "Volume",
        value: `${overlay.volume}%`,
        bar: { value: overlay.volume, bar_fill_c: BRAND_BAR }
      }
    };
  }
  if (!track || !snapshot) {
    return {
      layout: "now-playing",
      values: {
        bg: stripBackground(""),
        art: stripArtTile("0"),
        track: "Nothing playing",
        artist: "",
        time: "",
        progress: { value: 0, bar_fill_c: IDLE_BAR }
      }
    };
  }
  const duration = Math.max(0, track.durationMs || 0);
  const position = overlay?.kind === "seek" ? overlay.positionMs : currentProgressMs(snapshot, view.now, view.clockOffsetMs ?? 0);
  const percent = duration > 0 ? plainValue((Math.min(position, duration) / duration) * 100) : 0;
  const playing = isPlaying(snapshot);
  return {
    layout: "now-playing",
    values: {
      bg: stripBackground(art),
      art: stripArtTile(`${playing ? "0" : "1"}${art}`),
      track: track.title || "Unknown",
      artist: artistLine(track),
      time: `${overlay?.kind === "seek" ? "Seek " : ""}${formatTime(position)} / ${formatTime(duration)}`,
      progress: { value: percent, bar_fill_c: overlay?.kind === "seek" ? SEEK_BAR : playing ? BRAND_BAR : IDLE_BAR }
    }
  };
}

/**
 * Monochrome white-on-transparent icon for the Stream Deck action list (manifest Actions[].Icon).
 * Used by scripts/generate-images.mjs, not at runtime.
 */
export function actionListIcon(kind: KeyKind | "dial" | "category"): string {
  const white = "#ffffff";
  const plus = `<path d="M96 72 H122 M109 59 V85" stroke="${white}" stroke-width="10" stroke-linecap="round"/>`;
  const minus = `<path d="M96 72 H122" stroke="${white}" stroke-width="10" stroke-linecap="round"/>`;
  const slash = `<path d="M30 34 L116 110" stroke="${white}" stroke-width="10" stroke-linecap="round"/>`;
  const s = `<g transform="translate(12 12) scale(0.1171875)"><path d="${S_PATH}" fill="none" stroke="${white}" stroke-width="130" stroke-linecap="round"/></g>`;
  const speaker = `<g transform="translate(-6 0)">${GLYPHS.speaker(white)}`;
  const bodies: Record<KeyKind | "dial" | "category", string> = {
    playPause: GLYPHS.play(white),
    next: GLYPHS.next(white),
    previous: GLYPHS.previous(white),
    like: GLYPHS.heart(white, false),
    shuffle: GLYPHS.shuffle(white),
    repeat: GLYPHS.repeat(white),
    volumeUp: `${speaker}${plus}</g>`,
    volumeDown: `${speaker}${minus}</g>`,
    mute: `${speaker}</g>${slash}`,
    nowPlaying: s,
    category: s,
    dial:
      `<circle cx="72" cy="72" r="42" fill="none" stroke="${white}" stroke-width="10"/><path d="M72 72 L72 42" stroke="${white}" stroke-width="10" stroke-linecap="round"/>` +
      `<g fill="none" stroke="${white}" stroke-width="8" stroke-linecap="round"><path d="M22 52 Q16 72 22 92"/><path d="M122 52 Q128 72 122 92"/></g>`
  };
  return `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="22 22 100 100">${bodies[kind]}</svg>`;
}
