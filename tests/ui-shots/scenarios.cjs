// Screens captured by the UI screenshot harness (tests/ui-shots.cjs).
//
// A screen is { name, window, sizes, state, setup, check }:
//   window  "main" | "settings"
//   sizes   size keys from SIZES (each screen is captured once per size, in a fresh window)
//   state   options for the mock backend (see makeState in tests/ui-shots.cjs)
//   setup   JavaScript (an async function body) run in the page after it loads. `u` is the helper object
//           window.__ui (see PAGE_HELPERS in tests/ui-shots.cjs): u.nav(label), u.click(sel), u.clickText(sel, text),
//           u.type(sel, value), u.key(key, init), u.waitFor(fn), u.sleep(ms), u.shiftClock(ms).
//   check   options for the layout audit (tests/ui-shots/layout-check.cjs), e.g. { minTarget: 40 }
//
// Selectors are deliberately tolerant (several alternatives): other agents are redesigning these components.

// Window content sizes in device-independent pixels. zoom simulates Windows display scaling: a 1366x768 screen at
// 125% gives the page a 1093x614 CSS viewport.
const SIZES = {
  // Main window. "min" must match the main window's minimum size in src/main/application.ts.
  "min": { width: 860, height: 560 },
  "720p": { width: 1280, height: 720 },
  "1080p": { width: 1920, height: 1080 },
  "1440p": { width: 2560, height: 1440 },
  "768p125": { width: 1366, height: 768, zoom: 1.25 },
  // Small Display.
  "echo5": { width: 960, height: 480 },
  "1024x600": { width: 1024, height: 600 },
  "800x480": { width: 800, height: 480 },
  "portrait": { width: 480, height: 800 },
  "sd-min": { width: 320, height: 360 },
  // Compact mini-player (src/main/application.ts: 430x165, minimum 390x145).
  "mini": { width: 430, height: 165 },
  "mini-min": { width: 390, height: 145 },
  // Settings window. "settings-min" must match settingsWindowPlacement in src/main/window-behavior.ts.
  "settings-min": { width: 640, height: 480 },
  "settings": { width: 800, height: 600 },
  "1280x800": { width: 1280, height: 800 }
};

const THEMES = { midnight: 0, graphite: 1, aurora: 2, daylight: 3 };

const DESKTOP = ["min", "720p", "1080p", "1440p", "768p125"];
const SMALL = ["echo5", "1024x600", "800x480", "portrait", "sd-min"];
const MINI = ["mini", "mini-min"];
const SETTINGS = ["settings-min", "settings", "1280x800"];

const nav = label => `await u.nav(${JSON.stringify(label)});`;

const main = [
  { name: "home", setup: nav("Home") + "await u.waitFor(() => document.querySelectorAll('img').length > 4);" },
  { name: "search", setup: nav("Search") + "await u.type('[aria-label=\"Search Spotify\"], input[type=search]', 'golden'); await u.sleep(700);" },
  {
    name: "search-empty",
    state: { emptyResults: true },
    setup: nav("Search") + "await u.type('[aria-label=\"Search Spotify\"], input[type=search]', 'zzqx'); await u.sleep(700);"
  },
  { name: "search-idle", setup: nav("Search") },
  { name: "library", setup: nav("Your Library") + "await u.sleep(300);" },
  { name: "stats", setup: nav("Your Stats") + "await u.sleep(600);" },
  { name: "stats-empty", state: { statsEmpty: true }, setup: nav("Your Stats") + "await u.sleep(600);" },
  { name: "now", setup: nav("Now Playing") },
  { name: "lyrics", setup: nav("Lyrics") + "await u.sleep(400);" },
  { name: "queue", setup: nav("Up Next") + "await u.sleep(300);" },
  { name: "play-on", setup: nav("Home") + "await u.click('.player-bar [aria-label^=\"Play on\"], .device-card'); await u.sleep(500);" },
  { name: "palette", setup: nav("Home") + "await u.click('[aria-label^=\"Command palette\"]'); await u.sleep(300);" },
  {
    name: "palette-query",
    setup: nav("Home") + "await u.click('[aria-label^=\"Command palette\"]'); await u.sleep(200); await u.type('.palette input', 'gol'); await u.sleep(500);"
  },
  { name: "sleep-menu", setup: nav("Home") + "await u.click('.player-bar .sleep-timer button, .player-bar [aria-label*=\"leep\"]'); await u.sleep(300);" },
  { name: "sleep-active", state: { sleepActive: true }, setup: nav("Home") },
  { name: "ambient", setup: nav("Home") + "await u.click('[aria-label=\"Ambient mode\"]'); await u.sleep(800);" },
  { name: "onboarding-1", state: { signedIn: false } },
  { name: "onboarding-2", state: { signedIn: false }, setup: "await u.clickText('.onboarding button', 'Get started'); await u.sleep(300);" },
  {
    name: "onboarding-3",
    state: { signedIn: false },
    setup:
      "await u.clickText('.onboarding button', 'Get started'); await u.sleep(200); await u.clickText('.onboarding button', 'I have my app'); await u.sleep(300);"
  },
  { name: "nothing-playing", state: { track: false }, setup: nav("Now Playing") },
  { name: "nothing-playing-home", state: { track: false }, setup: nav("Home") },
  { name: "long-now", state: { long: true }, setup: nav("Now Playing") },
  { name: "long-queue", state: { long: true }, setup: nav("Up Next") + "await u.sleep(300);" },
  { name: "long-home", state: { long: true }, setup: nav("Home") },
  {
    name: "long-search",
    state: { long: true },
    setup: nav("Search") + "await u.type('[aria-label=\"Search Spotify\"], input[type=search]', 'golden'); await u.sleep(700);"
  },
  { name: "issue-premium", state: { issue: "premiumRequired" }, setup: nav("Home") },
  { name: "issue-consent", state: { needsConsent: true }, setup: nav("Home") },
  { name: "issue-no-device", state: { issue: "noActiveDevice", device: null }, setup: nav("Home") },
  {
    name: "issue-no-device-play-on",
    state: { issue: "noActiveDevice", device: null },
    setup: nav("Home") + "await u.clickText('.device-banner button', 'Play on'); await u.sleep(500);"
  },
  { name: "sidebar-play-on", setup: nav("Home") + "await u.click('.sidebar .device-card'); await u.sleep(500);" },
  { name: "theme-menu", setup: nav("Home") + "await u.click('.titlebar .action-theme'); await u.sleep(300);" },
  {
    name: "palette-no-results",
    setup: nav("Home") + "await u.click('[aria-label^=\"Command palette\"]'); await u.sleep(200); await u.type('.palette input', 'zzzzqqq'); await u.sleep(900);"
  },
  { name: "sleep-active-menu", state: { sleepActive: true }, setup: nav("Home") + "await u.click('.player-bar .sleep-timer button'); await u.sleep(300);" }
].map(screen => ({ window: "main", sizes: DESKTOP, ...screen }));

