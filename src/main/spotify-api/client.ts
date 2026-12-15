import { mapApiError, networkError, parseRetryAfter, SpotifyApiError, timeoutSignal } from "./errors";
import type { FetchLike } from "./tokens";
import type {
  ApiArtist,
  ApiCursorPaging,
  ApiDevice,
  ApiPaging,
  ApiPlaybackState,
  ApiPlaylistItem,
  ApiPlayHistory,
  ApiQueue,
  ApiRepeatState,
  ApiSavedAlbum,
  ApiSavedTrack,
  ApiSimpleAlbum,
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

/** Every Web API request is aborted after this long; a hung connection must not wedge polling or a command. */
export const REQUEST_TIMEOUT_MS = 12_000;
/** Pages fetched at most when a paged list is collected (50 items per page). */
export const MAX_PAGES = 10;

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
  /** Abort a request after this long (default REQUEST_TIMEOUT_MS). The error is a NETWORK SpotifyApiError. */
  timeoutMs?: number;
  /** Injected for tests. */
  now?: () => number;
};

export type RequestOptions = {
  query?: Record<string, QueryValue>;
  body?: unknown;
  /** Retries for 429 / 5xx / network errors. GETs default to 2, writes to 1 (429 only). */
  retries?: number;
  /**
   * Not needed to act on a user command (device list, browse, queue, polls): while Spotify has rate limited this app
   * it fails at once with RATE_LIMITED instead of sending a request that would extend the limit.
   */
  background?: boolean;
  /** Repeating the request has the same effect as sending it once (pause, resume, seek, volume ...): retried once on 502/503/504 or a network error. */
  idempotent?: boolean;
  /** While rate limited, a newer request with the same method and path replaces this one (volume sliders, seeking). */
  coalesce?: boolean;
};

/**
 * Collects a paged list: calls fetchPage(offset) until a page is short or has no `next`, at most maxPages pages.
 * A failing first page throws; a failure on a later page keeps what was already loaded.
 */
export async function collectPages<T>(
  fetchPage: (offset: number) => Promise<ApiPaging<T> | null>,
  pageSize = 50,
  maxPages = MAX_PAGES
): Promise<{ items: T[]; total: number | null; truncated: boolean }> {
  const items: T[] = [];
  let total: number | null = null;
  for (let page = 0; page < maxPages; page++) {
    let result: ApiPaging<T> | null;
    try {
      result = await fetchPage(page * pageSize);
    } catch (error) {
      if (page === 0) throw error;
      return { items, total, truncated: true };
    }
    const batch = (result?.items ?? []).filter((item): item is T => !!item);
    items.push(...batch);
    if (typeof result?.total === "number") total = result.total;
    if (!result?.next || (result.items?.length ?? 0) < pageSize) return { items, total, truncated: false };
  }
  return { items, total, truncated: true };
}

const defaultSleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/**
 * Small typed Spotify Web API client. It only uses endpoints available to new Personal-tier apps (see
 * docs/ARCHITECTURE.md, Connect). It never stores tokens itself; the account object supplies them.
 */
export class SpotifyApiClient {
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxRetryWaitMs: number;
  private readonly timeoutMs: number;
  private readonly now: () => number;
  /** One shared backoff: Spotify rate limits the app, not the endpoint. */
  private rateLimitedUntil = 0;
  private readonly waiting = new Map<string, symbol>();

  constructor(private readonly options: SpotifyApiClientOptions) {
    this.sleep = options.sleep ?? defaultSleep;
    this.maxRetryWaitMs = options.maxRetryWaitMs ?? 10_000;
    this.timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
    this.now = options.now ?? Date.now;
  }

  /** How long Spotify asked this app to wait (0 = not rate limited). */
  public rateLimitRemainingMs(): number {
    return Math.max(0, this.rateLimitedUntil - this.now());
  }

