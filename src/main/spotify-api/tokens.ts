import { SPOTIFY_TOKEN_URL } from "./pkce";
import { mapApiError, parseRetryAfter, SpotifyApiError } from "./errors";
import type { ApiTokenResponse } from "./types";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type TokenSet = {
  accessToken: string;
  /** Epoch ms when the access token expires. */
  expiresAt: number;
  /** Spotify may rotate the refresh token on refresh; when it does not, the previous one stays valid. */
  refreshToken: string;
  scope: string;
};

/** Refresh this long before expiry so requests never race the deadline. */
export const REFRESH_MARGIN_MS = 60_000;
const MIN_REFRESH_DELAY_MS = 5_000;
const MAX_TIMER_MS = 2_147_000_000;

/** Turns a token endpoint response into a TokenSet. Throws when required fields are missing. */
export function parseTokenResponse(json: ApiTokenResponse | null | undefined, now: number, previousRefreshToken?: string): TokenSet {
  const accessToken = json?.access_token;
  const refreshToken = json?.refresh_token || previousRefreshToken;
  if (typeof accessToken !== "string" || !accessToken) throw new SpotifyApiError("UNAUTHORIZED", "Token response had no access token");
  if (typeof refreshToken !== "string" || !refreshToken) throw new SpotifyApiError("UNAUTHORIZED", "Token response had no refresh token");
  const expiresIn = typeof json?.expires_in === "number" && Number.isFinite(json.expires_in) && json.expires_in > 0 ? json.expires_in : 3600;
  return { accessToken, refreshToken, expiresAt: now + expiresIn * 1000, scope: typeof json?.scope === "string" ? json.scope : "" };
}

/** True when the token is missing, expired or inside the refresh margin. */
export function needsRefresh(token: Pick<TokenSet, "expiresAt"> | null | undefined, now: number, margin = REFRESH_MARGIN_MS): boolean {
  return !token || token.expiresAt - margin <= now;
}

/** Delay until the proactive refresh timer should fire. */
export function refreshDelay(expiresAt: number, now: number, margin = REFRESH_MARGIN_MS): number {
  return Math.min(MAX_TIMER_MS, Math.max(MIN_REFRESH_DELAY_MS, expiresAt - margin - now));
}

/** Backoff for failed refreshes caused by network problems: 5s, 10s, 20s ... capped at 5 minutes. */
export function refreshRetryDelay(attempt: number): number {
  return Math.min(300_000, 5_000 * 2 ** Math.max(0, Math.min(10, attempt)));
}

async function postToken(fetchImpl: FetchLike, body: URLSearchParams): Promise<ApiTokenResponse> {
  let response: Response;
  try {
    response = await fetchImpl(SPOTIFY_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json" },
      body: body.toString()
    });
  } catch (error) {
    throw new SpotifyApiError("NETWORK", error instanceof Error ? error.message : "Network error");
  }
  const json = (await response.json().catch((): null => null)) as (ApiTokenResponse & { error?: string; error_description?: string }) | null;
  if (!response.ok) {
    // OAuth errors look like {"error": "invalid_grant", "error_description": "..."}: the grant is unusable.
    if (response.status === 400 || response.status === 401) {
      const reason = typeof json?.error === "string" ? json.error : undefined;
      const description = typeof json?.error_description === "string" ? json.error_description.slice(0, 200) : reason;
      throw new SpotifyApiError("UNAUTHORIZED", description || "Spotify rejected the sign-in", response.status, reason);
    }
    throw mapApiError(response.status, json, parseRetryAfter(response.headers.get("retry-after")));
  }
  return json ?? {};
}

export async function exchangeCode(
  fetchImpl: FetchLike,
  params: { clientId: string; code: string; redirectUri: string; codeVerifier: string },
  now: () => number = Date.now
): Promise<TokenSet> {
  const json = await postToken(
    fetchImpl,
    new URLSearchParams({
      grant_type: "authorization_code",
      code: params.code,
      redirect_uri: params.redirectUri,
      client_id: params.clientId,
      code_verifier: params.codeVerifier
    })
  );
  return parseTokenResponse(json, now());
}

export async function refreshAccessToken(
  fetchImpl: FetchLike,
  params: { clientId: string; refreshToken: string },
  now: () => number = Date.now
): Promise<TokenSet> {
  const json = await postToken(fetchImpl, new URLSearchParams({ grant_type: "refresh_token", refresh_token: params.refreshToken, client_id: params.clientId }));
  return parseTokenResponse(json, now(), params.refreshToken);
}
