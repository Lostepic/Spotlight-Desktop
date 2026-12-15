import { isAllowedArtworkUrl } from "./logic.js";

// Downloads cover art once and keeps it as a data URL, because Stream Deck cannot load
// remote images inside an SVG. Only Spotify's image CDNs are fetched (see isAllowedArtworkUrl).

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_ENTRIES = 24;
const TIMEOUT_MS = 8_000;

const cache = new Map<string, string>();
const inflight = new Map<string, Promise<string | null>>();

export function cachedArtwork(url: string | null): string | null {
  return url ? (cache.get(url) ?? null) : null;
}

export function loadArtwork(url: string | null): Promise<string | null> {
  if (!url || !isAllowedArtworkUrl(url)) return Promise.resolve(null);
  const hit = cache.get(url);
  if (hit) return Promise.resolve(hit);
  const pending = inflight.get(url);
  if (pending) return pending;
  const request = download(url).finally(() => inflight.delete(url));
  inflight.set(url, request);
  return request;
}

async function download(url: string): Promise<string | null> {
  try {
    const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) return null;
    const type = (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (!/^image\/(jpeg|png|webp)$/.test(type)) return null;
    const length = Number(response.headers.get("content-length") ?? 0);
    if (length > MAX_BYTES) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length === 0 || bytes.length > MAX_BYTES) return null;
    const dataUrl = `data:${type};base64,${bytes.toString("base64")}`;
    cache.set(url, dataUrl);
    while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value as string);
    return dataUrl;
  } catch {
    return null;
  }
}
