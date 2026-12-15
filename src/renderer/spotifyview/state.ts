// Reads the web player's state into the provider-neutral snapshot shape.
//
// Sources, in order of preference:
//  1. The player bar's DOM (selectors.ts): title/artists/artwork, like state, shuffle/repeat, volume
//     and the progress slider (whose max is the duration in ms and whose --progress-bar-transform is
//     the exact position).
//  2. navigator.mediaSession: metadata (title/artist/album/artwork). Its playbackState is "none" in
//     today's web player, so it is only used when it says "playing"/"paused".
//  3. The main-world hook (scripts/page-hook.script.js): setPositionState values, the media element
//     the player plays through (usually an off-document <video> with a blob: src), and the
//     now-playing track URI (track-identity.ts).
//
// The helpers named decide*/compute*/parse* are pure so they can be unit tested (tests/web-player.cjs).

import { PlaybackState, RepeatMode, type Artwork, type PlaybackDevice, type PlayerSnapshot, type Track } from "~shared/playback";
import type { PageBridge, PageMediaState, PagePosition } from "./bridge";
import { parseClock, rangeFraction, text, uriFromHref } from "./dom";
import { find, findAll } from "./selectors";

const HTTPS_IMAGE = /^https:\/\/[^/\s]+\//;
/** Media that has not advanced for this long while not paused counts as buffering. */
export const STALL_MS = 1500;
/** Position state and DOM disagreeing by more than this means the position state is stale. */
const POSITION_AGREEMENT_MS = 2500;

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

//#region Pure helpers
/** "34.5%" (a --progress-bar-transform value) -> 0.345, or null. */
export function parsePercent(value: string | null | undefined): number | null {
  const match = /^\s*(-?\d+(?:\.\d+)?)%\s*$/.exec(value ?? "");
  if (!match) return null;
  const percent = Number(match[1]);
  return Number.isFinite(percent) ? Math.max(0, Math.min(1, percent / 100)) : null;
}

/** aria-checked/aria-pressed/label of the shuffle button -> on/off, or null when unknown. */
export function parseShuffle(checked: string | null, label: string | null): boolean | null {
  if (checked === "true" || checked === "mixed") return true;
  if (checked === "false") return false;
  // "Enable Shuffle for <context>" means off; "Enable Smart Shuffle ..." / "Disable Shuffle ..." mean on.
  const value = (label ?? "").trim().toLowerCase();
  return value ? !value.startsWith("enable shuffle") : null;
}

export function parseRepeat(checked: string | null, label: string | null): RepeatMode | null {
  if (checked === "mixed") return RepeatMode.Track;
  if (checked === "true") return RepeatMode.Context;
  if (checked === "false") return RepeatMode.Off;
  const value = (label ?? "").trim().toLowerCase();
  if (value === "disable repeat") return RepeatMode.Track;
  if (value === "enable repeat one") return RepeatMode.Context;
  if (value === "enable repeat") return RepeatMode.Off;
  return null;
}

/** "Playing on Living Room" -> "Living Room" (English prefix only; other locales keep the full text). */
export function parseRemoteDeviceName(value: string | null | undefined): string | null {
  const name = (value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^playing on\s+/i, "")
    .slice(0, 100);
  return name || null;
}

/**
 * Tracks whether the media element's currentTime advances. Samples carry the time they were received
 * from the hook, so a hook that stops reporting never looks like a stall.
 */
export class MediaClock {
  private currentTime = -1;
  private since = 0;
  private latest = 0;
  private paused = true;

  public sample(media: PageMediaState | null, receivedAt: number): void {
    if (!media || receivedAt <= 0) return;
    if (receivedAt < this.latest) return;
    if (media.paused || media.ended || media.currentTime !== this.currentTime || this.paused) {
      this.currentTime = media.currentTime;
      this.since = receivedAt;
    }
    this.paused = media.paused || media.ended;
    this.latest = receivedAt;
  }

  /** True when the element is not paused but currentTime has not moved for more than STALL_MS. */
  public get stalled(): boolean {
    return !this.paused && this.latest - this.since > STALL_MS;
  }
}

export type PlaybackInputs = {
  /** The web player is controlling another Connect device ("Playing on ..."); the local element is idle. */
  remote: boolean;
  session: MediaSessionPlaybackState | string | undefined;
  media: PageMediaState | null;
  stalled: boolean;
  /** aria-label of the play/pause button (localized; English is understood). */
  label: string | null;
};

