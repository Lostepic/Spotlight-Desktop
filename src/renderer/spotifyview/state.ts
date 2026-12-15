// Reads the web player's state into the provider-neutral snapshot shape.
//
// Sources, in order of preference:
//  1. navigator.mediaSession (metadata, playbackState) - shared with the page across worlds.
//  2. The main-world hook (scripts/page-hook.script.js): setPositionState values and the media element.
//  3. The player bar's data-testid DOM (selectors.ts), which also gives the track URI, like state,
//     shuffle/repeat and volume.

import { PlaybackState, RepeatMode, type Artwork, type PlayerSnapshot, type Track } from "~shared/playback";
import type { PageBridge } from "./bridge";
import { parseClock, rangeFraction, text, uriFromHref } from "./dom";
import { find, findAll } from "./selectors";

const HTTPS_IMAGE = /^https:\/\/[^/\s]+\//;

function parseSizes(sizes: string | undefined): { width: number; height: number } {
  const match = /(\d+)x(\d+)/i.exec(sizes ?? "");
  return match ? { width: Number(match[1]), height: Number(match[2]) } : { width: 0, height: 0 };
}

function mediaSessionArtwork(): Artwork[] {
  const artwork = navigator.mediaSession?.metadata?.artwork ?? [];
  const result: Artwork[] = [];
  for (const image of artwork) {
    if (typeof image?.src === "string" && HTTPS_IMAGE.test(image.src) && image.src.length < 2048) result.push({ url: image.src, ...parseSizes(image.sizes) });
  }
  return result.slice(0, 8);
}

function domArtwork(): Artwork[] {
  const img = find<HTMLImageElement>("trackArtwork");
  const src = img?.currentSrc || img?.src;
  if (!src || !HTTPS_IMAGE.test(src) || src.length >= 2048) return [];
  const result: Artwork[] = [{ url: src, width: img.naturalWidth || 64, height: img.naturalHeight || 64 }];
  // Spotify serves the same image id at other sizes; srcset lists them when present.
  for (const candidate of (img.srcset ?? "").split(",")) {
    const [url, size] = candidate.trim().split(/\s+/);
    const width = Number.parseInt(size ?? "", 10);
    if (url && HTTPS_IMAGE.test(url) && url !== src && Number.isFinite(width)) result.push({ url, width, height: width });
  }
  return result.slice(0, 8);
}

/** Liked state from the add/like button: aria-checked is locale-independent. null when unknown. */
export function readLiked(): boolean | null {
  const button = find("likeButton");
  const checked = button?.getAttribute("aria-checked");
  return checked === "true" ? true : checked === "false" ? false : null;
}

export function readShuffle(): boolean | null {
  const button = find("shuffleButton");
  if (!button) return null;
  const checked = button.getAttribute("aria-checked") ?? button.getAttribute("aria-pressed");
  if (checked === "true" || checked === "mixed") return true;
  if (checked === "false") return false;
  // Smart shuffle / shuffle are both "on". English label fallback: "Enable shuffle" means off.
  const label = (button.getAttribute("aria-label") ?? "").toLowerCase();
  return label ? !label.startsWith("enable shuffle") : null;
}

export function readRepeat(): RepeatMode | null {
  const button = find("repeatButton");
  if (!button) return null;
  const checked = button.getAttribute("aria-checked");
  if (checked === "mixed") return RepeatMode.Track;
  if (checked === "true") return RepeatMode.Context;
  if (checked === "false") return RepeatMode.Off;
  const label = (button.getAttribute("aria-label") ?? "").toLowerCase();
  if (label === "disable repeat") return RepeatMode.Track;
  if (label === "enable repeat one") return RepeatMode.Context;
  if (label === "enable repeat") return RepeatMode.Off;
  return null;
}

/** Volume 0-100 from the volume slider, else the media element. */
export function readVolume(bridge: PageBridge): number | null {
  const fraction = rangeFraction(find<HTMLInputElement>("volumeInput"));
  if (fraction !== null) return Math.round(fraction * 100);
  const bar = find("volumeBar");
  const style = bar?.querySelector<HTMLElement>('[style*="--progress-bar-transform"]')?.style.getPropertyValue("--progress-bar-transform");
  const percent = style ? Number.parseFloat(style) : NaN;
  if (Number.isFinite(percent)) return Math.round(Math.max(0, Math.min(100, percent)));
  return bridge.media ? Math.round(bridge.media.volume * 100) : null;
}

