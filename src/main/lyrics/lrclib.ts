import { cleanTitleForSearch, MAX_LYRICS_TEXT, normalizeForMatch, type LyricsTrack } from "../../shared/lyrics";

// LRCLIB client (https://lrclib.net/docs). Free and open, no key. Requests carry a descriptive
// User-Agent as the docs ask. Lookup order:
//   1. GET /api/get?track_name&artist_name&album_name&duration   (exact signature, needs a duration)
//   2. GET /api/search?track_name&artist_name                     (when 1 is a 404 or has no synced lyrics)
//   3. GET /api/search?q=<clean title> <artist>                   (when 2 finds nothing usable)
// Search results are only accepted when title, artist and (if known) duration match.

export const LRCLIB_BASE_URL = "https://lrclib.net";
const REQUEST_TIMEOUT_MS = 10_000;
/** LRCLIB matches /api/get within about 2 s; search results may be a little looser. */
const SEARCH_DURATION_TOLERANCE_S = 4;
const MAX_SEARCH_RESULTS = 20;
/** A response bigger than this is refused (by Content-Length, or while streaming when there is none). */
export const MAX_RESPONSE_BYTES = MAX_LYRICS_TEXT * 8;

export type LrclibRecord = {
  id?: number;
  trackName?: string;
  artistName?: string;
  albumName?: string;
  /** Seconds. */
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
};

/** What the lookup found. "notFound" is cached as a negative result; errors are thrown. */
export type LrclibResult =
  | { kind: "synced"; synced: string; plain: string; id?: number }
  | { kind: "plain"; plain: string; id?: number }
  | { kind: "instrumental"; id?: number }
  | { kind: "notFound" };

export type FetchLike = (
  input: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal }
) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
  /** Optional: a real fetch Response has these. They let the client cap the size while reading. */
  headers?: { get(name: string): string | null };
  body?: { getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array }>; cancel(reason?: unknown): Promise<void> } } | null;
}>;

/** Reads a response body, refusing more than maxBytes: by Content-Length first, then by counting streamed bytes. */
export async function readCappedText(response: Awaited<ReturnType<FetchLike>>, maxBytes = MAX_RESPONSE_BYTES): Promise<string> {
  const declared = Number(response.headers?.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) throw new LrclibError("LRCLIB response too large");
  const reader = response.body?.getReader();
  if (!reader) {
    const body = await response.text();
    if (body.length > maxBytes) throw new LrclibError("LRCLIB response too large");
    return body;
  }
  const decoder = new TextDecoder();
  let received = 0;
  let body = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value?.byteLength ?? 0;
    if (received > maxBytes) {
      await reader.cancel().catch((): void => undefined);
      throw new LrclibError("LRCLIB response too large");
    }
    if (value) body += decoder.decode(value, { stream: true });
  }
  return body + decoder.decode();
}

export class LrclibError extends Error {
  constructor(
    message: string,
    readonly status?: number
  ) {
    super(message);
    this.name = "LrclibError";
  }
}

function text(value: unknown): string {
  return typeof value === "string" ? (value.length > MAX_LYRICS_TEXT ? value.slice(0, MAX_LYRICS_TEXT) : value) : "";
}

/** Validates an untrusted LRCLIB record; returns null when it is not an object. */
export function sanitizeRecord(value: unknown): LrclibRecord | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  return {
    id: typeof record.id === "number" && Number.isFinite(record.id) ? record.id : undefined,
    trackName: text(record.trackName) || text(record.name),
    artistName: text(record.artistName),
    albumName: text(record.albumName),
    duration: typeof record.duration === "number" && Number.isFinite(record.duration) ? record.duration : undefined,
    instrumental: record.instrumental === true,
    plainLyrics: text(record.plainLyrics) || null,
    syncedLyrics: text(record.syncedLyrics) || null
  };
}

export function recordToResult(record: LrclibRecord): LrclibResult {
  const synced = record.syncedLyrics?.trim() ?? "";
  const plain = record.plainLyrics?.trim() ?? "";
  if (synced) return { kind: "synced", synced, plain, id: record.id };
  if (plain) return { kind: "plain", plain, id: record.id };
  if (record.instrumental) return { kind: "instrumental", id: record.id };
  return { kind: "notFound" };
}

function artistMatches(candidate: string, artists: string[]): boolean {
  const normalized = normalizeForMatch(candidate);
  if (!normalized) return false;
  return artists.some(artist => {
    const wanted = normalizeForMatch(artist);
    return !!wanted && (normalized === wanted || normalized.includes(wanted) || wanted.includes(normalized));
  });
}

/**
 * Scores a search result against the track; null when it is not the same recording.
 * Higher is better: synced lyrics, exact title, closer duration.
 */
