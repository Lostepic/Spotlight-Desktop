import { mapApiError, parseRetryAfter, SpotifyApiError } from "./errors";
import type { FetchLike } from "./tokens";
import type {
  ApiArtist,
  ApiCursorPaging,
  ApiDevice,
  ApiPaging,
  ApiPlaybackState,
  ApiPlayHistory,
  ApiQueue,
  ApiRepeatState,
  ApiSavedAlbum,
  ApiSearchResponse,
  ApiSimplePlaylist,
  ApiTrack,
  ApiUser
} from "./types";

export const SPOTIFY_API_ORIGIN = "https://api.spotify.com";
const API_BASE = `${SPOTIFY_API_ORIGIN}/v1`;

/** Search `limit` is capped at 10 since February 2026. */
export const SEARCH_LIMIT_MAX = 10;
/** GET/PUT/DELETE /me/library take at most 40 URIs. */
export const LIBRARY_URIS_MAX = 40;

export type HttpMethod = "GET" | "PUT" | "POST" | "DELETE";
export type QueryValue = string | number | boolean | undefined | null;

export type SpotifyApiClientOptions = {
  /** Returns a valid access token. force = the last one was rejected (401), refresh it now. */
  getAccessToken(force: boolean): Promise<string>;
  fetch: FetchLike;
  /** Injected for tests. */
  sleep?: (ms: number) => Promise<void>;
  /** Wait at most this long for a 429 Retry-After before giving up with RATE_LIMITED. */
  maxRetryWaitMs?: number;
  /** Called whenever Spotify sends a 429, so pollers can back off. */
  onRateLimited?(retryAfterMs: number): void;
};

export type RequestOptions = {
  query?: Record<string, QueryValue>;
  body?: unknown;
  /** Retries for 429 / 5xx / network errors. GETs default to 2, writes to 1 (429 only). */
  retries?: number;
};

const defaultSleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/**
 * Small typed Spotify Web API client. It only uses endpoints available to new Personal-tier apps (see
 * docs/ARCHITECTURE.md, Connect). It never stores tokens itself; the account object supplies them.
 */
export class SpotifyApiClient {
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxRetryWaitMs: number;

  constructor(private readonly options: SpotifyApiClientOptions) {
    this.sleep = options.sleep ?? defaultSleep;
    this.maxRetryWaitMs = options.maxRetryWaitMs ?? 10_000;
  }

