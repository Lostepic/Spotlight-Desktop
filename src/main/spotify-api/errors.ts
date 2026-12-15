/**
 * Stable error codes the rest of the app can branch on. Spotify reports most player problems as
 * 403/404 with a `reason` field (https://developer.spotify.com/documentation/web-api/reference/#player-error-reasons).
 */
export type SpotifyErrorCode =
  /** No Connect device is active (open the Spotify app or pick a device). */
  | "NO_ACTIVE_DEVICE"
  /** Playback control needs Spotify Premium. */
  | "PREMIUM_REQUIRED"
  /** Not signed in, or the refresh token was revoked. */
  | "UNAUTHORIZED"
  /** The app (Client ID) is not allowed to do this, e.g. the user is not on the app's allow-list. */
  | "FORBIDDEN"
  /** The command is not possible right now (e.g. skipping while an ad plays, seeking a restricted device). */
  | "RESTRICTED"
  | "NOT_FOUND"
  /** 429 with a Retry-After header. */
  | "RATE_LIMITED"
  /** 429 QUOTA_EXCEEDED: the developer account's quota is used up (July 2026). */
  | "QUOTA_EXCEEDED"
  | "SERVER_ERROR"
  | "NETWORK"
  | "UNKNOWN";

export class SpotifyApiError extends Error {
  constructor(
    public readonly code: SpotifyErrorCode,
    message: string,
    public readonly status = 0,
    /** Spotify's own reason string, when it gave one. */
    public readonly reason?: string,
    /** For RATE_LIMITED / QUOTA_EXCEEDED: how long to wait before retrying. */
    public readonly retryAfterMs?: number
  ) {
    super(message);
    this.name = "SpotifyApiError";
  }
}

const reasonCodes: Record<string, SpotifyErrorCode> = {
  NO_ACTIVE_DEVICE: "NO_ACTIVE_DEVICE",
  PREMIUM_REQUIRED: "PREMIUM_REQUIRED",
  QUOTA_EXCEEDED: "QUOTA_EXCEEDED",
  UNKNOWN: "UNKNOWN"
};

const restrictedReasons = new Set([
  "NO_PREV_TRACK",
  "NO_NEXT_TRACK",
  "NO_SPECIFIC_TRACK",
  "ALREADY_PAUSED",
  "NOT_PAUSED",
  "NOT_PLAYING_LOCALLY",
  "NOT_PLAYING_TRACK",
  "NOT_PLAYING_CONTEXT",
  "ENDLESS_CONTEXT",
  "CONTEXT_DISALLOW",
  "ALREADY_PLAYING",
  "RATE_LIMITED",
  "REMOTE_CONTROL_DISALLOW",
  "DEVICE_NOT_CONTROLLABLE",
  "VOLUME_CONTROL_DISALLOW"
]);

/** Parses a Retry-After header (seconds or HTTP date). Returns milliseconds, or undefined. */
export function parseRetryAfter(value: string | null | undefined, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value.trim());
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - now) : undefined;
}

/**
 * Turns an HTTP error response into a SpotifyApiError. `body` is the parsed JSON (or null).
 * Error bodies look like {"error": {"status": 403, "message": "...", "reason": "PREMIUM_REQUIRED"}}.
 */