const sd = { smallDisplay: true };
const small = [
  { name: "sd-now" },
  { name: "sd-queue", setup: "await u.click('[aria-label=\"Up Next\"]'); await u.sleep(500);" },
  { name: "sd-browse", setup: "await u.click('[aria-label=\"Browse music\"], .browse'); await u.sleep(700);" },
  {
    name: "sd-library",
    setup: "await u.click('[aria-label=\"Browse music\"], .browse'); await u.sleep(400); await u.click('[aria-label=\"Library\"]'); await u.sleep(500);"
  },
  {
    name: "sd-search",
    setup:
      "await u.click('[aria-label=\"Browse music\"], .browse'); await u.sleep(400); await u.type('[aria-label=\"Search music\"]', 'golden'); document.querySelector('form[role=search]')?.requestSubmit(); await u.sleep(600);"
  },
  { name: "sd-lyrics", setup: "await u.click('[aria-label=\"Lyrics\"]'); await u.sleep(600);" },
  { name: "sd-play-on", setup: 'await u.click(\'.small-player [aria-label="Play on"], [aria-label="Play on"]\'); await u.sleep(600);' },
  { name: "sd-sleep-menu", setup: "await u.click('.sleep-timer button, [aria-label*=\"leep\"]'); await u.sleep(300);" },
  { name: "sd-idle-clock", state: { playing: false, idleMinutes: 1 }, setup: "u.shiftClock(3 * 3600_000); await u.sleep(16_000);" },
  { name: "sd-long", state: { long: true } },
  { name: "sd-long-queue", state: { long: true }, setup: "await u.click('[aria-label=\"Up Next\"]'); await u.sleep(500);" },
  { name: "sd-empty", state: { track: false } },
  { name: "sd-more", setup: "await u.click('.titlebar .more-button'); await u.sleep(300);" },
  {
    name: "sd-theme",
    setup: "await u.click('.titlebar .more-button'); await u.sleep(300); await u.clickText('.ui-menu-item', 'Theme'); await u.sleep(400);"
  }
].map(screen => ({ window: "main", sizes: SMALL, check: { minTarget: 40 }, ...screen, state: { ...sd, ...(screen.state || {}) } }));

const mini = [{ name: "mini" }, { name: "mini-long", state: { long: true } }, { name: "mini-empty", state: { track: false } }].map(screen => ({
  window: "main",
  sizes: MINI,
  ...screen,
  state: { compact: true, ...(screen.state || {}) }
}));

const settingsTabs = [
  "Playback",
  "Appearance",
  "Audio",
  "Shortcuts",
  "Small Display",
  "Discord & scrobbling",
  "Stream Deck & OBS",
  "Lyrics & stats",
  "Spotify account",
  "General",
  "About"
];
const slug = text =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
const settings = [
  ...settingsTabs.map(tab => ({
    name: `settings-${slug(tab)}`,
    setup: `await u.nav(${JSON.stringify(tab)}); await u.sleep(300);`
  })),
  {
    name: "settings-search",
    setup:
      "await u.waitFor(() => document.querySelector('[aria-label=\"Search settings\"], input[type=search]')); await u.type('[aria-label=\"Search settings\"], input[type=search]', 'lyrics'); await u.sleep(400);"
  },
  {
    name: "settings-signed-out",
    state: { signedIn: false },
    setup: "await u.nav('Spotify account'); await u.sleep(300);"
  }
].map(screen => ({ window: "settings", sizes: SETTINGS, ...screen }));

// The shared primitives on their own (tests/ui-shots/kit/Kit.vue, window.kit opens each overlay).
const kit = [
  { name: "ui-kit" },
  { name: "ui-kit-menu", setup: "window.kit.menu(); await u.sleep(300);" },
  { name: "ui-kit-popover", setup: "window.kit.popover(); await u.sleep(300);" },
  { name: "ui-kit-modal", setup: "window.kit.modal(); await u.sleep(300);" },
  { name: "ui-kit-sheet", setup: "window.kit.sheet(); await u.sleep(400);" }
].map(screen => ({ window: "kit", sizes: ["720p", "800x480", "sd-min"], ...screen }));

const SCREENS = [...main, ...small, ...mini, ...settings, ...kit];

module.exports = { SIZES, THEMES, SCREENS };
