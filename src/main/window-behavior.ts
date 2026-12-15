import type { BrowserWindow, Input, Rectangle } from "electron";

export function showAuxiliaryWindow(window: BrowserWindow): void {
  if (window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  if (!window.isVisible()) window.show();
  window.focus();
}

export function visibleWindowBounds(saved: Rectangle | null, workAreas: Rectangle[], minimum = { width: 720, height: 500 }): Rectangle {
  const primary = workAreas[0];
  const valid = saved && Object.values(saved).every(Number.isFinite) && saved.width > 0 && saved.height > 0;
  const bounds = valid ? saved : { x: primary.x, y: primary.y, width: 1280, height: 720 };
  let area = primary;
  let greatestOverlap = 0;
  for (const candidate of workAreas) {
    const overlap =
      Math.max(0, Math.min(bounds.x + bounds.width, candidate.x + candidate.width) - Math.max(bounds.x, candidate.x)) *
      Math.max(0, Math.min(bounds.y + bounds.height, candidate.y + candidate.height) - Math.max(bounds.y, candidate.y));
    if (overlap > greatestOverlap) {
      greatestOverlap = overlap;
      area = candidate;
    }
  }
  const width = Math.min(Math.max(minimum.width, bounds.width), area.width);
  const height = Math.min(Math.max(minimum.height, bounds.height), area.height);
  const x = valid && greatestOverlap ? Math.max(area.x, Math.min(bounds.x, area.x + area.width - width)) : area.x + (area.width - width) / 2;
  const y = valid && greatestOverlap ? Math.max(area.y, Math.min(bounds.y, area.y + area.height - height)) : area.y + (area.height - height) / 2;
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
}

export function settingsWindowPlacement(parent: Rectangle, workArea: Rectangle) {
  const width = Math.min(800, workArea.width);
  const height = Math.min(600, workArea.height);
  const target = {
    x: parent.x + (parent.width - width) / 2,
    y: parent.y + (parent.height - height) / 2,
    width,
    height
  };

  return {
    ...visibleWindowBounds(target, [workArea], { width: 1, height: 1 }),
    // Room for the settings navigation beside a readable form (tests/ui-shots/scenarios.cjs "settings-min").
    minWidth: Math.min(640, width),
    minHeight: Math.min(480, height)
  };
}

export function isCloseWindowShortcut(input: Input, isMac: boolean): boolean {
  return (
    input.type === "keyDown" &&
    !input.isAutoRepeat &&
    input.key.toLowerCase() === "w" &&
    !input.alt &&
    !input.shift &&
    (isMac ? input.meta && !input.control : input.control && !input.meta)
  );
}

/**
 * Whether a window may navigate to url. Only the Vite dev server's own origin while developing; a packaged app never
 * navigates (a dropped file or a stray link would otherwise replace the interface). Used for will-navigate and
 * will-redirect.
 */
export function isAllowedNavigation(url: string, devServerUrl: string | undefined, packaged: boolean): boolean {
  if (packaged || !devServerUrl || !URL.canParse(url) || !URL.canParse(devServerUrl)) return false;
  return new URL(url).origin === new URL(devServerUrl).origin;
}

/** Permissions the app's own windows may use (everything else is denied). Playback runs in the engine window's own session. */
export function isPermissionAllowed(permission: string): boolean {
  return permission === "clipboard-sanitized-write";
}

export type PersistedWindowState = { bounds: Rectangle | null; maximized: boolean };

/**
 * The window state to save when the window moves or closes. While the mini-player (compact mode) is open the
 * window is small and always on top: saving that would bring Spotlight back as a tiny window, so the bounds and
 * maximized state from before it are kept instead.
 */
export function windowStateToPersist(input: {
  compact: boolean;
  preCompactBounds: Rectangle | null;
  preCompactMaximized: boolean;
  normalBounds: Rectangle;
  maximized: boolean;
}): PersistedWindowState {
  if (input.compact) return { bounds: input.preCompactBounds, maximized: input.preCompactMaximized };
  return { bounds: input.normalBounds, maximized: input.maximized };
}

/** Text for the tray tooltip and the disabled "now playing" menu item: "Title - Artist", at most `max` characters (Windows allows 127). */
export function nowPlayingText(track: { title?: string; artists?: string[] } | null | undefined, fallback: string, max = 120): string {
  const title = track?.title?.trim();
  if (!title) return fallback;
  const artist = track?.artists?.filter(Boolean).join(", ");
  const text = artist ? `${title} - ${artist}` : title;
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
