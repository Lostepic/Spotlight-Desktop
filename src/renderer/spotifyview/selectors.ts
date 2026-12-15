// Every DOM selector the player view relies on, in one place.
//
// open.spotify.com changes its markup without notice. Each entry lists selectors in order of
// preference: stable data-testid attributes first, then ARIA/structural fallbacks. Lookups never
// throw. A required selector that matches nothing is reported once per minute to the main process
// (playerView:selectorMiss, name only) so breakages show up in the log without page data.
//
// Labels (aria-label text) are localized, so state is read from aria-checked / aria-pressed and
// from navigator.mediaSession wherever possible; English labels are only a last fallback.

export const selectors = {
  // Player bar ------------------------------------------------------------------------------
  nowPlayingBar: ['[data-testid="now-playing-bar"]', "footer[data-testurl]", "footer"],
  // "now-playing-widget-v2" since late 2026; the prefix selector also matches the older "now-playing-widget".
  nowPlayingWidget: [
    '[data-testid="now-playing-widget-v2"]',
    '[data-testid="now-playing-widget"]',
    '[data-testid="now-playing-bar"] [role="region"][aria-label]'
  ],
  // The title link points at the album (/album/<id>), older markup used ?highlight=spotify:track:<id>
  // or /track/<id>. The track URI itself comes from track-identity.ts.
  trackTitleLink: [
    '[data-testid^="now-playing-widget"] [data-testid="context-item-link"]',
    '[data-testid^="now-playing-widget"] a[href*="highlight=spotify"]',
    '[data-testid^="now-playing-widget"] a[href^="/track/"]',
    '[data-testid^="now-playing-widget"] a[href^="/episode/"]',
    '[data-testid^="now-playing-widget"] a[href^="/album/"]'
  ],
  trackArtistLinks: [
    '[data-testid="now-playing-widget-v2-byline"] a[href^="/artist/"]',
    '[data-testid="now-playing-widget-v2-byline"] a[href^="/show/"]',
    '[data-testid^="now-playing-widget"] [data-testid="context-item-info-artist"]',
    '[data-testid^="now-playing-widget"] a[href^="/artist/"]',
    '[data-testid^="now-playing-widget"] a[href^="/show/"]'
  ],
  trackArtwork: ['[data-testid^="now-playing-widget"] img[data-testid="cover-art-image"]', '[data-testid^="now-playing-widget"] img'],
  // v2 has no testid on the like button; it is the widget's only button with aria-checked.
  likeButton: [
    '[data-testid^="now-playing-widget"] button[data-testid="add-button"]',
    '[data-testid^="now-playing-widget"] button[aria-checked]',
    '[data-testid="now-playing-bar"] button[data-testid="add-button"]'
  ],
  playPauseButton: [
    '[data-testid="control-button-playpause"]',
    '[data-testid="now-playing-bar"] button[aria-label="Play"]',
    '[data-testid="now-playing-bar"] button[aria-label="Pause"]'
  ],
  nextButton: ['[data-testid="control-button-skip-forward"]', '[data-testid="now-playing-bar"] button[aria-label="Next"]'],
  previousButton: ['[data-testid="control-button-skip-back"]', '[data-testid="now-playing-bar"] button[aria-label="Previous"]'],
  // The shuffle button has no testid ("Enable Shuffle for <context>"); structurally it is the button
  // right before Previous in general-controls, which also works with localized labels.
  shuffleButton: [
    '[data-testid="control-button-shuffle"]',
    '[data-testid="now-playing-bar"] button[aria-label*="huffle"]',
    '[data-testid="general-controls"] button:not([data-testid]):has(+ [data-testid="control-button-skip-back"])'
  ],
  repeatButton: ['[data-testid="control-button-repeat"]', '[data-testid="now-playing-bar"] button[aria-label*="epeat"]'],
  position: ['[data-testid="playback-position"]'],
  duration: ['[data-testid="playback-duration"]'],
  progressBar: ['[data-testid="playback-progressbar"]', '[data-testid="now-playing-bar"] [data-testid="progress-bar"]'],
  progressInput: [
    '[data-testid="playback-progressbar"] input[type="range"]',
    '[data-testid="now-playing-bar"] [data-testid="progress-bar"] input[type="range"]'
  ],
  volumeBar: ['[data-testid="volume-bar"]', '[data-testid="now-playing-bar"] [data-testid="volume-bar"]'],
  volumeInput: ['[data-testid="volume-bar"] input[type="range"]'],
  volumeSlider: ['[data-testid="volume-bar"] [data-testid="progress-bar"]', '[data-testid="volume-bar"] [data-testid="progress-bar-background"]'],
  muteButton: ['[data-testid="volume-bar-toggle-mute-button"]', '[data-testid="volume-bar"] button'],
  queueButton: ['[data-testid="control-button-queue"]', 'button[aria-label="Queue"]'],
  // "Playing on <device>" shown when the web player is remote-controlling another Spotify Connect device.
  remoteDeviceBanner: ['[data-testid="now-playing-bar"] button[data-encore-id="textLink"] span[aria-live]'],

  // Queue panel / page -------------------------------------------------------------------------
  queueContainer: [
    '[data-testid="queue-page"]',
    'aside[aria-label="Queue"]',
    'section[aria-label="Queue"]',
    'div[aria-label="Queue"]',
    "#Desktop_PanelContainer_Id",
    '[data-testid="PanelContainer_Id"]'
  ],
  queueRows: ['[data-testid="tracklist-row"]', '[role="row"][aria-rowindex]', 'li[role="listitem"]'],
  rowTrackLink: ['a[data-testid="internal-track-link"]', 'a[href^="/track/"]', 'a[href^="/episode/"]'],
  rowArtistLinks: ['a[href^="/artist/"]', 'a[href^="/show/"]'],
  rowArtwork: ["img"],
  rowPlayButton: ['button[data-testid="play-button"]', 'button[aria-label^="Play"]'],

  // Pages -----------------------------------------------------------------------------------------
  entityPlayButton: [
    '[data-testid="action-bar-row"] [data-testid="play-button"]',
    '[data-testid="action-bar"] [data-testid="play-button"]',
    'main [data-testid="play-button"]'
  ],
  mainView: ["main", '[data-testid="main-view-container"]', "#main"],

  // Account / environment -------------------------------------------------------------------------
  loginButton: ['[data-testid="login-button"]', '[data-testid="signup-button"]'],
  upgradeButton: ['[data-testid="upgrade-button"]', 'button[aria-label="Upgrade to Premium"]', 'a[href*="/premium"][data-testid]'],
  userWidget: ['[data-testid="user-widget-link"]', '[data-testid="user-widget-name"]']
} as const satisfies Record<string, readonly string[]>;

