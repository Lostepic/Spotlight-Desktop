// Settings window: pages and the searchable catalogue of every setting row.
//
// Each <SettingRow id="..."> takes its title and description from CATALOG (one source of truth for the page and for
// search). Search matches titles, descriptions, keywords and page names; choosing a result opens the page, scrolls
// the row into view and highlights it (Settings.vue).

export type PageId = "playback" | "appearance" | "audio" | "shortcuts" | "smallDisplay" | "discord" | "streamDeck" | "lyrics" | "account" | "general" | "about";

export type PageMeta = {
  id: PageId;
  /** Sidebar label. */
  label: string;
  /** Page heading. */
  title: string;
  subtitle: string;
  /** Material Symbols icon. */
  icon: string;
  /** Icon tile colour (white glyph on top, so it works in light and dark themes). */
  tile: string;
};

export const PAGES: readonly PageMeta[] = [
  {
    id: "playback",
    label: "Playback",
    title: "Playback",
    subtitle: "Where your music plays and how Spotlight picks up.",
    icon: "play_arrow",
    tile: "linear-gradient(135deg, #ff8a3d, #e0368f)"
  },
  { id: "appearance", label: "Appearance", title: "Appearance", subtitle: "Themes, colours and interface size.", icon: "palette", tile: "#3b82f6" },
  { id: "audio", label: "Audio", title: "Audio", subtitle: "Sound quality, output device and equalizer.", icon: "graphic_eq", tile: "#10b981" },
  {
    id: "shortcuts",
    label: "Shortcuts",
    title: "Keyboard shortcuts",
    subtitle: "Control the music from anywhere on your computer.",
    icon: "keyboard",
    tile: "#8b5cf6"
  },
  {
    id: "smallDisplay",
    label: "Small Display",
    title: "Small Display & mini-player",
    subtitle: "Touch layout for small screens and the compact always-on-top player.",
    icon: "tablet",
    tile: "#f59e0b"
  },
  {
    id: "discord",
    label: "Discord & scrobbling",
    title: "Discord & scrobbling",
    subtitle: "Share what you are listening to on Discord, ListenBrainz and Last.fm.",
    icon: "forum",
    tile: "#5865f2"
  },
  {
    id: "streamDeck",
    label: "Stream Deck & OBS",
    title: "Stream Deck & OBS",
    subtitle: "Companion apps, stream overlays and plugins.",
    icon: "developer_board",
    tile: "#ef4444"
  },
  {
    id: "lyrics",
    label: "Lyrics & stats",
    title: "Lyrics & stats",
    subtitle: "Synced lyrics, listening history and the sleep timer.",
    icon: "lyrics",
    tile: "#14b8a6"
  },
  {
    id: "account",
    label: "Spotify account",
    title: "Spotify account",
    subtitle: "Your Spotify developer Client ID and sign-in.",
    icon: "account_circle",
    tile: "#1db954"
  },
  { id: "general", label: "General", title: "General", subtitle: "Startup, tray, notifications and system behaviour.", icon: "settings", tile: "#64748b" },
  { id: "about", label: "About", title: "About", subtitle: "Version, updates and licences.", icon: "info", tile: "#475569" }
];

export const pageById = (id: PageId): PageMeta => PAGES.find(page => page.id === id) ?? PAGES[0];

export type Platform = { isDarwin: boolean; isLinux: boolean; isWindows: boolean };

export type CatalogEntry = {
  id: string;
  page: PageId;
  title: string;
  description?: string;
  /** Extra search words (synonyms) that are not shown. */
  keywords?: string;
  /** Only listed on some platforms. */
  when?: (platform: Platform) => boolean;
};

const notMac = (platform: Platform) => !platform.isDarwin;
const linux = (platform: Platform) => platform.isLinux;

