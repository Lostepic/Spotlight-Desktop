import { createHash, randomBytes } from "crypto";

// OAuth 2.0 Authorization Code with PKCE (RFC 7636) for Spotify. Pure helpers, no Electron.
// https://developer.spotify.com/documentation/web-api/tutorials/code-pkce-flow

export const SPOTIFY_ACCOUNTS_ORIGIN = "https://accounts.spotify.com";
export const SPOTIFY_AUTHORIZE_URL = `${SPOTIFY_ACCOUNTS_ORIGIN}/authorize`;
export const SPOTIFY_TOKEN_URL = `${SPOTIFY_ACCOUNTS_ORIGIN}/api/token`;

/** Fixed loopback port. Register exactly http://127.0.0.1:4381/callback in the Spotify developer dashboard. */
export const LOOPBACK_HOST = "127.0.0.1";
export const LOOPBACK_PORT = 4381;
export const LOOPBACK_PATH = "/callback";
export const DEFAULT_REDIRECT_URI = `http://${LOOPBACK_HOST}:${LOOPBACK_PORT}${LOOPBACK_PATH}`;

/**
 * Scopes the built-in engine (Web Playback SDK) needs on top of remote control. Sessions signed in before the
 * engine lack them: the account reports ConnectStatus.needsConsent and the engine stays off until the user signs in again.
 */
export const ENGINE_SCOPES = ["streaming", "user-read-email", "user-read-private"] as const;

/** Only scopes that new (Personal tier) apps may use. */
export const SPOTIFY_SCOPES = [
  "user-read-playback-state",
  "user-modify-playback-state",
  "user-read-currently-playing",
  "user-library-read",
  "user-library-modify",
  "playlist-read-private",
  // Add the current song to one of your playlists (POST /playlists/{id}/items). Sessions signed in before 0.2.0 must sign in again.
  "playlist-modify-private",
  "playlist-modify-public",
  "user-read-recently-played",
  "user-top-read",
  // The built-in engine (Web Playback SDK, Premium). Added with the engine; older sessions must sign in again.
  ...ENGINE_SCOPES
] as const;

/**
 * Required scopes missing from a token response's space-separated scope field. An empty or absent field means
 * Spotify did not say, which is treated as "nothing missing" (the SDK reports an authentication error otherwise).
 */
export function missingScopes(granted: string | null | undefined, required: readonly string[] = ENGINE_SCOPES): string[] {
  if (typeof granted !== "string" || !granted.trim()) return [];
  const have = new Set(granted.split(/\s+/).filter(Boolean));
  return required.filter(scope => !have.has(scope));
}

const UNRESERVED = /^[A-Za-z0-9\-._~]{43,128}$/;

function base64Url(buffer: Buffer): string {
  return buffer.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** A 64-character code verifier from the RFC 7636 unreserved alphabet. */
export function createCodeVerifier(random: (size: number) => Buffer = randomBytes): string {
  return base64Url(random(48));
}

export function isValidCodeVerifier(verifier: string): boolean {
  return UNRESERVED.test(verifier);
}

/** S256 code challenge: BASE64URL(SHA256(verifier)). */
export function createCodeChallenge(verifier: string): string {
  if (!isValidCodeVerifier(verifier)) throw new Error("Invalid PKCE code verifier");
  return base64Url(createHash("sha256").update(verifier, "ascii").digest());
}

/** Opaque CSRF state for the authorize request. */
export function createState(random: (size: number) => Buffer = randomBytes): string {
  return base64Url(random(24));
}

/** Spotify Client IDs are 32 hex characters; the settings layer accepts up to 64 alphanumerics. */
export function isValidClientId(clientId: unknown): clientId is string {
  return typeof clientId === "string" && /^[A-Za-z0-9]{16,64}$/.test(clientId);
}

export type AuthorizeRequest = {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  state: string;
  scopes?: readonly string[];
};

export function buildAuthorizeUrl(request: AuthorizeRequest): string {
  const url = new URL(SPOTIFY_AUTHORIZE_URL);
  url.searchParams.set("client_id", request.clientId);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", request.redirectUri);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("code_challenge", request.codeChallenge);
  url.searchParams.set("state", request.state);
  url.searchParams.set("scope", (request.scopes ?? SPOTIFY_SCOPES).join(" "));
  return url.toString();
}

/** ok: code is set; otherwise error is set. */
export type CallbackResult = { ok: boolean; code?: string; error?: string };

/**
 * Validates the loopback callback. `requestUrl` is the raw path+query the browser requested
 * (e.g. "/callback?code=...&state=..."). The state must match exactly or the result is rejected.
 */
export function parseCallback(requestUrl: string, expectedState: string, path = LOOPBACK_PATH): CallbackResult {
  let url: URL;
  try {
    url = new URL(requestUrl, `http://${LOOPBACK_HOST}`);
  } catch {
    return { ok: false, error: "invalid_request" };
  }
  if (url.pathname !== path) return { ok: false, error: "not_found" };
  const state = url.searchParams.get("state");
  if (!state || !expectedState || state !== expectedState) return { ok: false, error: "state_mismatch" };
  const error = url.searchParams.get("error");
  if (error) return { ok: false, error: /^[a-z_]{1,64}$/.test(error) ? error : "authorization_failed" };
  const code = url.searchParams.get("code");
  if (!code || code.length > 2048) return { ok: false, error: "missing_code" };
  return { ok: true, code };
}