export function readPlaybackState(bridge: PageBridge): PlaybackState {
  const media = bridge.media;
  if (media?.waiting) return PlaybackState.Buffering;
  const session = navigator.mediaSession?.playbackState;
  if (session === "playing") return PlaybackState.Playing;
  if (session === "paused") return PlaybackState.Paused;
  if (media) return media.paused ? PlaybackState.Paused : PlaybackState.Playing;
  // aria-label is localized; English fallback only.
  const label = (find("playPauseButton")?.getAttribute("aria-label") ?? "").toLowerCase();
  if (label === "pause") return PlaybackState.Playing;
  if (label === "play") return PlaybackState.Paused;
  return PlaybackState.Unknown;
}

/** Position and duration in ms. Prefers the Media Session position state, extrapolated while playing. */
export function readProgress(bridge: PageBridge, playing: boolean): { progressMs: number | null; durationMs: number | null } {
  let progressMs: number | null = null;
  let durationMs: number | null = null;
  const position = bridge.position;
  if (position && position.position !== null) {
    const elapsed = playing ? ((Date.now() - position.receivedAt) / 1000) * (position.playbackRate || 1) : 0;
    progressMs = Math.round((position.position + elapsed) * 1000);
    if (position.duration) durationMs = Math.round(position.duration * 1000);
  }
  if (durationMs === null) durationMs = parseClock(text(find("duration")));
  if (progressMs === null) progressMs = parseClock(text(find("position")));
  if (progressMs === null && durationMs) {
    const fraction = rangeFraction(find<HTMLInputElement>("progressInput"));
    if (fraction !== null) progressMs = Math.round(fraction * durationMs);
  }
  if (progressMs === null && bridge.media) progressMs = Math.round(bridge.media.currentTime * 1000);
  if (durationMs === null && bridge.media?.duration) durationMs = Math.round(bridge.media.duration * 1000);
  if (durationMs !== null && progressMs !== null) progressMs = Math.min(progressMs, durationMs);
  return { progressMs: progressMs !== null ? Math.max(0, progressMs) : null, durationMs };
}

export function readTrack(durationMs: number | null): Track | null {
  const metadata = navigator.mediaSession?.metadata;
  const link = find<HTMLAnchorElement>("trackTitleLink");
  const parsed = uriFromHref(link?.getAttribute("href"));
  const title = (metadata?.title || text(link)).slice(0, 500);
  if (!title) return null;
  const domArtists = findAll<HTMLAnchorElement>("trackArtistLinks").map(text).filter(Boolean);
  const artists = domArtists.length ? domArtists : (metadata?.artist ?? "").split(/,\s*/).filter(Boolean);
  const artwork = mediaSessionArtwork();
  const images = artwork.length ? artwork : domArtwork();
  const largest = [...images].sort((a, b) => b.width - a.width)[0];
  const type = parsed?.type === "episode" ? "episode" : "track";
  const id = parsed && (parsed.type === "track" || parsed.type === "episode") ? parsed.id : "";
  return {
    id,
    uri: id ? `spotify:${type}:${id}` : "",
    title,
    artists: artists.slice(0, 20).map(artist => artist.slice(0, 200)),
    album: (metadata?.album ?? "").slice(0, 500),
    ...(parsed?.albumId ? { albumId: parsed.albumId } : {}),
    ...(largest ? { artworkUrl: largest.url } : {}),
    artwork: images,
    durationMs: durationMs ?? 0,
    liked: readLiked(),
    kind: type
  };
}

export type ReadState = Partial<PlayerSnapshot>;

/** A full read of everything the player bar shows. Fields that cannot be read are omitted. */
export function readSnapshot(bridge: PageBridge, free: boolean | null): ReadState {
  const state = readPlaybackState(bridge);
  const { progressMs, durationMs } = readProgress(bridge, state === PlaybackState.Playing);
  const snapshot: ReadState = { state, track: readTrack(durationMs) };
  if (progressMs !== null) snapshot.progressMs = progressMs;
  const volume = readVolume(bridge);
  if (volume !== null) {
    snapshot.volume = volume;
    snapshot.muted = volume === 0 || bridge.media?.muted === true;
  }
  const shuffle = readShuffle();
  if (shuffle !== null) snapshot.shuffle = shuffle;
  const repeat = readRepeat();
  if (repeat !== null) snapshot.repeat = repeat;
  // The web player streams AAC; Spotify documents up to 256 kbps for Premium and 128 kbps for Free.
  snapshot.audioQuality = free === true ? "AAC 128 kbps (web player)" : free === false ? "AAC up to 256 kbps (web player)" : "AAC (web player)";
  snapshot.device = { id: "web-player", name: "Built-in web player", type: "Computer", active: true };
  return snapshot;
}
