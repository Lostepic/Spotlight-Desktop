// In-page navigation of the web player's single-page app.
//
// Reloading open.spotify.com re-initialises the player (and the Widevine session), so routes are
// changed in-page: history.pushState followed by a popstate event, which the app's router
// (history v4/v5 style) handles like a back/forward navigation. When the router does not react,
// the caller falls back to asking the main process to load the URL (playerView:navigate), which
// re-validates it against the navigation allow-list.

import { find } from "./selectors";
import { VIEW_PATH_PATTERN } from "./protocol";

export function currentPath(): string {
  return location.pathname.replace(/\/+$/, "") || "/";
}

/** Path on open.spotify.com for a Spotify URI, or null. */
export function pathForUri(uri: string): string | null {
  const entity = /^spotify:(track|episode|album|playlist|artist|show):([A-Za-z0-9]{22})$/.exec(uri);
  if (entity) return `/${entity[1]}/${entity[2]}`;
  if (/^spotify:user:[A-Za-z0-9._-]{1,64}:collection$/.test(uri)) return "/collection/tracks";
  return null;
}

export function isAllowedPath(path: string): boolean {
  return VIEW_PATH_PATTERN.test(path);
}

/** Resolves true when the main view's DOM changes within timeoutMs (the router rendered something). */
function mainViewChanged(timeoutMs: number): Promise<boolean> {
  return new Promise(resolve => {
    const root = find("mainView", document, false) ?? document.body;
    const observer = new MutationObserver(() => {
      observer.disconnect();
      clearTimeout(timer);
      resolve(true);
    });
    const timer = setTimeout(() => {
      observer.disconnect();
      resolve(false);
    }, timeoutMs);
    observer.observe(root, { childList: true, subtree: true });
  });
}

/**
 * Navigates in-page. Returns true when the router reacted (or the path was already current),
 * false when the caller should fall back to a full load.
 */
export async function navigateInPage(path: string): Promise<boolean> {
  if (!isAllowedPath(path)) return false;
  const [pathname] = path.split("?");
  if (currentPath() === (pathname.replace(/\/+$/, "") || "/")) return true;
  const changed = mainViewChanged(3000);
  try {
    const previous = history.state as { idx?: unknown } | null;
    const idx = typeof previous?.idx === "number" ? previous.idx + 1 : 0;
    const key = Math.random().toString(36).slice(2, 10);
    history.pushState({ key, idx, usr: null }, "", path);
    window.dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
  } catch {
    return false;
  }
  return changed;
}