export function mapApiError(status: number, body: unknown, retryAfterMs?: number): SpotifyApiError {
  const error = body && typeof body === "object" ? (body as { error?: unknown }).error : undefined;
  const details = error && typeof error === "object" ? (error as { message?: unknown; reason?: unknown }) : {};
  const message = typeof details.message === "string" ? details.message.slice(0, 300) : typeof error === "string" ? error.slice(0, 300) : `HTTP ${status}`;
  const reason = typeof details.reason === "string" ? details.reason : undefined;

  if (status === 429) {
    const code = reason === "QUOTA_EXCEEDED" ? "QUOTA_EXCEEDED" : "RATE_LIMITED";
    return new SpotifyApiError(code, message, status, reason, retryAfterMs);
  }
  if (reason && reasonCodes[reason] && reason !== "UNKNOWN") return new SpotifyApiError(reasonCodes[reason], message, status, reason);
  if (reason && restrictedReasons.has(reason)) return new SpotifyApiError("RESTRICTED", message, status, reason);
  if (status === 401) return new SpotifyApiError("UNAUTHORIZED", message, status, reason);
  if (status === 404 && /no active device/i.test(message)) return new SpotifyApiError("NO_ACTIVE_DEVICE", message, status, reason);
  if (status === 403 && /premium/i.test(message)) return new SpotifyApiError("PREMIUM_REQUIRED", message, status, reason);
  if (status === 403 && /restrict|disallow/i.test(message)) return new SpotifyApiError("RESTRICTED", message, status, reason);
  if (status === 403) return new SpotifyApiError("FORBIDDEN", message, status, reason);
  if (status === 404) return new SpotifyApiError("NOT_FOUND", message, status, reason);
  if (status >= 500) return new SpotifyApiError("SERVER_ERROR", message, status, reason);
  return new SpotifyApiError("UNKNOWN", message, status, reason);
}

/** An AbortSignal that fires after ms, or undefined where AbortSignal.timeout does not exist (some test sandboxes). */
export function timeoutSignal(ms: number): AbortSignal | undefined {
  return typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(ms) : undefined;
}

/** A failed or timed-out request as a NETWORK error (a timeout surfaces as a TimeoutError / AbortError). */
export function networkError(error: unknown): SpotifyApiError {
  // Duck-typed: the DOMException of an aborted fetch is not always an `instanceof Error` here.
  const { name, message } = (error && typeof error === "object" ? error : {}) as { name?: unknown; message?: unknown };
  if (name === "TimeoutError" || name === "AbortError") return new SpotifyApiError("NETWORK", "The request to Spotify timed out");
  return new SpotifyApiError("NETWORK", typeof message === "string" && message ? message : "Network error");
}

/** Failures worth retrying later: the network, Spotify's servers or a rate limit. UNAUTHORIZED and the like are not. */
export function isTransientError(error: unknown): boolean {
  if (!isSpotifyApiError(error)) return true; // timeouts and other unexpected failures: the session itself was not rejected
  return error.code === "NETWORK" || error.code === "SERVER_ERROR" || error.code === "RATE_LIMITED" || error.code === "QUOTA_EXCEEDED";
}

export function isSpotifyApiError(error: unknown, code?: SpotifyErrorCode): error is SpotifyApiError {
  // Duck-typed as well, so errors from another bundle or realm (tests) are recognised.
  const isApiError =
    error instanceof SpotifyApiError ||
    (!!error && typeof error === "object" && (error as Error).name === "SpotifyApiError" && typeof (error as SpotifyApiError).code === "string");
  return isApiError && (code === undefined || (error as SpotifyApiError).code === code);
}

/** A short, user-facing explanation for status lines in the UI. */
export function describeError(error: unknown): string {
  if (!isSpotifyApiError(error)) return "Could not reach Spotify.";
  switch (error.code) {
    case "NO_ACTIVE_DEVICE":
      return "No active Spotify device. Open the Spotify app or pick a device.";
    case "PREMIUM_REQUIRED":
      return "Controlling playback needs Spotify Premium.";
    case "UNAUTHORIZED":
      return "Your Spotify sign-in expired. Sign in again in Settings.";
    case "FORBIDDEN":
      return "Spotify refused the request. Check that your account is added to your developer app's users.";
    case "RESTRICTED":
      return "That action is not available right now.";
    case "RATE_LIMITED":
      return "Spotify asked us to slow down. Retrying shortly.";
    case "QUOTA_EXCEEDED":
      return "Your Spotify developer app's API quota is used up for now.";
    case "NETWORK":
      return "Could not reach Spotify. Check your connection.";
    default:
      return error.message || "Spotify returned an error.";
  }
}