export type SelectorName = keyof typeof selectors;

/** Selectors that are expected to be absent at times (closed panels, Premium accounts, signed-in users). */
const optional = new Set<SelectorName>([
  "queueContainer",
  "queueRows",
  "rowTrackLink",
  "rowArtistLinks",
  "rowArtwork",
  "rowPlayButton",
  "entityPlayButton",
  "loginButton",
  "upgradeButton",
  "userWidget",
  "trackArtistLinks",
  "trackArtwork",
  "likeButton",
  "progressInput",
  "volumeInput",
  "volumeSlider",
  "position",
  "duration",
  "remoteDeviceBanner"
]);

/**
 * Text fallbacks for state that has no stable attribute. English only; used when aria-checked /
 * aria-pressed / mediaSession are unavailable.
 */
export const labels = {
  pause: ["pause"],
  play: ["play"],
  unmute: ["unmute"],
  unsupported: [
    "browser doesn't support",
    "browser does not support",
    "browser isn't supported",
    "playback of protected content is not enabled",
    "enable protected content",
    "unsupported browser"
  ]
} as const;

export const SELECTOR_SET_NAMES = Object.keys(selectors) as SelectorName[];

type MissReporter = (name: SelectorName) => void;
let reportMiss: MissReporter = () => undefined;
let missGate: (name: SelectorName) => boolean = () => true;
const lastMiss = new Map<SelectorName, number>();
const MISS_REPORT_INTERVAL = 60_000;

/** Install the function that forwards selector misses to the main process. */
export function setMissReporter(reporter: MissReporter): void {
  reportMiss = reporter;
}

/**
 * Install a check that decides whether a miss is worth reporting right now. The preload only lets
 * misses through once the player bar has rendered, so page loads do not produce false alarms.
 */
export function setMissGate(gate: (name: SelectorName) => boolean): void {
  missGate = gate;
}

function missed(name: SelectorName, report: boolean): void {
  if (report && !optional.has(name)) reportMissing(name);
}

/** Reports a selector set that should have matched (also for optional sets). Rate-limited per name. */
export function reportMissing(name: SelectorName): void {
  try {
    if (!missGate(name)) return;
  } catch {
    return;
  }
  const now = Date.now();
  if (now - (lastMiss.get(name) ?? 0) < MISS_REPORT_INTERVAL) return;
  lastMiss.set(name, now);
  try {
    reportMiss(name);
  } catch {
    // Reporting must never break the caller.
  }
}

/** First element matching any selector of the set, in preference order. Never throws. */
export function find<T extends Element = HTMLElement>(name: SelectorName, root: ParentNode = document, report = true): T | null {
  for (const selector of selectors[name]) {
    try {
      const element = root.querySelector<T>(selector);
      if (element) return element;
    } catch {
      // An invalid selector must not break the observer; fall through to the next one.
    }
  }
  missed(name, report);
  return null;
}

/** All elements matching the first selector of the set that matches anything. Never throws. */
export function findAll<T extends Element = HTMLElement>(name: SelectorName, root: ParentNode = document, report = true): T[] {
  for (const selector of selectors[name]) {
    try {
      const elements = root.querySelectorAll<T>(selector);
      if (elements.length) return Array.from(elements);
    } catch {
      // See find().
    }
  }
  missed(name, report);
  return [];
}

export function isSelectorName(value: unknown): value is SelectorName {
  return typeof value === "string" && Object.hasOwn(selectors, value);
}

export function textMatches(text: string | null | undefined, candidates: readonly string[]): boolean {
  const value = (text ?? "").trim().toLowerCase();
  return !!value && candidates.some(candidate => value.includes(candidate));
}