  public static buildUrl(path: string, query?: Record<string, QueryValue>): string {
    if (!path.startsWith("/") || path.includes("..") || path.includes("//")) throw new Error(`Invalid API path ${path}`);
    const url = new URL(API_BASE + path);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, String(value));
    }
    return url.toString();
  }

  /** Performs a request. Returns parsed JSON, or null for empty bodies (204 / 202). */
  public async request<T>(method: HttpMethod, path: string, options: RequestOptions = {}): Promise<T | null> {
    const url = SpotifyApiClient.buildUrl(path, options.query);
    let retries = options.retries ?? (method === "GET" ? 2 : 1);
    let forcedRefresh = false;
    for (;;) {
      const token = await this.options.getAccessToken(forcedRefresh);
      let response: Response;
      try {
        response = await this.options.fetch(url, {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/json",
            ...(options.body !== undefined ? { "Content-Type": "application/json" } : {})
          },
          body: options.body !== undefined ? JSON.stringify(options.body) : method === "PUT" || method === "POST" ? "" : undefined
        });
      } catch (error) {
        if (method === "GET" && retries-- > 0) {
          await this.sleep(500);
          continue;
        }
        throw new SpotifyApiError("NETWORK", error instanceof Error ? error.message : "Network error");
      }

      if (response.status === 401 && !forcedRefresh) {
        forcedRefresh = true;
        continue;
      }

      if (response.status === 429) {
        const retryAfterMs = parseRetryAfter(response.headers.get("retry-after")) ?? 1000;
        const body = await response.json().catch((): null => null);
        const error = mapApiError(429, body, retryAfterMs);
        this.options.onRateLimited?.(retryAfterMs);
        if (error.code === "RATE_LIMITED" && retries-- > 0 && retryAfterMs <= this.maxRetryWaitMs) {
          await this.sleep(retryAfterMs);
          continue;
        }
        throw error;
      }

      if (response.status >= 500 && method === "GET" && retries-- > 0) {
        await this.sleep(1000);
        continue;
      }

      if (!response.ok) throw mapApiError(response.status, await response.json().catch((): null => null));
      if (response.status === 204 || response.status === 202) return null;
      const text = await response.text();
      if (!text) return null;
      try {
        return JSON.parse(text) as T;
      } catch {
        // Some player endpoints answer 200 with a non-JSON snapshot id.
        return null;
      }
    }
  }

  // ---- User ----

  public getMe(): Promise<ApiUser | null> {
    return this.request<ApiUser>("GET", "/me");
  }

  // ---- Player ----

  /** GET /me/player. null = no playback session anywhere (204). */
  public getPlaybackState(): Promise<ApiPlaybackState | null> {
    return this.request<ApiPlaybackState>("GET", "/me/player", { query: { additional_types: "track,episode" } });
  }

  public getQueue(): Promise<ApiQueue | null> {
    return this.request<ApiQueue>("GET", "/me/player/queue");
  }

  public async getDevices(): Promise<ApiDevice[]> {
    const result = await this.request<{ devices?: ApiDevice[] | null }>("GET", "/me/player/devices");
    return (result?.devices ?? []).filter((device): device is ApiDevice => !!device);
  }

  /**
   * PUT /me/player/play. With no body it resumes. Body forms:
   * {context_uri, offset?: {uri} | {position}, position_ms?} or {uris: [...], offset?, position_ms?}.
   */
  public async play(
    body?: { context_uri?: string; uris?: string[]; offset?: { uri: string } | { position: number }; position_ms?: number },
    deviceId?: string
  ): Promise<void> {
    await this.request("PUT", "/me/player/play", { query: { device_id: deviceId }, body });
  }

  public async pause(deviceId?: string): Promise<void> {
    await this.request("PUT", "/me/player/pause", { query: { device_id: deviceId } });
  }

  public async next(deviceId?: string): Promise<void> {
    await this.request("POST", "/me/player/next", { query: { device_id: deviceId } });
  }

  public async previous(deviceId?: string): Promise<void> {
    await this.request("POST", "/me/player/previous", { query: { device_id: deviceId } });
  }

  public async seek(positionMs: number, deviceId?: string): Promise<void> {
    await this.request("PUT", "/me/player/seek", { query: { position_ms: Math.max(0, Math.floor(positionMs)), device_id: deviceId } });
  }

  public async setVolume(volumePercent: number, deviceId?: string): Promise<void> {
    const volume = Math.max(0, Math.min(100, Math.round(volumePercent)));
    await this.request("PUT", "/me/player/volume", { query: { volume_percent: volume, device_id: deviceId } });
  }

  public async setShuffle(state: boolean, deviceId?: string): Promise<void> {
    await this.request("PUT", "/me/player/shuffle", { query: { state, device_id: deviceId } });
  }

  public async setRepeat(state: ApiRepeatState, deviceId?: string): Promise<void> {
    await this.request("PUT", "/me/player/repeat", { query: { state, device_id: deviceId } });
  }

  public async transferPlayback(deviceId: string, play?: boolean): Promise<void> {
    await this.request("PUT", "/me/player", { body: { device_ids: [deviceId], ...(play !== undefined ? { play } : {}) } });
  }

  public async addToQueue(uri: string, deviceId?: string): Promise<void> {
    await this.request("POST", "/me/player/queue", { query: { uri, device_id: deviceId } });
  }

  public getRecentlyPlayed(limit = 30): Promise<ApiCursorPaging<ApiPlayHistory> | null> {
    return this.request("GET", "/me/player/recently-played", { query: { limit: clamp(limit, 1, 50) } });
  }

  // ---- Library (February 2026 /me/library endpoints) ----

  /** GET /me/library/contains. Returns one boolean per URI (max 40). */
  public async libraryContains(uris: string[]): Promise<boolean[]> {
    if (!uris.length) return [];
    const result = await this.request<unknown>("GET", "/me/library/contains", { query: { uris: uris.slice(0, LIBRARY_URIS_MAX).join(",") } });
    return Array.isArray(result) ? result.map(value => value === true) : [];
  }

  public async saveToLibrary(uris: string[]): Promise<void> {
    if (uris.length) await this.request("PUT", "/me/library", { query: { uris: uris.slice(0, LIBRARY_URIS_MAX).join(",") } });
  }

  public async removeFromLibrary(uris: string[]): Promise<void> {
    if (uris.length) await this.request("DELETE", "/me/library", { query: { uris: uris.slice(0, LIBRARY_URIS_MAX).join(",") } });
  }

  public getMyPlaylists(limit = 50, offset = 0): Promise<ApiPaging<ApiSimplePlaylist> | null> {
    return this.request("GET", "/me/playlists", { query: { limit: clamp(limit, 1, 50), offset: Math.max(0, offset) } });
  }

  public getSavedAlbums(limit = 50, offset = 0): Promise<ApiPaging<ApiSavedAlbum> | null> {
    return this.request("GET", "/me/albums", { query: { limit: clamp(limit, 1, 50), offset: Math.max(0, offset) } });
  }

  public getTopTracks(timeRange: "short_term" | "medium_term" | "long_term" = "medium_term", limit = 20): Promise<ApiPaging<ApiTrack> | null> {
    return this.request("GET", "/me/top/tracks", { query: { time_range: timeRange, limit: clamp(limit, 1, 50) } });
  }

  public getTopArtists(timeRange: "short_term" | "medium_term" | "long_term" = "medium_term", limit = 20): Promise<ApiPaging<ApiArtist> | null> {
    return this.request("GET", "/me/top/artists", { query: { time_range: timeRange, limit: clamp(limit, 1, 50) } });
  }

  // ---- Search ----

  public search(query: string, types: string[] = ["track", "artist", "album", "playlist"], limit = SEARCH_LIMIT_MAX): Promise<ApiSearchResponse | null> {
    return this.request("GET", "/search", { query: { q: query.slice(0, 200), type: types.join(","), limit: clamp(limit, 1, SEARCH_LIMIT_MAX) } });
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.floor(value)));
}