export const CATALOG: readonly CatalogEntry[] = [
  // Playback
  {
    id: "engineEnabled",
    page: "playback",
    title: "Use the built-in player",
    description: "Spotlight plays music itself as a Spotify Connect device (Premium required).",
    keywords: "engine web playback sdk connect device premium"
  },
  { id: "engineDeviceName", page: "playback", title: "Device name", description: "How Spotlight appears in Spotify's device list.", keywords: "name rename" },
  {
    id: "engineAutoActivate",
    page: "playback",
    title: "Play here when nothing is playing",
    description: "Press play with no active device and the built-in player starts.",
    keywords: "auto activate take over"
  },
  {
    id: "devices",
    page: "playback",
    title: "Devices",
    description: "Play on another device, or star one to make it the default.",
    keywords: "default device speaker phone transfer play on connect official app"
  },
  {
    id: "connectAutoTransfer",
    page: "playback",
    title: "Start playback automatically",
    description: "When nothing is playing anywhere, Play sends playback to your default device.",
    keywords: "auto transfer"
  },
  {
    id: "connectLaunchOfficialApp",
    page: "playback",
    title: "Open the Spotify app automatically",
    description: "With the built-in player off, start the official app when no device is available.",
    keywords: "launch official app"
  },
  {
    id: "connectMediaKeysEnabled",
    page: "playback",
    title: "Media keys for other devices",
    description: "Let media keys control a phone or speaker. Leave off while the official app runs here.",
    keywords: "keyboard play pause hardware keys"
  },
  {
    id: "continueWhereYouLeftOff",
    page: "playback",
    title: "Continue where you left off",
    description: "Reopen the last track and playlist when Spotlight starts.",
    keywords: "resume session restore"
  },
  {
    id: "continueWhereYouLeftOffPaused",
    page: "playback",
    title: "Start paused",
    description: "Restore the track without starting playback.",
    keywords: "resume paused"
  },
  {
    id: "progressInTaskbar",
    page: "playback",
    title: "Track progress on the taskbar",
    description: "See playback progress without bringing the window forward.",
    keywords: "taskbar progress bar dock"
  },

  // Appearance
  {
    id: "themePreset",
    page: "appearance",
    title: "Theme",
    description: "Colours for the player, mini-player and Small Display.",
    keywords: "dark light colour color midnight graphite aurora daylight"
  },
  {
    id: "artworkTint",
    page: "appearance",
    title: "Tint with album artwork",
    description: "Blend colours from the current artwork into the accent and background.",
    keywords: "colour color dynamic"
  },
  {
    id: "zoom",
    page: "appearance",
    title: "Interface scale",
    description: "Make everything in the player window larger or smaller.",
    keywords: "zoom size scale text"
  },
  {
    id: "customCSSEnabled",
    page: "appearance",
    title: "Custom CSS",
    description: "Apply your own stylesheet to the player window.",
    keywords: "stylesheet theme css"
  },
  { id: "customCSSPath", page: "appearance", title: "Stylesheet file", description: "A .css file on this computer." },
  { id: "trayIconStyle", page: "appearance", title: "Tray icon style", description: "Match the icon to your panel.", when: linux },

  // Audio
  {
    id: "audioQuality",
    page: "audio",
    title: "Sound quality",
    description: "The built-in player streams up to 256 kbps AAC. Play on the official app for lossless.",
    keywords: "bitrate lossless flac hifi quality kbps aac"
  },
  {
    id: "audioOutput",
    page: "audio",
    title: "Output device",
    description: "Choose the speaker for Spotlight Desktop in the Windows volume mixer.",
    keywords: "speaker headphones output sound device mixer"
  },
  {
    id: "enableSpeakerFill",
    page: "audio",
    title: "Speaker fill",
    description: "A wider channel mix for multi-speaker setups (built-in player).",
    keywords: "surround stereo channels"
  },
  { id: "equalizer", page: "audio", title: "Equalizer", description: "Use a system-wide equalizer such as Equalizer APO.", keywords: "eq bass treble" },

  // Shortcuts
  { id: "shortcutPlayPause", page: "shortcuts", title: "Play / pause", keywords: "keybind hotkey global" },
  { id: "shortcutNext", page: "shortcuts", title: "Next track", keywords: "keybind hotkey skip" },
  { id: "shortcutPrevious", page: "shortcuts", title: "Previous track", keywords: "keybind hotkey back" },
  { id: "shortcutToggleLike", page: "shortcuts", title: "Like / unlike", keywords: "keybind hotkey heart save" },
  { id: "shortcutShuffle", page: "shortcuts", title: "Shuffle", keywords: "keybind hotkey" },
  { id: "shortcutRepeat", page: "shortcuts", title: "Repeat", keywords: "keybind hotkey loop" },
  { id: "shortcutVolumeUp", page: "shortcuts", title: "Volume up", keywords: "keybind hotkey louder" },
  { id: "shortcutVolumeDown", page: "shortcuts", title: "Volume down", keywords: "keybind hotkey quieter" },
  { id: "shortcutNavigateBack", page: "shortcuts", title: "Navigate back", keywords: "keybind hotkey history" },
  { id: "shortcutNavigateForward", page: "shortcuts", title: "Navigate forward", keywords: "keybind hotkey history" },
  {
    id: "shortcutsVolumeDelta",
    page: "shortcuts",
    title: "Volume step",
    description: "How much the volume shortcuts and companion controls change the volume.",
    keywords: "volume increment"
  },
  {
    id: "commandPalette",
    page: "shortcuts",
    title: "Command palette",
    description: "Search and run commands in the player window.",
    keywords: "ctrl k cmd k palette"
  },

  // Small Display
  {
    id: "smallDisplayMode",
    page: "smallDisplay",
    title: "Small Display mode",
    description: "A touch layout for Echo Show, spacedesk and small secondary screens.",
    keywords: "touch tablet echo show spacedesk kiosk"
  },
  {
    id: "compactMode",
    page: "smallDisplay",
    title: "Compact mini-player",
    description: "A small always-on-top player with the current track and controls.",
    keywords: "mini player always on top compact"
  },
  {
    id: "ambientIdleMinutes",
    page: "smallDisplay",
    title: "Clock after inactivity",
    description: "Show a clock with the last artwork when nothing has played for a while.",
    keywords: "ambient idle clock screensaver"
  },

  // Discord & scrobbling
  {
    id: "discordPresenceEnabled",
    page: "discord",
    title: "Discord rich presence",
    description: "Show the song you are playing on your Discord profile.",
    keywords: "status activity"
  },
  {
    id: "discordShowPlaybackButton",
    page: "discord",
    title: "Open in Spotify button",
    description: "Include a button that opens the song in Spotify.",
    keywords: "discord button"
  },
  {
    id: "discordActivityDisplay",
    page: "discord",
    title: "Activity headline",
    description: "What Discord shows as the activity name.",
    keywords: "discord title name"
  },
  {
    id: "discordShowPaused",
    page: "discord",
    title: "Keep presence while paused",
    description: "Show the song as paused instead of clearing your activity.",
    keywords: "discord pause"
  },
  {
    id: "discordClientId",
    page: "discord",
    title: "Discord application ID",
    description: "Optional: use your own Discord application for the name and artwork.",
    keywords: "discord client id developer portal"
  },
  {
    id: "discordTest",
    page: "discord",
    title: "Test presence",
    description: "Show a sample activity on your Discord profile for 10 seconds.",
    keywords: "discord preview"
  },
  {
    id: "listenBrainzEnabled",
    page: "discord",
    title: "ListenBrainz scrobbling",
    description: "Send playing-now and completed listens.",
    keywords: "scrobble listenbrainz"
  },
  {
    id: "listenBrainzToken",
    page: "discord",
    title: "ListenBrainz user token",
    description: "Encrypted by your operating system on this device.",
    keywords: "token scrobble"
  },
  {
    id: "lastFmEnabled",
    page: "discord",
    title: "Last.fm scrobbling",
    description: "Scrobble to Last.fm with your own Last.fm API account.",
    keywords: "scrobble lastfm last fm"
  },
  {
    id: "lastFmCredentials",
    page: "discord",
    title: "Last.fm API account",
    description: "API key and shared secret from your Last.fm API account.",
    keywords: "lastfm api key secret"
  },
  {
    id: "lastFmAccount",
    page: "discord",
    title: "Last.fm account",
    description: "Connect the Last.fm profile that receives scrobbles.",
    keywords: "lastfm sign in"
  },

  // Stream Deck & OBS
  {
    id: "companionServerEnabled",
    page: "streamDeck",
    title: "Companion server",
    description: "A local API on 127.0.0.1:9873 for Stream Deck, companion apps and plugins.",
    keywords: "stream deck api companion server local"
  },
  {
    id: "companionServerAuthWindowEnabled",
    page: "streamDeck",
    title: "Pair a Stream Deck or companion",
    description: "Open pairing for five minutes, then start authorization from the companion.",
    keywords: "pair pairing authorize stream deck"
  },
  {
    id: "companionServerCORSWildcardEnabled",
    page: "streamDeck",
    title: "Allow browser communication",
    description: "Any website you visit could talk to the companion server. Only turn on if you need it.",
    keywords: "cors browser web"
  },
  {
    id: "companions",
    page: "streamDeck",
    title: "Paired companions",
    description: "Apps that can control Spotlight.",
    keywords: "authorized stream deck revoke"
  },
  {
    id: "nowPlayingExportEnabled",
    page: "streamDeck",
    title: "Now-playing export for OBS",
    description: "Write now-playing.json and now-playing.txt for OBS text sources and automation.",
    keywords: "obs stream overlay text file json"
  },
  {
    id: "pluginManagerEnabled",
    page: "streamDeck",
    title: "Plugin manager",
    description: "Load declarative plugins after you approve what they may do. No Node code is ever loaded.",
    keywords: "plugins extensions permissions"
  },

  // Lyrics & stats
  {
    id: "lyricsEnabled",
    page: "lyrics",
    title: "Synced lyrics",
    description: "Find lyrics on lrclib.net (sends the song title, artist, album and length).",
    keywords: "lrclib karaoke words"
  },
  {
    id: "historyEnabled",
    page: "lyrics",
    title: "Record listening history",
    description: "Powers Your Stats and the recap. Nothing leaves this computer.",
    keywords: "stats history recap wrapped"
  },
  {
    id: "history",
    page: "lyrics",
    title: "Listening history",
    description: "Export or clear the plays recorded on this computer.",
    keywords: "export csv json clear delete"
  },
  {
    id: "sleepTimerFadeSeconds",
    page: "lyrics",
    title: "Sleep timer fade-out",
    description: "The volume fades out over this time before the sleep timer pauses.",
    keywords: "sleep timer fade bedtime"
  },

  // Spotify account
  {
    id: "connectAccount",
    page: "account",
    title: "Spotify account",
    description: "Sign in, sign in again or disconnect.",
    keywords: "login sign in sign out disconnect premium consent"
  },
  {
    id: "connectClientId",
    page: "account",
    title: "Spotify Client ID",
    description: "From your Spotify developer app. It is not a secret.",
    keywords: "client id developer dashboard"
  },
  {
    id: "redirectUri",
    page: "account",
    title: "Redirect URI",
    description: "Add this exact address to your Spotify developer app.",
    keywords: "redirect uri callback loopback"
  },

  // General
  {
    id: "startOnBoot",
    page: "general",
    title: "Start with your computer",
    description: "Open Spotlight when you sign in.",
    keywords: "startup boot login autostart"
  },
  {
    id: "startMinimized",
    page: "general",
    title: "Start minimized",
    description: "Launch quietly without opening the player window.",
    keywords: "startup hidden tray"
  },
  {
    id: "hideToTrayOnClose",
    page: "general",
    title: "Keep playing in the tray",
    description: "Closing the window keeps your music running in the background.",
    keywords: "tray close background",
    when: notMac
  },
  {
    id: "showNotificationOnSongChange",
    page: "general",
    title: "Now playing notifications",
    description: "Show a desktop notification when the song changes.",
    keywords: "toast notification"
  },
  {
    id: "disableHardwareAcceleration",
    page: "general",
    title: "Disable hardware acceleration",
    description: "Use software rendering if you see graphics problems. May reduce performance.",
    keywords: "gpu graphics rendering"
  },
  {
    id: "localTelemetryEnabled",
    page: "general",
    title: "Local performance counters",
    description: "Store aggregate startup and playback counters on this device. Nothing is sent.",
    keywords: "telemetry privacy diagnostics"
  },

  // About
  { id: "updates", page: "about", title: "Software updates", description: "Check for and install new versions.", keywords: "update version upgrade release" },
  { id: "version", page: "about", title: "Version", keywords: "about build commit branch licence license" },
  {
    id: "supportLogs",
    page: "about",
    title: "Logs folder",
    description: "Open the folder with Spotlight's log files.",
    keywords: "log logs troubleshoot support folder"
  },
  {
    id: "supportDiagnostics",
    page: "about",
    title: "Export diagnostics",
    description: "Save a redacted report (versions, player status, settings without secrets) to attach to a bug report.",
    keywords: "diagnostics report bug support export redacted"
  },
  {
    id: "supportReset",
    page: "about",
    title: "Reset all data",
    description: "Sign out, restore every setting to its default and delete the listening history on this computer. You are asked to confirm first.",
    keywords: "reset erase wipe delete factory clear uninstall"
  }
];

