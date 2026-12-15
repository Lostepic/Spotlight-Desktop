import { isSpotifyUri, PlaybackState, RepeatMode } from "../../shared/playback";
import type { Artwork, BrowseResult, MediaItem, MediaSection, PlaybackDevice, PlayerSnapshot, Queue, QueueItem, Track } from "../../shared/playback";
import type {
  ApiArtist,
  ApiDevice,
  ApiEpisode,
  ApiImage,
  ApiPlayable,
  ApiPlaybackState,
  ApiPlayHistory,
  ApiPlaylistItem,
  ApiQueue,
  ApiRepeatState,
  ApiSavedTrack,
  ApiSearchResponse,
  ApiShow,
  ApiSimpleAlbum,
  ApiSimplePlaylist,
  ApiTrack
} from "./types";

// Pure Spotify Web API -> shared playback model mapping. No Electron, no I/O, unit-tested in tests/spotify-api.cjs.

export const CONNECT_AUDIO_QUALITY = "Set by the Spotify app (up to lossless)";
/** The built-in engine streams what Spotify gives its Web Playback SDK (the web player's quality). */
export const ENGINE_AUDIO_QUALITY = "Up to 256 kbps AAC";

const str = (value: unknown): string => (typeof value === "string" ? value : "");
const num = (value: unknown, fallback = 0): number => (typeof value === "number" && Number.isFinite(value) ? value : fallback);

