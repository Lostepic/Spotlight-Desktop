import type { App, Session, WebContents } from "electron";

// OWNER: engine agent. The engine window's session and process-wide switches.

/** Session partition of the engine window. The SDK's own storage (cookies, EME state) lives here, apart from the UI windows. */
export function enginePartition(packaged: boolean): string {
  return packaged ? "persist:engine" : "persist:engine-dev";
}

/** Origins the SDK runs in: its script and the iframe it creates. Permissions are only granted to these and the engine page. */
export const ENGINE_SDK_ORIGINS: readonly string[] = ["https://sdk.scdn.co"];

/**
 * Content-Security-Policy of the engine page. The <meta> in src/renderer/engine/index.html (what applies to the
 * file:// page) must be exactly this (checked by tests/engine.cjs and, for the build, tests/bundles.cjs); only the
 * Vite dev server adds its HMR WebSocket, in development. Scripts: the page's own bundle and the official SDK only. The SDK plays inside its own
 * https://sdk.scdn.co iframe, whose requests follow that frame's policy, not this one; connect/media sources are
 * listed for the parts of the SDK that run in this document. Nothing here filters Spotify's requests.
 */
export const ENGINE_CSP = [
  "default-src 'none'",
  "script-src 'self' https://sdk.scdn.co",
  "frame-src https://sdk.scdn.co",
  "connect-src 'self' https://*.spotify.com wss://*.spotify.com https://*.scdn.co https://*.spotifycdn.com",
  "media-src 'self' blob: https://*.scdn.co https://*.spotifycdn.com",
  "img-src 'self' data: https://*.scdn.co",
  "style-src 'self' 'unsafe-inline'",
  "base-uri 'none'",
  "form-action 'none'"
].join("; ");

/**
 * A current desktop Chrome user agent for the engine session. The SDK checks for a supported browser; the
 * "Electron/x" and app tokens are omitted. The Chrome major version follows the bundled Chromium.
 */
export function engineUserAgent(platform: NodeJS.Platform = process.platform, chromeVersion: string = process.versions.chrome): string {
  const major = (chromeVersion ?? "140").split(".")[0];
  const os = platform === "darwin" ? "Macintosh; Intel Mac OS X 10_15_7" : platform === "linux" ? "X11; Linux x86_64" : "Windows NT 10.0; Win64; x64";
  return `Mozilla/5.0 (${os}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}

// Widevine needs mediaKeySystem; output-device selection needs speaker-selection.
const grantedPermissions = new Set(["mediaKeySystem", "speaker-selection"]);

function allowedOrigin(origin: string, isEnginePage: (url: string) => boolean): boolean {
  if (!origin) return false;
  if (isEnginePage(origin)) return true;
  try {
    return ENGINE_SDK_ORIGINS.includes(new URL(origin).origin);
  } catch {
    return false;
  }
}

/** User agent and permission handlers of the engine session. Everything not listed is denied. */
export function configureEngineSession(
  session: Session,
  isEngineContents: (contents: WebContents | null) => boolean,
  isEnginePage: (url: string) => boolean
): void {
  session.setUserAgent(engineUserAgent());
  session.setPermissionCheckHandler((contents, permission, origin, details) => {
    if (!isEngineContents(contents) || !allowedOrigin(origin, isEnginePage)) return false;
    if (grantedPermissions.has(permission)) return true;
    // Audio output enumeration (output.ts): Chromium only reveals output device ids and labels when the "media"
    // check passes for audio. This is a check, not a grant: getUserMedia requests still go to the request handler
    // below and are denied, so nothing can record.
    return permission === "media" && details.mediaType === "audio";
  });
  session.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(isEngineContents(contents) && grantedPermissions.has(permission) && allowedOrigin(details.requestingUrl, isEnginePage));
  });
}

/**
 * Process-wide switches the engine needs. Call before app "ready".
 * - autoplay-policy: the hidden engine window never gets a user gesture; Connect playback must start on its own.
 */
export function configureEngineCommandLine(application: App): void {
  application.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
}
