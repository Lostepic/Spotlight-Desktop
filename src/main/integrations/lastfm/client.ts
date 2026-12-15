import crypto from "crypto";

// Minimal Last.fm API 2.0 client: desktop authentication and scrobbling.
// https://www.last.fm/api/desktopauth, https://www.last.fm/api/scrobbling

const API_ROOT = "https://ws.audioscrobbler.com/2.0/";
const REQUEST_TIMEOUT_MS = 10_000;
/** Last.fm accepts at most 50 scrobbles per request. */
export const LASTFM_SCROBBLE_BATCH = 50;

export type LastFmCredentials = { apiKey: string; apiSecret: string };
export type LastFmSession = LastFmCredentials & { sessionKey: string };

export type LastFmTrack = {
  artist: string;
  track: string;
  album?: string;
  albumArtist?: string;
  /** Seconds. */
  duration?: number;
};

export type LastFmScrobble = LastFmTrack & {
  /** UTC seconds when the track started playing. */
  timestamp: number;
};

export class LastFmError extends Error {
  constructor(
    public readonly code: number,
    message: string
  ) {
    super(message);
    this.name = "LastFmError";
  }

  /** Token not yet approved in the browser (desktop auth polling). */
  get unauthorizedToken(): boolean {
    return this.code === 14;
  }

  /** The session key is no longer valid; the user must sign in again. */
  get invalidSession(): boolean {
    return this.code === 9 || this.code === 4 || this.code === 10 || this.code === 26;
  }

  /** Service problems and rate limits: keep the scrobble and retry later. */
  get retryable(): boolean {
    return this.code === 0 || this.code === 8 || this.code === 11 || this.code === 16 || this.code === 29;
  }
}

/** api_sig: md5 of all parameters except format/callback, sorted by name and concatenated, then the secret. */
export function signParams(params: Record<string, string>, secret: string): string {
  const base = Object.keys(params)
    .filter(key => key !== "format" && key !== "callback")
    .sort()
    .map(key => key + params[key])
    .join("");
  return crypto
    .createHash("md5")
    .update(base + secret, "utf8")
    .digest("hex");
}

async function call(method: string, params: Record<string, string>, credentials: LastFmCredentials, post: boolean): Promise<Record<string, unknown>> {
  const signed: Record<string, string> = { ...params, method, api_key: credentials.apiKey };
  signed.api_sig = signParams(signed, credentials.apiSecret);
  signed.format = "json";
  const body = new URLSearchParams(signed);
  let response: Response;
  try {
    response = post
      ? await fetch(API_ROOT, {
          method: "POST",
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body
        })
      : await fetch(`${API_ROOT}?${body}`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (error) {
    throw new LastFmError(0, `Last.fm request failed: ${error instanceof Error ? error.message : "network error"}`);
  }
  let json: Record<string, unknown> = null;
  try {
    json = (await response.json()) as Record<string, unknown>;
  } catch {
    // Handled below.
  }
  if (json && typeof json.error === "number") throw new LastFmError(json.error, typeof json.message === "string" ? json.message : "Last.fm error");
  if (!response.ok || !json) throw new LastFmError(response.status >= 500 ? 16 : 0, `Last.fm responded with HTTP ${response.status}`);
  return json;
}

function trackParams(track: LastFmTrack, suffix = ""): Record<string, string> {
  const params: Record<string, string> = { [`artist${suffix}`]: track.artist, [`track${suffix}`]: track.track };
  if (track.album) params[`album${suffix}`] = track.album;
  if (track.albumArtist) params[`albumArtist${suffix}`] = track.albumArtist;
  if (track.duration && track.duration > 0) params[`duration${suffix}`] = String(Math.round(track.duration));
  return params;
}

/** Step 1 of desktop auth: an unauthorized request token, valid for 60 minutes. */
export async function getToken(credentials: LastFmCredentials): Promise<string> {
  const json = await call("auth.getToken", {}, credentials, false);
  if (typeof json.token !== "string" || !/^[A-Za-z0-9]{1,64}$/.test(json.token)) throw new LastFmError(0, "Last.fm returned no token");
  return json.token;
}

/** Step 2: the page where the user approves the token. */
export function authorizationUrl(apiKey: string, token: string): string {
  const url = new URL("https://www.last.fm/api/auth/");
  url.searchParams.set("api_key", apiKey);
  url.searchParams.set("token", token);
  return url.toString();
}

/** Step 3: exchange the approved token for a session key, which does not expire. */
export async function getSession(credentials: LastFmCredentials, token: string): Promise<{ sessionKey: string; username: string }> {
  const json = await call("auth.getSession", { token }, credentials, false);
  const session = json.session as { key?: unknown; name?: unknown } | undefined;
  if (typeof session?.key !== "string" || typeof session.name !== "string") throw new LastFmError(0, "Last.fm returned no session");
  return { sessionKey: session.key, username: session.name };
}

export async function updateNowPlaying(session: LastFmSession, track: LastFmTrack): Promise<void> {
  await call("track.updateNowPlaying", { ...trackParams(track), sk: session.sessionKey }, session, true);
}

/** Submits up to LASTFM_SCROBBLE_BATCH scrobbles. Returns how many Last.fm ignored (e.g. filtered as spam). */
export async function scrobble(session: LastFmSession, scrobbles: LastFmScrobble[]): Promise<number> {
  const batch = scrobbles.slice(0, LASTFM_SCROBBLE_BATCH);
  const params: Record<string, string> = { sk: session.sessionKey };
  batch.forEach((entry, index) => {
    Object.assign(params, trackParams(entry, `[${index}]`), { [`timestamp[${index}]`]: String(Math.floor(entry.timestamp)) });
  });
  const json = await call("track.scrobble", params, session, true);
  const attr = (json.scrobbles as { "@attr"?: { ignored?: unknown } } | undefined)?.["@attr"];
  const ignored = Number(attr?.ignored ?? 0);
  return Number.isFinite(ignored) ? ignored : 0;
}