export function mapImages(images: ApiImage[] | null | undefined): Artwork[] {
  return (images ?? [])
    .filter(image => !!image && /^https:\/\//.test(str(image.url)))
    .map(image => ({ url: image.url, width: num(image.width, 640), height: num(image.height, 640) }));
}

/** The largest https image, for Track.artworkUrl. */
export function largestImage(images: ApiImage[] | null | undefined): string | undefined {
  const mapped = mapImages(images).sort((a, b) => b.width - a.width);
  return mapped[0]?.url;
}

/** A small-ish image (>= minWidth if possible) for lists. */
export function listImage(images: ApiImage[] | null | undefined, minWidth = 160): string | undefined {
  const mapped = mapImages(images).sort((a, b) => a.width - b.width);
  return (mapped.find(image => image.width >= minWidth) ?? mapped.at(-1))?.url;
}

const artistNames = (artists: { name?: string | null }[] | null | undefined): string[] =>
  (artists ?? []).map(artist => str(artist?.name)).filter(name => !!name);

export function mapTrack(item: ApiPlayable | null | undefined): Track | null {
  if (!item || typeof item !== "object") return null;
  if (item.type === "episode") {
    const episode = item as ApiEpisode;
    const images = episode.images?.length ? episode.images : episode.show?.images;
    return {
      id: str(episode.id),
      uri: str(episode.uri),
      title: str(episode.name),
      artists: [str(episode.show?.publisher) || str(episode.show?.name)].filter(Boolean),
      album: str(episode.show?.name),
      artworkUrl: largestImage(images),
      artwork: mapImages(images),
      durationMs: num(episode.duration_ms),
      explicit: !!episode.explicit,
      liked: null,
      kind: "episode"
    };
  }
  const track = item as ApiTrack;
  return {
    id: str(track.id),
    uri: str(track.uri),
    title: str(track.name),
    artists: artistNames(track.artists),
    album: str(track.album?.name),
    ...(track.album?.id ? { albumId: track.album.id } : {}),
    artworkUrl: largestImage(track.album?.images),
    artwork: mapImages(track.album?.images),
    durationMs: num(track.duration_ms),
    explicit: !!track.explicit,
    liked: null,
    kind: "track"
  };
}

export function mapDevice(device: ApiDevice | null | undefined): PlaybackDevice | null {
  if (!device || !device.id) return null;
  return {
    id: device.id,
    name: str(device.name) || "Spotify device",
    type: str(device.type) || "Unknown",
    active: !!device.is_active,
    volume: device.supports_volume === false ? null : typeof device.volume_percent === "number" ? device.volume_percent : null,
    restricted: !!device.is_restricted
  };
}

export function mapRepeat(state: ApiRepeatState | null | undefined): RepeatMode {
  return state === "track" ? RepeatMode.Track : state === "context" ? RepeatMode.Context : RepeatMode.Off;
}

export function toApiRepeat(mode: RepeatMode): ApiRepeatState {
  return mode === RepeatMode.Track ? "track" : mode === RepeatMode.Context ? "context" : "off";
}

/** Snapshot fields that come from GET /me/player. Queue, liked and audioQuality are filled in separately. */
export type ConnectPlaybackFields = Pick<
  PlayerSnapshot,
  "track" | "state" | "progressMs" | "progressUpdatedAt" | "shuffle" | "repeat" | "context" | "device"
> & {
  volume?: number;
};

/**
 * Maps GET /me/player. `sampledAt` is when the response arrived; `latencyMs` the request round trip, half of
 * which is added to the progress of a playing track so the interpolated position does not lag.
 */
export function mapPlaybackState(api: ApiPlaybackState | null, sampledAt: number, latencyMs = 0): ConnectPlaybackFields {
  if (!api) {
    return {
      track: null,
      state: PlaybackState.Unknown,
      progressMs: 0,
      progressUpdatedAt: sampledAt,
      shuffle: false,
      repeat: RepeatMode.Off,
      context: null,
      device: null
    };
  }
  const track = mapTrack(api.item);
  const playing = !!api.is_playing;
  const raw = num(api.progress_ms);
  const progress = playing ? raw + Math.max(0, Math.min(2000, latencyMs / 2)) : raw;
  const device = mapDevice(api.device);
  const contextUri = str(api.context?.uri);
  const fields: ConnectPlaybackFields = {
    track,
    state: !track ? PlaybackState.Unknown : playing ? PlaybackState.Playing : PlaybackState.Paused,
    progressMs: Math.max(0, Math.min(track?.durationMs || Number.MAX_SAFE_INTEGER, Math.floor(progress))),
    progressUpdatedAt: sampledAt,
    shuffle: !!api.shuffle_state,
    repeat: mapRepeat(api.repeat_state),
    context: contextUri ? { uri: contextUri } : null,
    device
  };
  if (typeof device?.volume === "number") fields.volume = device.volume;
  return fields;
}

/** Local progress estimate between polls. */
export function estimateProgress(sample: { progressMs: number; progressUpdatedAt: number; state: PlaybackState; durationMs?: number }, now: number): number {
  if (sample.state !== PlaybackState.Playing) return sample.progressMs;
  const estimate = sample.progressMs + Math.max(0, now - sample.progressUpdatedAt);
  return sample.durationMs ? Math.min(sample.durationMs, estimate) : estimate;
}

/** Whether a fresh progress sample is far enough from the local estimate to be worth publishing. */
export function progressDrifted(estimateMs: number, sampleMs: number, toleranceMs = 1500): boolean {
  return Math.abs(estimateMs - sampleMs) > toleranceMs;
}

export function mapQueueItem(item: ApiPlayable | null | undefined): QueueItem | null {
  const track = mapTrack(item);
  if (!track || !track.uri) return null;
  return {
    id: track.id,
    uri: track.uri,
    title: track.title,
    artists: track.artists,
    album: track.album || undefined,
    artworkUrl: listImage(track.artwork),
    durationMs: track.durationMs
  };
}

/** GET /me/player/queue -> Queue with the current item at index 0. */
export function mapQueue(api: ApiQueue | null): Queue | null {
  if (!api) return null;
  const current = mapQueueItem(api.currently_playing);
  const upcoming = (api.queue ?? []).map(mapQueueItem).filter((item): item is QueueItem => !!item);
  if (!current && !upcoming.length) return null;
  return { items: current ? [current, ...upcoming] : upcoming, currentIndex: current ? 0 : -1 };
}

export function queuesEqual(a: Queue | null | undefined, b: Queue | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  return a.currentIndex === b.currentIndex && a.items.length === b.items.length && a.items.every((item, index) => item.uri === b.items[index].uri);
}

// ---- Browse / search ----

function media(item: Omit<MediaItem, "artworkUrl"> & { artworkUrl?: string }): MediaItem | null {
  if (!isSpotifyUri(item.uri) || !item.title) return null;
  const result: MediaItem = { uri: item.uri, kind: item.kind, title: item.title };
  if (item.subtitle) result.subtitle = item.subtitle;
  if (item.artworkUrl) result.artworkUrl = item.artworkUrl;
  if (item.durationMs) result.durationMs = item.durationMs;
  return result;
}

export function trackItem(track: ApiTrack | null | undefined): MediaItem | null {
  if (!track || track.is_local) return null;
  return media({
    uri: str(track.uri),
    kind: "track",
    title: str(track.name),
    subtitle: artistNames(track.artists).join(", "),
    artworkUrl: listImage(track.album?.images),
    durationMs: num(track.duration_ms)
  });
}

export function episodeItem(episode: ApiEpisode | null | undefined): MediaItem | null {
  if (!episode) return null;
  return media({
    uri: str(episode.uri),
    kind: "episode",
    title: str(episode.name),
    subtitle: str(episode.show?.name),
    artworkUrl: listImage(episode.images?.length ? episode.images : episode.show?.images),
    durationMs: num(episode.duration_ms)
  });
}

export function albumItem(album: ApiSimpleAlbum | null | undefined): MediaItem | null {
  if (!album) return null;
  const year = str(album.release_date).slice(0, 4);
  const subtitle = [artistNames(album.artists).join(", "), year].filter(Boolean).join(" • ");
  return media({ uri: str(album.uri), kind: "album", title: str(album.name), subtitle, artworkUrl: listImage(album.images) });
}

export function artistItem(artist: ApiArtist | null | undefined): MediaItem | null {
  if (!artist) return null;
  return media({ uri: str(artist.uri), kind: "artist", title: str(artist.name), subtitle: "Artist", artworkUrl: listImage(artist.images) });
}

export function playlistItem(playlist: ApiSimplePlaylist | null | undefined): MediaItem | null {
  if (!playlist) return null;
  const total = playlist.items?.total ?? playlist.tracks?.total;
  const owner = str(playlist.owner?.display_name);
  const subtitle = [owner ? `By ${owner}` : "Playlist", typeof total === "number" ? `${total} songs` : ""].filter(Boolean).join(" • ");
  return media({ uri: str(playlist.uri), kind: "playlist", title: str(playlist.name), subtitle, artworkUrl: listImage(playlist.images) });
}

export function showItem(show: ApiShow | null | undefined): MediaItem | null {
  if (!show) return null;
  return media({ uri: str(show.uri), kind: "show", title: str(show.name), subtitle: str(show.publisher) || "Podcast", artworkUrl: listImage(show.images) });
}

/** Removes nulls and duplicate URIs, keeping the first occurrence, and caps the length. */
export function uniqueItems(items: (MediaItem | null | undefined)[], max = 50): MediaItem[] {
  const seen = new Set<string>();
  const result: MediaItem[] = [];
  for (const item of items) {
    if (!item || seen.has(item.uri)) continue;
    seen.add(item.uri);
    result.push(item);
    if (result.length >= max) break;
  }
  return result;
}

export function section(title: string, items: (MediaItem | null | undefined)[], max = 50): MediaSection | null {
  const unique = uniqueItems(items, max);
  return unique.length ? { title, items: unique } : null;
}

export function browseResult(title: string, sections: (MediaSection | null)[]): BrowseResult {
  return { title, sections: sections.filter((value): value is MediaSection => !!value) };
}

export function mapSearch(query: string, api: ApiSearchResponse | null): BrowseResult {
  return browseResult(`Results for "${query}"`, [
    section("Songs", (api?.tracks?.items ?? []).map(trackItem)),
    section("Artists", (api?.artists?.items ?? []).map(artistItem)),
    section("Albums", (api?.albums?.items ?? []).map(albumItem)),
    section("Playlists", (api?.playlists?.items ?? []).map(playlistItem)),
    section("Podcasts", (api?.shows?.items ?? []).map(showItem)),
    section("Episodes", (api?.episodes?.items ?? []).map(episodeItem))
  ]);
}

export function recentlyPlayedItems(history: (ApiPlayHistory | null)[] | null | undefined): MediaItem[] {
  return uniqueItems(
    (history ?? []).map(entry => trackItem(entry?.track)),
    30
  );
}

/** The Liked Songs collection, playable as a context. */
export function likedSongsItem(userId: string | null | undefined): MediaItem | null {
  if (!userId) return null;
  return media({ uri: `spotify:user:${userId}:collection`, kind: "playlist", title: "Liked Songs", subtitle: "Your library" });
}

/** "spotify:track:abc" -> "track" */
export function uriKind(uri: string): string {
  return uri.split(":")[1] ?? "";
}

/** Whether a URI can be played as a context (album, playlist, artist, show, Liked Songs). */
export function isContextUri(uri: string): boolean {
  return /^spotify:(album|playlist|artist|show):/.test(uri) || /^spotify:user:[^:]+:collection$/.test(uri);
}

// ---- Context pages ----

/** A track from an album's track list (no album object of its own) as a list row. */
export function albumTrackItem(track: ApiTrack | null | undefined, artworkUrl?: string): MediaItem | null {
  if (!track || track.is_local) return null;
  const item = media({
    uri: str(track.uri),
    kind: "track",
    title: str(track.name),
    subtitle: artistNames(track.artists).join(", "),
    artworkUrl,
    durationMs: num(track.duration_ms)
  });
  const number = (track as { track_number?: unknown }).track_number;
  if (item && typeof number === "number" && number > 0) item.trackNumber = number;
  return item;
}

/** A playlist entry (track, episode, or a local/removed entry that is skipped) as a list row. */
export function playlistEntryItem(entry: ApiPlaylistItem | null | undefined): MediaItem | null {
  if (!entry || entry.is_local) return null;
  const playable = entry.item ?? entry.track;
  if (!playable) return null;
  return playable.type === "episode" ? episodeItem(playable as ApiEpisode) : trackItem(playable as ApiTrack);
}

export function savedTrackItem(entry: ApiSavedTrack | null | undefined): MediaItem | null {
  return trackItem(entry?.track);
}
