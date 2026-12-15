import type { HistoryRange, SpotifyRecentItem, SpotifyTopItem, SpotifyTopSummary } from "../../shared/history";
import type { ApiArtist, ApiCursorPaging, ApiImage, ApiPaging, ApiPlayHistory, ApiTrack } from "../spotify-api/types";
import { describeError } from "../spotify-api/errors";

// "From Spotify": Spotify's own top items and recently played, shown beside (never merged into) the
// local history. GET /me/top/{tracks,artists} and GET /me/player/recently-played are available to
// new Personal-tier (development mode) apps; scopes user-top-read and user-read-recently-played are
// already requested by the Connect sign-in (see docs/ARCHITECTURE.md, "Connect").

type TimeRange = "short_term" | "medium_term" | "long_term";

export type SpotifyTopSource = {
  isSignedIn(): boolean;
  api: {
    getTopTracks(timeRange: TimeRange, limit: number): Promise<ApiPaging<ApiTrack> | null>;
    getTopArtists(timeRange: TimeRange, limit: number): Promise<ApiPaging<ApiArtist> | null>;
    getRecentlyPlayed(limit: number): Promise<ApiCursorPaging<ApiPlayHistory> | null>;
  };
};

const TOP_LIMIT = 10;
const RECENT_LIMIT = 20;

/** Spotify's windows: short_term ≈ 4 weeks, medium_term ≈ 6 months, long_term ≈ 1 year. */
export function spotifyTimeRange(range: HistoryRange): { timeRange: TimeRange; label: string } {
  if (range === "week" || range === "month") return { timeRange: "short_term", label: "Last 4 weeks" };
  if (range === "halfYear") return { timeRange: "medium_term", label: "Last 6 months" };
  return { timeRange: "long_term", label: "Last year" };
}

function image(images: ApiImage[] | null | undefined): string | undefined {
  const usable = (images ?? []).filter(item => typeof item?.url === "string" && item.url.startsWith("https://"));
  if (!usable.length) return undefined;
  usable.sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
  return (usable.find(item => (item.width ?? 0) >= 160) ?? usable.at(-1))?.url;
}

function mapTrack(track: ApiTrack | null | undefined): SpotifyTopItem | null {
  if (!track?.uri || !track.name || !/^spotify:track:[A-Za-z0-9]{22}$/.test(track.uri)) return null;
  return {
    uri: track.uri,
    title: track.name,
    subtitle: (track.artists ?? [])
      .map(artist => artist?.name ?? "")
      .filter(Boolean)
      .join(", "),
    artworkUrl: image(track.album?.images)
  };
}

function mapArtist(artist: ApiArtist | null | undefined): SpotifyTopItem | null {
  if (!artist?.uri || !artist.name || !/^spotify:artist:[A-Za-z0-9]{22}$/.test(artist.uri)) return null;
  const genres = (artist.genres ?? []).filter(genre => typeof genre === "string").slice(0, 2);
  return { uri: artist.uri, title: artist.name, subtitle: genres.length ? genres.join(", ") : undefined, artworkUrl: image(artist.images) };
}

function mapRecent(item: ApiPlayHistory | null | undefined): SpotifyRecentItem | null {
  const track = mapTrack(item?.track);
  const playedAt = item?.played_at ? Date.parse(item.played_at) : NaN;
  if (!track || !Number.isFinite(playedAt)) return null;
  return { ...track, playedAt };
}

export async function fetchSpotifyTop(source: SpotifyTopSource | null, range: HistoryRange): Promise<SpotifyTopSummary> {
  const { timeRange, label } = spotifyTimeRange(range);
  const empty: SpotifyTopSummary = { state: "signedOut", rangeLabel: label, topTracks: [], topArtists: [], recent: [] };
  if (!source?.isSignedIn()) return { ...empty, message: "Sign in to Spotify in Settings → Spotify Connect to see Spotify's own top lists." };
  try {
    const [tracks, artists, recent] = await Promise.all([
      source.api.getTopTracks(timeRange, TOP_LIMIT),
      source.api.getTopArtists(timeRange, TOP_LIMIT),
      source.api.getRecentlyPlayed(RECENT_LIMIT)
    ]);
    const keep = <T>(value: T | null): value is T => value !== null;
    return {
      state: "available",
      rangeLabel: label,
      topTracks: (tracks?.items ?? []).map(mapTrack).filter(keep),
      topArtists: (artists?.items ?? []).map(mapArtist).filter(keep),
      recent: (recent?.items ?? []).map(mapRecent).filter(keep)
    };
  } catch (error) {
    return { ...empty, state: "error", message: describeError(error) };
  }
}
