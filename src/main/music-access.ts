// Links to Spotify pages opened in the user's browser, and log redaction. There is no embedded web page:
// every screen is Spotlight's own UI and audio comes from the built-in engine (src/main/engine).

const SPOTIFY_WEB_ORIGIN = "https://open.spotify.com/";

function httpsURL(input: string): URL | null {
  if (typeof input !== "string" || !URL.canParse(input)) return null;
  const url = new URL(input);
  return url.protocol === "https:" && !url.port && !url.username && !url.password ? url : null;
}

// Don't pass arbitrary schemes, subdomains or redirectors to the OS.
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

/** The URL when it is a Spotify page that may be opened in the default browser, otherwise null. */
export function externalPlayerLink(input: string): string | null {
  const url = httpsURL(input);
  if (!url || !browserHosts.has(url.hostname) || /^\/(redirect|out)(?:\/|$)/i.test(url.pathname)) return null;
  return url.href;
}

/** open.spotify.com link for a Spotify URI, e.g. spotify:track:<id> -> https://open.spotify.com/track/<id> */
export function spotifyWebLink(uri: string): string | null {
  const match = /^spotify:(track|episode|album|playlist|artist|show):([A-Za-z0-9]{22})$/.exec(uri ?? "");
  return match ? `${SPOTIFY_WEB_ORIGIN}${match[1]}/${match[2]}` : null;
}

// Errors may include full sign-in URLs, search terms, OAuth codes, or local file paths.
// Keep the surrounding diagnostic (including its stack frames) without the address.
export function redactDiagnosticURLs(text: string): string {
  return text.replace(/\b(https?|spotlight|file):\/\/\S+/gi, "$1://[REDACTED]");
}