  /**
   * While rate limited: background requests fail at once, user commands wait for the window to end (once, shared)
   * unless it is too long. Returns true when a newer coalesced request replaced this one.
   */
  private async passRateLimit(method: HttpMethod, path: string, options: RequestOptions): Promise<boolean> {
    const remaining = this.rateLimitRemainingMs();
    if (remaining <= 0) return false;
    if (options.background || remaining > this.maxRetryWaitMs) {
      throw new SpotifyApiError("RATE_LIMITED", "Spotify asked us to slow down. Try again in a moment.", 429, undefined, remaining);
    }
    const key = `${method} ${path}`;
    const token = Symbol(key);
    if (options.coalesce) this.waiting.set(key, token);
    await this.sleep(remaining);
    if (!options.coalesce) return false;
    const superseded = this.waiting.get(key) !== token;
    if (!superseded) this.waiting.delete(key);
    return superseded;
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
    if (await this.passRateLimit(method, path, options)) return null;
    let rateRetries = options.retries ?? (method === "GET" ? 2 : 1);
    let transientRetries = options.retries ?? (method === "GET" ? 2 : options.idempotent ? 1 : 0);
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
          body: options.body !== undefined ? JSON.stringify(options.body) : method === "PUT" || method === "POST" ? "" : undefined,
          signal: timeoutSignal(this.timeoutMs)
        });
      } catch (error) {
        if (transientRetries-- > 0) {
          await this.sleep(500);
          continue;
        }
        throw networkError(error);
      }

      if (response.status === 401 && !forcedRefresh) {
        forcedRefresh = true;
        continue;
      }

      if (response.status === 429) {
        const retryAfterMs = parseRetryAfter(response.headers.get("retry-after")) ?? 1000;
        const body = await response.json().catch((): null => null);
        const error = mapApiError(429, body, retryAfterMs);
        this.rateLimitedUntil = Math.max(this.rateLimitedUntil, this.now() + retryAfterMs);
        this.options.onRateLimited?.(retryAfterMs);
        if (error.code === "RATE_LIMITED" && rateRetries-- > 0 && retryAfterMs <= this.maxRetryWaitMs) {
          await this.sleep(retryAfterMs);
          continue;
        }
        throw error;
      }

      const retryableStatus = method === "GET" ? response.status >= 500 : response.status === 502 || response.status === 503 || response.status === 504;
      if (retryableStatus && transientRetries-- > 0) {
        await this.sleep(method === "GET" ? 1000 : 500);
        continue;
      }

      if (!response.ok) throw mapApiError(response.status, await response.json().catch((): null => null));
      if (response.status === 204 || response.status === 202) return null;
      let text: string;
      try {
        text = await response.text();
      } catch (error) {
        throw networkError(error);
      }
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
    return this.request<ApiPlaybackState>("GET", "/me/player", { query: { additional_types: "track,episode" }, background: true });
  }

  public getQueue(): Promise<ApiQueue | null> {
    return this.request<ApiQueue>("GET", "/me/player/queue", { background: true });
  }

  public async getDevices(): Promise<ApiDevice[]> {
    const result = await this.request<{ devices?: ApiDevice[] | null }>("GET", "/me/player/devices", { background: true });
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
    // Resuming (no body) is idempotent; starting something new is sent once.
    await this.request("PUT", "/me/player/play", { query: { device_id: deviceId }, body, idempotent: body === undefined });
  }

  public async pause(deviceId?: string): Promise<void> {
    await this.request("PUT", "/me/player/pause", { query: { device_id: deviceId }, idempotent: true });
  }

  public async next(deviceId?: string): Promise<void> {
    await this.request("POST", "/me/player/next", { query: { device_id: deviceId } });
  }

  public async previous(deviceId?: string): Promise<void> {
    await this.request("POST", "/me/player/previous", { query: { device_id: deviceId } });
  }

  public async seek(positionMs: number, deviceId?: string): Promise<void> {
    await this.request("PUT", "/me/player/seek", {
      query: { position_ms: Math.max(0, Math.floor(positionMs)), device_id: deviceId },
      idempotent: true,
      coalesce: true
    });
  }

  public async setVolume(volumePercent: number, deviceId?: string): Promise<void> {
    const volume = Math.max(0, Math.min(100, Math.round(volumePercent)));
    await this.request("PUT", "/me/player/volume", { query: { volume_percent: volume, device_id: deviceId }, idempotent: true, coalesce: true });
  }

  public async setShuffle(state: boolean, deviceId?: string): Promise<void> {
    await this.request("PUT", "/me/player/shuffle", { query: { state, device_id: deviceId }, idempotent: true });
  }

  public async setRepeat(state: ApiRepeatState, deviceId?: string): Promise<void> {
    await this.request("PUT", "/me/player/repeat", { query: { state, device_id: deviceId }, idempotent: true });
  }

  public async transferPlayback(deviceId: string, play?: boolean): Promise<void> {
    await this.request("PUT", "/me/player", { body: { device_ids: [deviceId], ...(play !== undefined ? { play } : {}) }, idempotent: true });
  }

  public async addToQueue(uri: string, deviceId?: string): Promise<void> {
    await this.request("POST", "/me/player/queue", { query: { uri, device_id: deviceId } });
  }

  public getRecentlyPlayed(limit = 30): Promise<ApiCursorPaging<ApiPlayHistory> | null> {
    return this.request("GET", "/me/player/recently-played", { query: { limit: clamp(limit, 1, 50) }, background: true });
  }

  // ---- Library (February 2026 /me/library endpoints) ----

  /** GET /me/library/contains. Returns one boolean per URI (max 40). */
  public async libraryContains(uris: string[]): Promise<boolean[]> {
    if (!uris.length) return [];
    const result = await this.request<unknown>("GET", "/me/library/contains", { query: { uris: uris.slice(0, LIBRARY_URIS_MAX).join(",") }, background: true });
    return Array.isArray(result) ? result.map(value => value === true) : [];
  }

  public async saveToLibrary(uris: string[]): Promise<void> {
    if (uris.length) await this.request("PUT", "/me/library", { query: { uris: uris.slice(0, LIBRARY_URIS_MAX).join(",") } });
  }

  public async removeFromLibrary(uris: string[]): Promise<void> {
    if (uris.length) await this.request("DELETE", "/me/library", { query: { uris: uris.slice(0, LIBRARY_URIS_MAX).join(",") } });
  }

  public getMyPlaylists(limit = 50, offset = 0): Promise<ApiPaging<ApiSimplePlaylist> | null> {
    return this.request("GET", "/me/playlists", { query: { limit: clamp(limit, 1, 50), offset: Math.max(0, offset) }, background: true });
  }

  public getSavedAlbums(limit = 50, offset = 0): Promise<ApiPaging<ApiSavedAlbum> | null> {
    return this.request("GET", "/me/albums", { query: { limit: clamp(limit, 1, 50), offset: Math.max(0, offset) }, background: true });
  }

  public getTopTracks(timeRange: "short_term" | "medium_term" | "long_term" = "medium_term", limit = 20): Promise<ApiPaging<ApiTrack> | null> {
    return this.request("GET", "/me/top/tracks", { query: { time_range: timeRange, limit: clamp(limit, 1, 50) }, background: true });
  }

  public getTopArtists(timeRange: "short_term" | "medium_term" | "long_term" = "medium_term", limit = 20): Promise<ApiPaging<ApiArtist> | null> {
    return this.request("GET", "/me/top/artists", { query: { time_range: timeRange, limit: clamp(limit, 1, 50) }, background: true });
  }

  // ---- Contexts (album / playlist / artist pages) ----

  /** GET /albums/{id}/tracks. */
  public async getAlbumTracks(id: string, limit = 50, offset = 0): Promise<ApiPaging<ApiTrack> | null> {
    return this.request("GET", `/albums/${checkedId(id)}/tracks`, { query: { limit: clamp(limit, 1, 50), offset: Math.max(0, offset) }, background: true });
  }

  /**
   * GET /playlists/{id}/items. Since February 2026 this only works for playlists the user owns or collaborates on;
   * Spotify answers 403 for every other playlist.
   */
  public async getPlaylistItems(id: string, limit = 50, offset = 0): Promise<ApiPaging<ApiPlaylistItem> | null> {
    return this.request("GET", `/playlists/${checkedId(id)}/items`, {
      query: { limit: clamp(limit, 1, 50), offset: Math.max(0, offset), additional_types: "track,episode" },
      background: true
    });
  }

  /** GET /artists/{id}/albums (albums and singles). The artist top-tracks endpoint is not available to new apps. */
  public async getArtistAlbums(id: string, limit = 50, offset = 0): Promise<ApiPaging<ApiSimpleAlbum> | null> {
    return this.request("GET", `/artists/${checkedId(id)}/albums`, {
      query: { include_groups: "album,single", limit: clamp(limit, 1, 50), offset: Math.max(0, offset) },
      background: true
    });
  }

  /** GET /me/tracks: Liked Songs. */
  public getSavedTracks(limit = 50, offset = 0): Promise<ApiPaging<ApiSavedTrack> | null> {
    return this.request("GET", "/me/tracks", { query: { limit: clamp(limit, 1, 50), offset: Math.max(0, offset) }, background: true });
  }

  // ---- Search ----

  public search(
    query: string,
    types: string[] = ["track", "artist", "album", "playlist", "show", "episode"],
    limit = SEARCH_LIMIT_MAX
  ): Promise<ApiSearchResponse | null> {
    return this.request("GET", "/search", {
      query: { q: query.slice(0, 200), type: types.join(","), limit: clamp(limit, 1, SEARCH_LIMIT_MAX) },
      background: true
    });
  }
}

function checkedId(id: string): string {
  if (!/^[A-Za-z0-9]{22}$/.test(id)) throw new SpotifyApiError("NOT_FOUND", "Not a Spotify id", 404);
  return id;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.floor(value)));
}