export function decidePlaybackState({ remote, session, media, stalled, label }: PlaybackInputs): PlaybackState {
  const fromLabel = () => {
    const value = (label ?? "").trim().toLowerCase();
    if (value === "pause") return PlaybackState.Playing;
    if (value === "play") return PlaybackState.Paused;
    return null;
  };
  if (remote) return fromLabel() ?? (session === "playing" ? PlaybackState.Playing : session === "paused" ? PlaybackState.Paused : PlaybackState.Unknown);
  const localMedia = media && !media.ended ? media : null;
  if (session === "paused") return PlaybackState.Paused;
  if (session === "playing") return localMedia && !localMedia.paused && stalled ? PlaybackState.Buffering : PlaybackState.Playing;
  if (localMedia) {
    if (localMedia.paused) return fromLabel() === PlaybackState.Playing ? PlaybackState.Buffering : PlaybackState.Paused;
    return stalled ? PlaybackState.Buffering : PlaybackState.Playing;
  }
  return fromLabel() ?? PlaybackState.Unknown;
}

export type ProgressInputs = {
  /** --progress-bar-transform of the progress bar, 0-1. */
  barFraction: number | null;
  /** The progress range input (Spotify uses milliseconds: max = duration, value = position, step 5000). */
  input: { min: number; max: number; value: number } | null;
  positionText: string | null;
  durationText: string | null;
  position: PagePosition | null;
  media: PageMediaState | null;
  playing: boolean;
  now: number;
};

/** Position and duration in ms. The DOM is authoritative; the position state refines it when they agree. */
export function computeProgress(inputs: ProgressInputs): { progressMs: number | null; durationMs: number | null } {
  const { barFraction, input, positionText, durationText, position, media, playing, now } = inputs;
  const inputMs = input && Number.isFinite(input.max) && input.max > 1000 && input.min === 0 ? input : null;

  let durationMs: number | null = inputMs ? Math.round(inputMs.max) : null;
  if (durationMs === null && position?.duration) durationMs = Math.round(position.duration * 1000);
  if (durationMs === null) durationMs = parseClock(durationText);
  if (durationMs === null && media?.duration) durationMs = Math.round(media.duration * 1000);

  let domMs: number | null = null;
  if (barFraction !== null && durationMs) domMs = Math.round(barFraction * durationMs);
  if (domMs === null) domMs = parseClock(positionText);
  if (domMs === null && inputMs && Number.isFinite(inputMs.value)) domMs = Math.round(inputMs.value);

  let stateMs: number | null = null;
  if (position && position.position !== null) {
    const elapsed = playing ? ((now - position.receivedAt) / 1000) * (position.playbackRate || 1) : 0;
    stateMs = Math.round((position.position + elapsed) * 1000);
  }

  let progressMs: number | null;
  if (domMs !== null) progressMs = stateMs !== null && Math.abs(stateMs - domMs) <= POSITION_AGREEMENT_MS ? stateMs : domMs;
  else progressMs = stateMs ?? (media ? Math.round(media.currentTime * 1000) : null);

  if (durationMs !== null && progressMs !== null) progressMs = Math.min(progressMs, durationMs);
  return { progressMs: progressMs !== null ? Math.max(0, progressMs) : null, durationMs };
}
//#endregion

/** Liked state from the add/like button: aria-checked is locale-independent. null when unknown. */
export function readLiked(): boolean | null {
  const button = find("likeButton");
  const checked = button?.getAttribute("aria-checked");
  return checked === "true" ? true : checked === "false" ? false : null;
}

export function readShuffle(): boolean | null {
  const button = find("shuffleButton");
  if (!button) return null;
  return parseShuffle(button.getAttribute("aria-checked") ?? button.getAttribute("aria-pressed"), button.getAttribute("aria-label"));
}

export function readRepeat(): RepeatMode | null {
  const button = find("repeatButton");
  if (!button) return null;
  return parseRepeat(button.getAttribute("aria-checked"), button.getAttribute("aria-label"));
}

function barTransform(container: Element | null): number | null {
  const element = container?.querySelector<HTMLElement>('[style*="--progress-bar-transform"]');
  return parsePercent(element?.style.getPropertyValue("--progress-bar-transform"));
}

/** Volume 0-100. The slider's transform is exact; the range input is quantized to its 0.1 step. */
export function readVolume(bridge: PageBridge): number | null {
  const fraction = barTransform(find("volumeBar")) ?? rangeFraction(find<HTMLInputElement>("volumeInput"));
  if (fraction !== null) return Math.round(fraction * 100);
  return bridge.media ? Math.round(bridge.media.volume * 100) : null;
}