const byId = new Map(CATALOG.map(entry => [entry.id, entry]));
export const catalogEntry = (id: string): CatalogEntry | undefined => byId.get(id);

export type SearchGroup = { page: PageMeta; entries: CatalogEntry[] };

const normalize = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9.]+/g, " ")
    .trim();

/** Every setting whose title, description, keywords or page name contain all words of the query, grouped by page. */
export function searchSettings(query: string, platform: Platform): SearchGroup[] {
  const words = normalize(query).split(" ").filter(Boolean);
  if (!words.length) return [];
  const scored: Array<{ entry: CatalogEntry; score: number }> = [];
  for (const entry of CATALOG) {
    if (entry.when && !entry.when(platform)) continue;
    const page = pageById(entry.page);
    const title = normalize(entry.title);
    const haystack = `${title} ${normalize(entry.description ?? "")} ${normalize(entry.keywords ?? "")} ${normalize(page.label)}`;
    if (!words.every(word => haystack.includes(word))) continue;
    const score = words.reduce((total, word) => total + (title.startsWith(word) ? 4 : title.includes(word) ? 2 : 0), 0);
    scored.push({ entry, score });
  }
  scored.sort((a, b) => b.score - a.score);
  const groups: SearchGroup[] = [];
  for (const { entry } of scored) {
    let group = groups.find(item => item.page.id === entry.page);
    if (!group) groups.push((group = { page: pageById(entry.page), entries: [] }));
    group.entries.push(entry);
  }
  return groups;
}

/** Colours for the theme preview tiles (mirrors src/assets/themes.css). */
export const THEME_PREVIEWS: Record<number, { bg: string; elevated: string; text: string; muted: string; accent: string }> = {
  0: { bg: "#0b0d14", elevated: "#131622", text: "#f3f4f8", muted: "#858a9b", accent: "#ffb547" },
  1: { bg: "#000000", elevated: "#111112", text: "#f2f2f2", muted: "#7d7d82", accent: "#e9e9ec" },
  2: { bg: "#061317", elevated: "#0c1f25", text: "#eefaf8", muted: "#779591", accent: "#5eead4" },
  3: { bg: "#f5f3ef", elevated: "#ffffff", text: "#17151c", muted: "#686370", accent: "#b23a0a" }
};
