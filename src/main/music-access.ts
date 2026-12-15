import type { StoreSchema } from "../shared/store/schema";

export const PLAYER_HOME_URL = "https://open.spotify.com/";

/** Hosts the built-in player may always navigate to. */
const playerHosts = new Set(["open.spotify.com", "accounts.spotify.com", "challenge.spotify.com", "challenge.spotifycdn.com"]);

/**
 * Third-party identity providers offered on Spotify's login page, with the paths of their sign-in and
 * consent flows. They are allowed only while a sign-in is in progress, i.e. when the view is currently on
 * accounts.spotify.com or already on one of these hosts, and only on these paths, so the view cannot wander
 * off into the rest of the provider's site. They are never allowed from open.spotify.com directly.
 */
const facebookSignInPaths =
  /^\/(?:v\d+(?:\.\d+)?\/)?(?:dialog\/oauth|login|checkpoint|two_step_verification|two_factor|recover|cookie\/consent|privacy\/consent|auth_platform|security\/twofactor)(?:[/.?]|$)/i;
const signInHosts = new Map<string, RegExp>([
  [
    "accounts.google.com",
    /^\/(?:o\/oauth2|signin|v3\/signin|ServiceLogin|ServiceLoginAuth|AccountChooser|CheckCookie|InteractiveLogin|speedbump|challenge|_\/|info\/(?:unknownerror|sessionexpired))(?:[/?]|$)/i
  ],
  ["appleid.apple.com", /^\/auth(?:\/|$)/i],
  ["idmsa.apple.com", /^\/appleauth(?:\/|$)/i],
  ["www.facebook.com", facebookSignInPaths],
  ["m.facebook.com", facebookSignInPaths],
  ["web.facebook.com", facebookSignInPaths]
]);

function isSignInFlow(url: URL): boolean {
  return signInHosts.get(url.hostname)?.test(url.pathname) === true;
}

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
  return !!current && (current.hostname === "accounts.spotify.com" || current.hostname === "challenge.spotify.com" || isSignInFlow(current));
}

/**
 * Returns the URL when the player view may navigate there, otherwise null.
 * @param currentUrl the view's current URL, used to allow identity providers during sign-in only.
 */
export function playerNavigation(input: string, currentUrl?: string): URL | null {
  const url = httpsURL(input);
  if (!url) return null;
  if (playerHosts.has(url.hostname)) return url;
  if (isSignInFlow(url) && isSigningIn(currentUrl)) return url;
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
