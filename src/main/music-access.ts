import type { StoreSchema } from "../shared/store/schema";

export const PLAYER_HOME_URL = "https://open.spotify.com/";

/** Hosts the built-in player may always navigate to. */
const playerHosts = new Set(["open.spotify.com", "accounts.spotify.com", "challenge.spotify.com", "challenge.spotifycdn.com"]);

/**
 * Third-party identity providers offered on Spotify's login page. They are allowed only while a
 * sign-in is in progress, i.e. when the view is currently on accounts.spotify.com or already on
 * one of these hosts. They are never allowed from open.spotify.com directly.
 */
const signInHosts = new Set(["accounts.google.com", "appleid.apple.com", "idmsa.apple.com", "www.facebook.com", "m.facebook.com", "web.facebook.com"]);

function httpsURL(input: string): URL | null {
  if (typeof input !== "string" || !URL.canParse(input)) return null;
  const url = new URL(input);
  return url.protocol === "https:" && !url.port && !url.username && !url.password ? url : null;
}

/** True for the web player itself. IPC from the player view is trusted only from this origin. */
export function isPlayerPage(input: string): boolean {
  return httpsURL(input)?.hostname === "open.spotify.com";
}

function isSigningIn(currentUrl: string | undefined): boolean {
  const current = currentUrl ? httpsURL(currentUrl) : null;
  return !!current && (current.hostname === "accounts.spotify.com" || current.hostname === "challenge.spotify.com" || signInHosts.has(current.hostname));
}

/**
 * Returns the URL when the player view may navigate there, otherwise null.
 * @param currentUrl the view's current URL, used to allow identity providers during sign-in only.
 */
export function playerNavigation(input: string, currentUrl?: string): URL | null {
  const url = httpsURL(input);
  if (!url) return null;
  if (playerHosts.has(url.hostname)) return url;
  if (signInHosts.has(url.hostname) && isSigningIn(currentUrl)) return url;
  return null;
}

// Don't pass arbitrary page-supplied schemes, subdomains or redirectors to the OS.
const browserHosts = new Set([
  "spotify.com",
  "www.spotify.com",
  "open.spotify.com",
  "support.spotify.com",
  "community.spotify.com",
  "developer.spotify.com",
  "artists.spotify.com",
  "podcasters.spotify.com",
  "newsroom.spotify.com",
  "lyrics.spotify.com"
]);
export function externalPlayerLink(input: string): string | null {
  const url = httpsURL(input);
  if (!url || !browserHosts.has(url.hostname) || /^\/(redirect|out)(?:\/|$)/i.test(url.pathname)) return null;
  return url.href;
}

/** open.spotify.com link for a Spotify URI, e.g. spotify:track:<id> -> https://open.spotify.com/track/<id> */
export function spotifyWebLink(uri: string): string | null {
  const match = /^spotify:(track|episode|album|playlist|artist|show):([A-Za-z0-9]{22})$/.exec(uri ?? "");
  return match ? `${PLAYER_HOME_URL}${match[1]}/${match[2]}` : null;
}

// Navigation errors may include full sign-in URLs, search terms, OAuth codes, or local file paths.
// Keep the surrounding diagnostic (including its stack frames) without the address.
export function redactDiagnosticURLs(text: string): string {
  return text.replace(/\b(https?|spotlight|file):\/\/\S+/gi, "$1://[REDACTED]");
}

// Keep local paths, window positions, credentials and shortcut bindings out of the remote renderer.
export function playerViewSettings({ appearance, playback, shortcuts }: Readonly<StoreSchema>) {
  const { smallDisplayMode, themePreset, compactMode } = appearance;
  return {
    appearance: { smallDisplayMode, themePreset, compactMode },
    playback: {
      continueWhereYouLeftOff: playback.continueWhereYouLeftOff,
      continueWhereYouLeftOffPaused: playback.continueWhereYouLeftOffPaused,
      audioOutputDeviceId: playback.audioOutputDeviceId
    },
    shortcuts: { volumeDelta: shortcuts.volumeDelta }
  };
}
export type PlayerViewSettings = ReturnType<typeof playerViewSettings>;
