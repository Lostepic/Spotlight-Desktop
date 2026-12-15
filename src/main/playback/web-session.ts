import type { Session, WebContents } from "electron";
import { isPlayerPage } from "../music-access";

/** Session partition of the embedded web player. Cookies (the Spotify sign-in) live here. */
export function playerPartition(packaged: boolean): string {
  return packaged ? "persist:spotify" : "persist:spotify-dev";
}

/**
 * A current desktop Chrome user agent. Spotify's web player rejects unknown/Electron user agents,
 * so the "Electron/x" and app tokens are omitted. The Chrome major version follows the bundled Chromium.
 */
export function playerUserAgent(platform: NodeJS.Platform = process.platform, chromeVersion: string = process.versions.chrome): string {
  const major = (chromeVersion ?? "140").split(".")[0];
  const os = platform === "darwin" ? "Macintosh; Intel Mac OS X 10_15_7" : platform === "linux" ? "X11; Linux x86_64" : "Windows NT 10.0; Win64; x64";
  return `Mozilla/5.0 (${os}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}

// Widevine needs mediaKeySystem; output-device selection needs speaker-selection.
const grantedPermissions = new Set(["fullscreen", "mediaKeySystem", "speaker-selection", "clipboard-sanitized-write"]);

/**
 * Configures the player session: user agent and permission handlers.
 * OWNER: web-player agent (may extend; must never block ads or other Spotify requests).
 */
export function configurePlayerSession(session: Session, isPlayerContents: (contents: WebContents | null) => boolean): void {
  session.setUserAgent(playerUserAgent());
  session.setPermissionCheckHandler((contents, permission, origin) => isPlayerContents(contents) && grantedPermissions.has(permission) && isPlayerPage(origin));
  session.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(isPlayerContents(contents) && grantedPermissions.has(permission) && details.isMainFrame && isPlayerPage(details.requestingUrl));
  });
}
