/** Result of the lastFm:signIn IPC channel. */
export type LastFmSignInResult =
  | { ok: true; username: string }
  | {
      ok: false;
      /**
       * unavailable: encrypted storage is unavailable. noCredentials: no API key/secret saved.
       * busy: another sign-in is running. cancelled: lastFm:cancelSignIn or a newer request.
       * timeout: the browser approval was not given in time. failed: Last.fm rejected the request.
       */
      error: "unavailable" | "noCredentials" | "busy" | "cancelled" | "timeout" | "failed";
    };

/** Last.fm API keys and shared secrets are 32 hexadecimal characters. */
export const LASTFM_CREDENTIAL_PATTERN = /^[0-9a-f]{32}$/i;

/** Where users create the API account whose key and secret they paste into Settings. */
export const LASTFM_API_ACCOUNT_URL = "https://www.last.fm/api/account/create";

/** Shown next to the Last.fm setting. */
export const LASTFM_CONNECT_MODE_NOTE =
  "When you play on the official Spotify app, it may already scrobble to Last.fm (Spotify settings, Social, Connect to Last.fm). Turn one of them off to avoid duplicate scrobbles.";