/** Name of the Connect device the web player is remote-controlling, or null when it plays locally. */
export function readRemoteDevice(): string | null {
  return parseRemoteDeviceName(text(find("remoteDeviceBanner", document, false)));
}

const mediaClock = new MediaClock();

export function readPlaybackState(bridge: PageBridge): PlaybackState {
  mediaClock.sample(bridge.media, bridge.mediaReceivedAt);
  return decidePlaybackState({
    remote: readRemoteDevice() !== null,
    session: navigator.mediaSession?.playbackState,
    media: bridge.media,
    stalled: mediaClock.stalled,
    label: find("playPauseButton")?.getAttribute("aria-label") ?? null
  });
}

export function readProgress(bridge: PageBridge, playing: boolean): { progressMs: number | null; durationMs: number | null } {
  const input = find<HTMLInputElement>("progressInput");
  const remote = readRemoteDevice() !== null;
  return computeProgress({
    barFraction: barTransform(find("progressBar")),
    input: input && input.type === "range" ? { min: Number(input.min || 0), max: Number(input.max || 0), value: Number(input.value) } : null,
    positionText: text(find("position")) || null,
    durationText: text(find("duration")) || null,
    // While remote-controlling, the local element and position state describe nothing that plays.
    position: remote ? null : bridge.position,
    media: remote ? null : bridge.media,
    playing,
    now: Date.now()
  });
}

/** The track shown in the player bar. `resolvedUri` comes from track-identity.ts (the title link points at the album). */
export function readTrack(durationMs: number | null, resolvedUri = ""): Track | null {
  const metadata = navigator.mediaSession?.metadata;
  const link = find<HTMLAnchorElement>("trackTitleLink");
  const parsed = uriFromHref(link?.getAttribute("href"));
  const title = (text(link) || metadata?.title || "").slice(0, 500);
  if (!title) return null;
  const domArtists = findAll<HTMLAnchorElement>("trackArtistLinks").map(text).filter(Boolean);
  const artists = domArtists.length ? domArtists : (metadata?.artist ?? "").split(/,\s*/).filter(Boolean);
  const artwork = mediaSessionArtwork();
  const images = artwork.length ? artwork : domArtwork();
  const largest = [...images].sort((a, b) => b.width - a.width)[0];
  const linked = parsed && (parsed.type === "track" || parsed.type === "episode") ? parsed : null;
  const resolved = /^spotify:(track|episode):([A-Za-z0-9]{22})$/.exec(resolvedUri);
  const type = linked?.type ?? resolved?.[1] ?? (parsed?.type === "show" ? "episode" : "track");
  const id = linked?.id ?? resolved?.[2] ?? "";
  // Media Session metadata can lag a track change; only trust its album when its title matches.
  const album = metadata && metadata.title === title ? metadata.album : "";
  return {
    id,
    uri: id ? `spotify:${type}:${id}` : "",
    title,
    artists: artists.slice(0, 20).map(artist => artist.slice(0, 200)),
    album: (album ?? "").slice(0, 500),
    ...(parsed?.albumId ? { albumId: parsed.albumId } : {}),
    ...(largest ? { artworkUrl: largest.url } : {}),
    artwork: images,
    durationMs: durationMs ?? 0,
    liked: readLiked(),
    kind: type === "episode" ? "episode" : "track"
  };
}

export type ReadState = Partial<PlayerSnapshot>;

/** A full read of everything the player bar shows. Fields that cannot be read are omitted. */
export function readSnapshot(bridge: PageBridge, free: boolean | null, resolvedUri = ""): ReadState {
  const state = readPlaybackState(bridge);
  const { progressMs, durationMs } = readProgress(bridge, state === PlaybackState.Playing);
  const snapshot: ReadState = { state, track: readTrack(durationMs, resolvedUri) };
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
  const remote = readRemoteDevice();
  // The web player streams AAC; Spotify documents up to 256 kbps for Premium and 128 kbps for Free.
  snapshot.audioQuality = remote
    ? "Spotify Connect (remote device)"
    : free === true
      ? "AAC 128 kbps (web player)"
      : free === false
        ? "AAC up to 256 kbps (web player)"
        : "AAC (web player)";
  // The main process re-validates this: only "web-player" or "web-player-remote" ids are accepted.
  const device: PlaybackDevice = remote
    ? { id: "web-player-remote", name: remote, type: "Computer", active: true }
    : { id: "web-player", name: "Built-in web player", type: "Computer", active: true };
  snapshot.device = device;
  return snapshot;
}
