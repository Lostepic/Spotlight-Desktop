import type { Artwork, PlayerSnapshot, Track } from "./types.js";

// Pure helpers with no Stream Deck or network dependencies, so they can be unit tested.

export const DEFAULT_HOST = "127.0.0.1";
export const DEFAULT_PORT = 9873;

/**
 * The companion server only listens on loopback and rejects other Host headers, so the
 * plugin refuses anything else too. This keeps the token from ever being sent off the machine.
 */
export function normalizeHost(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const host = input.trim().toLowerCase();
  if (host === "127.0.0.1" || host === "localhost") return host;
  if (host === "::1" || host === "[::1]") return "[::1]";
  return null;
}

export function normalizePort(input: unknown): number | null {
  const port = typeof input === "string" && input.trim() !== "" ? Number(input) : input;
  if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  return port;
}

/** Reconnect delay: 1 s, 2 s, 4 s ... capped at 30 s, with up to 20% jitter. */
export function backoffDelay(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(30_000, 1_000 * 2 ** Math.max(0, Math.min(attempt, 15)));
  return Math.round(base * (1 + 0.2 * random()));
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Current playback position. While playing, the snapshot's progress is advanced by the time
 * since it was sampled. clockOffsetMs is (local now - serverTime) when the snapshot arrived.
 */
export function currentProgressMs(snapshot: PlayerSnapshot | null, now: number, clockOffsetMs = 0): number {
  if (!snapshot?.track) return 0;
  const duration = Math.max(0, snapshot.track.durationMs || 0);
  let progress = snapshot.progressMs || 0;
  if (snapshot.state === "playing" && snapshot.progressUpdatedAt > 0) {
    progress += Math.max(0, now - clockOffsetMs - snapshot.progressUpdatedAt);
  }
  return duration > 0 ? clamp(progress, 0, duration) : Math.max(0, progress);
}

/** "3:07", or "1:02:03" past an hour. */
export function formatTime(ms: number): string {
  const total = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
}

/** Applies dial ticks to a volume, in steps, clamped to 0-100. */
export function volumeAfterTicks(volume: number, ticks: number, step: number): number {
  return clamp(Math.round(volume + ticks * step), 0, 100);
}

/** Applies dial ticks to a position, clamped to the track. */
export function seekAfterTicks(positionMs: number, ticks: number, stepMs: number, durationMs: number): number {
  return clamp(Math.round(positionMs + ticks * stepMs), 0, Math.max(0, durationMs));
}

/** The smallest artwork at least minSize wide (keys are 144 px at @2x), else the largest, else artworkUrl. */
export function pickArtworkUrl(track: Track | null | undefined, minSize = 144): string | null {
  if (!track) return null;
  const images = (track.artwork ?? []).filter((image: Artwork) => typeof image?.url === "string" && image.url !== "");
  if (images.length > 0) {
    const sized = images.map(image => ({ url: image.url, width: image.width ?? 0 }));
    const bigEnough = sized.filter(image => image.width >= minSize).sort((a, b) => a.width - b.width);
    if (bigEnough.length > 0) return bigEnough[0].url;
    return sized.sort((a, b) => b.width - a.width)[0].url;
  }
  return track.artworkUrl || null;
}

/** Only Spotify's image CDNs are fetched for artwork. */
export function isAllowedArtworkUrl(input: string): boolean {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
  const host = url.hostname.toLowerCase();
  return host.endsWith(".scdn.co") || host.endsWith(".spotifycdn.com");
}

/**
 * A window of maxChars characters into text that scrolls by one character per tick.
 * Short text is returned as it is.
 */
export function marquee(text: string, maxChars: number, tick: number, gap = "     "): string {
  const chars = Array.from(text);
  if (chars.length <= maxChars) return text;
  const loop = [...chars, ...Array.from(gap)];
  const start = ((tick % loop.length) + loop.length) % loop.length;
  const doubled = [...loop, ...loop];
  return doubled.slice(start, start + maxChars).join("");
}

/** Cuts text to maxChars characters, ending with an ellipsis when cut. */
export function truncate(text: string, maxChars: number): string {
  const chars = Array.from(text);
  if (chars.length <= maxChars) return text;
  return chars.slice(0, Math.max(1, maxChars - 1)).join("") + "…";
}

/**
 * Rough rendered width in pixels of text at a font size, for Segoe UI / Helvetica style fonts.
 * SVG has no text measuring, so layout code (marquee, truncation) uses this estimate.
 */
export function estimateTextWidth(text: string, size: number, weight = 600): number {
  let units = 0;
  for (const char of Array.from(text)) {
    const code = char.codePointAt(0) ?? 0;
    if (code >= 0x2e80) units += 1;
    else if ("iIjl.,:;'!|".includes(char)) units += 0.28;
    else if ("ft()[]/\\ \"`-".includes(char)) units += 0.36;
    else if ("mwMW@%".includes(char)) units += 0.88;
    else if (char >= "A" && char <= "Z") units += 0.65;
    else if (char >= "0" && char <= "9") units += 0.57;
    else units += 0.53;
  }
  return units * size * (weight >= 700 ? 1.05 : 1);
}

/** Cuts text with an ellipsis so that its estimated width fits maxWidth pixels. */
export function fitText(text: string, size: number, weight: number, maxWidth: number): string {
  if (estimateTextWidth(text, size, weight) <= maxWidth) return text;
  const chars = Array.from(text);
  while (chars.length > 1 && estimateTextWidth(chars.join("") + "\u2026", size, weight) > maxWidth) chars.pop();
  return chars.join("").trimEnd() + "\u2026";
}

/**
 * Pixel offset of a scrolling line. Text that fits does not scroll (offset 0, period 0). Longer text
 * waits `hold` ticks, then moves `step` px per tick until a copy `gap` px behind has taken its place.
 */
export function scrollOffset(textWidth: number, maxWidth: number, tick: number, step = 8, hold = 4, gap = 36): { offset: number; period: number } {
  if (textWidth <= maxWidth) return { offset: 0, period: 0 };
  const period = textWidth + gap;
  const moving = Math.ceil(period / step);
  const phase = ((tick % (hold + moving)) + hold + moving) % (hold + moving);
  return { offset: Math.min(period, Math.max(0, phase - hold) * step), period };
}

export function artistLine(track: Track | null | undefined): string {
  if (!track) return "";
  return (track.artists ?? []).filter(Boolean).join(", ");
}

/** Friendly text for a companion API error code. */
export function describeApiError(code: string | undefined): string {
  switch (code) {
    case "AUTHORIZATION_DISABLED":
      return "Pairing is closed. In Spotlight, open Settings > Integrations and turn on 'Pair a Stream Deck or companion', then try again.";
    case "AUTHORIZATION_DENIED":
      return "The pairing request was declined or timed out in Spotlight.";
    case "AUTHORIZATION_INVALID":
      return "The pairing code expired. Try again.";
    case "AUTHORIZATION_TIME_OUT":
      return "Spotlight could not issue a pairing code. Try again.";
    case "AUTHORIZATION_TOO_MANY":
      return "Too many approval windows are open in Spotlight. Close them and try again.";
    case "UNAUTHORIZED":
    case "UNAUTHENTICATED":
      return "Spotlight no longer accepts this plugin's token. Pair again.";
    case "PLAYER_UNAVAILABLE":
      return "Spotlight has no active player (for example, while signed out of Spotify).";
    case "RATE_LIMITED":
      return "Too many commands. Slow down a little.";
    case "UNREACHABLE":
      return "Spotlight is not reachable. Start it and turn on the companion server under Settings > Integrations.";
    default:
      return code ? `Spotlight returned ${code}.` : "Something went wrong.";
  }
}