export function scoreRecord(record: LrclibRecord, track: LyricsTrack): number | null {
  const wantedTitle = normalizeForMatch(track.title);
  const title = normalizeForMatch(record.trackName ?? "");
  if (!wantedTitle || !title) return null;
  const exactTitle = title === wantedTitle;
  if (!exactTitle && !title.startsWith(wantedTitle) && !wantedTitle.startsWith(title)) return null;
  if (!artistMatches(record.artistName ?? "", track.artists)) return null;
  const result = recordToResult(record);
  if (result.kind === "notFound") return null;
  let score = 0;
  const durationS = track.durationMs && track.durationMs > 0 ? track.durationMs / 1000 : 0;
  if (durationS && typeof record.duration === "number" && record.duration > 0) {
    const delta = Math.abs(record.duration - durationS);
    if (delta > SEARCH_DURATION_TOLERANCE_S) return null;
    score += 20 - delta * 4;
  }
  if (result.kind === "synced") score += 100;
  else if (result.kind === "plain") score += 40;
  else score += 10;
  if (exactTitle) score += 15;
  if (track.album && record.albumName && normalizeForMatch(track.album) === normalizeForMatch(record.albumName)) score += 5;
  return score;
}

export function pickBestRecord(records: LrclibRecord[], track: LyricsTrack): LrclibRecord | null {
  let best: LrclibRecord | null = null;
  let bestScore = -Infinity;
  for (const record of records.slice(0, MAX_SEARCH_RESULTS)) {
    const score = scoreRecord(record, track);
    if (score !== null && score > bestScore) {
      best = record;
      bestScore = score;
    }
  }
  return best;
}

export type LrclibClientOptions = {
  fetch: FetchLike;
  userAgent: string;
  baseUrl?: string;
  timeoutMs?: number;
};

export class LrclibClient {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(private readonly options: LrclibClientOptions) {
    this.baseUrl = (options.baseUrl ?? LRCLIB_BASE_URL).replace(/\/+$/, "");
    this.timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  }

  /** Returns parsed JSON, null on 404. Throws LrclibError on other failures. */
  private async request(path: string, params: Record<string, string>, signal?: AbortSignal): Promise<unknown> {
    const query = new URLSearchParams(params).toString();
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(abort, this.timeoutMs);
    try {
      if (signal?.aborted) throw new LrclibError("Aborted");
      const response = await this.options.fetch(`${this.baseUrl}${path}?${query}`, {
        headers: { "User-Agent": this.options.userAgent, "Lrclib-Client": this.options.userAgent, "Accept": "application/json" },
        signal: controller.signal
      });
      if (response.status === 404) return null;
      if (!response.ok) throw new LrclibError(`LRCLIB returned HTTP ${response.status}`, response.status);
      const body = await readCappedText(response);
      try {
        return JSON.parse(body);
      } catch {
        throw new LrclibError("LRCLIB returned invalid JSON");
      }
    } catch (error) {
      if (error instanceof LrclibError) throw error;
      throw new LrclibError(
        controller.signal.aborted ? (signal?.aborted ? "Aborted" : "LRCLIB timed out") : `LRCLIB request failed: ${(error as Error)?.message ?? error}`
      );
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    }
  }

  async get(track: LyricsTrack, signal?: AbortSignal): Promise<LrclibRecord | null> {
    if (!track.durationMs || track.durationMs <= 0) return null;
    const params: Record<string, string> = {
      track_name: track.title,
      artist_name: track.artists[0] ?? "",
      duration: String(Math.round(track.durationMs / 1000))
    };
    if (track.album) params.album_name = track.album;
    return sanitizeRecord(await this.request("/api/get", params, signal));
  }

  async search(params: Record<string, string>, signal?: AbortSignal): Promise<LrclibRecord[]> {
    const body = await this.request("/api/search", params, signal);
    if (!Array.isArray(body)) return [];
    return body
      .slice(0, MAX_SEARCH_RESULTS)
      .map(sanitizeRecord)
      .filter((record): record is LrclibRecord => record !== null);
  }

  /** Full lookup with fallbacks. Throws LrclibError when the service cannot be reached. */
  async lookup(track: LyricsTrack, signal?: AbortSignal): Promise<LrclibResult> {
    if (!track.title.trim() || !track.artists.length) return { kind: "notFound" };
    const exact = await this.get(track, signal);
    const exactResult = exact ? recordToResult(exact) : null;
    if (exactResult?.kind === "synced" || exactResult?.kind === "instrumental") return exactResult;

    const artist = track.artists[0] ?? "";
    let best = pickBestRecord(await this.search({ track_name: track.title, artist_name: artist }, signal), track);
    if (!best || recordToResult(best).kind !== "synced") {
      const cleaned = cleanTitleForSearch(track.title);
      const loose = pickBestRecord(await this.search({ q: `${cleaned} ${artist}`.trim() }, signal), track);
      if (loose && (!best || (scoreRecord(loose, track) ?? 0) > (scoreRecord(best, track) ?? 0))) best = loose;
    }
    const searched = best ? recordToResult(best) : null;
    if (searched?.kind === "synced") return searched;
    return exactResult && exactResult.kind !== "notFound" ? exactResult : (searched ?? { kind: "notFound" });
  }
}
