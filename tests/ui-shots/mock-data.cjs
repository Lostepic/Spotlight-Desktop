// Mock data for the UI screenshot harness (tests/ui-shots.cjs). Realistic but fake: nothing here talks to Spotify.
// Artwork URLs point at https://art-ui-shots.scdn.co/<seed>.svg, which the harness serves as generated SVG covers.

const ART_HOST = "https://art-ui-shots.scdn.co";
const art = seed => `${ART_HOST}/${encodeURIComponent(seed)}.svg`;
const artwork = seed => [
  { url: art(seed), width: 640, height: 640 },
  { url: art(seed), width: 300, height: 300 },
  { url: art(seed), width: 64, height: 64 }
];

/** Deterministic 22-character Spotify-like id. */
function spotifyId(seed) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let hash = 2166136261;
  let id = "";
  for (let i = 0; i < 22; i++) {
    for (const char of `${seed}:${i}`) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
    id += alphabet[hash % alphabet.length];
  }
  return id;
}

/** SVG album cover for a seed: gradient, rings and a disc, colours derived from the seed. */
function coverSvg(seed) {
  let hash = 7;
  for (const char of seed) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  const hue = hash % 360;
  const hue2 = (hue + 40 + (hash % 90)) % 360;
  const shape = hash % 3;
  const decoration =
    shape === 0
      ? `<circle cx="240" cy="240" r="150" fill="hsl(${hue2} 40% 14%)"/><circle cx="240" cy="240" r="52" fill="hsl(${hue} 80% 70%)"/><circle cx="240" cy="240" r="10" fill="#111"/>`
      : shape === 1
        ? `<rect x="80" y="80" width="320" height="320" rx="40" fill="none" stroke="hsl(${hue2} 90% 75%)" stroke-width="18"/><circle cx="330" cy="150" r="46" fill="hsl(${hue} 85% 65%)"/>`
        : `<path d="M0 360 Q120 250 240 330 T480 300 V480 H0Z" fill="hsl(${hue2} 60% 30%)"/><circle cx="160" cy="160" r="70" fill="hsl(${hue} 90% 72%)"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="480" viewBox="0 0 480 480"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="hsl(${hue} 65% 55%)"/><stop offset="1" stop-color="hsl(${hue2} 55% 22%)"/></linearGradient></defs><rect width="480" height="480" fill="url(#g)"/>${decoration}</svg>`;
}

const ARTISTS = [
  "Aurora Lane",
  "The Midnight Static",
  "Kōji & the Harbour Lights",
  "Nova Reyes",
  "Glasshouse Orchestra",
  "Saint Mercer",
  "Juniper Vale",
  "Low Tide Radio",
  "Mira Okafor",
  "Velvet Arcade"
];
const WORDS = ["Neon", "Harbour", "Golden", "Echoes", "Paper", "Satellite", "Ember", "Midnight", "Polaroid", "Velvet", "Static", "Summer", "Signal", "Lantern"];
const SECOND = ["Hearts", "Avenue", "Skies", "Lines", "Gardens", "Rain", "Weekend", "Motel", "Fever", "Drive", "Tides", "Letters", "Glow", "Dreams"];

function trackTitle(index) {
  return `${WORDS[index % WORDS.length]} ${SECOND[(index * 5 + 3) % SECOND.length]}${index % 7 === 0 ? " (Live)" : ""}`;
}

const LONG_TITLE =
  "Everything You Ever Wanted To Hear At Three In The Morning On A Rainy Tuesday (Extended Twelve-Inch Club Remix) [Remastered 2026 Deluxe Edition]";
const LONG_ARTIST = "The Extraordinarily Long-Named Philharmonic Orchestra of Greater Northern Harbour Town, Mira Okafor, Saint Mercer, Juniper Vale & Friends";
const LONG_ALBUM = "A Compilation Album Whose Name Keeps Going Well Past Any Reasonable Width (Anniversary Collector's Box Set, Volume Two)";

function queueItems(count = 120, { long = false } = {}) {
  return Array.from({ length: count }, (_value, index) => {
    const id = spotifyId(`queue-${index}`);
    return {
      id,
      uri: `spotify:track:${id}`,
      title: long && index % 3 === 0 ? `${LONG_TITLE} #${index + 1}` : trackTitle(index),
      artists: long && index % 4 === 0 ? [LONG_ARTIST] : [ARTISTS[index % ARTISTS.length], ...(index % 5 === 0 ? [ARTISTS[(index + 3) % ARTISTS.length]] : [])],
      album: `${WORDS[(index + 2) % WORDS.length]} Sessions`,
      artworkUrl: art(`album-${index % 24}`),
      durationMs: 150_000 + ((index * 37_000) % 180_000)
    };
  });
}

const ENGINE_DEVICE = { id: "engine-device-0001", name: "Spotlight Desktop", type: "Computer", active: true, volume: 72, isEngine: true };
const DEVICES = [
  ENGINE_DEVICE,
  { id: "official-desktop-01", name: "DESKTOP-PC (Spotify app)", type: "Computer", active: false, volume: 60 },
  { id: "phone-0001", name: "Alex's Pixel 9", type: "Smartphone", active: false, volume: 40 },
  { id: "speaker-kitchen", name: "Kitchen speaker", type: "Speaker", active: false, volume: 30 },
  { id: "tv-living-room", name: "Living Room TV", type: "TV", active: false, volume: 18 },
  { id: "restricted-avr", name: "Denon AVR-X2800H with a rather long device name", type: "AVR", active: false, restricted: true }
];

/** A playing snapshot (PlayerSnapshot, src/shared/playback.ts). */
function snapshot({ long = false, playing = true, track = true, device = ENGINE_DEVICE, queueCount = 120, now = Date.now() } = {}) {
  const items = queueItems(queueCount, { long });
  const current = items[3];
  const trackValue = track
    ? {
        id: current.id,
        uri: current.uri,
        title: long ? LONG_TITLE : "Golden Hour Satellites",
        artists: long ? [LONG_ARTIST] : ["Aurora Lane", "Nova Reyes"],
        album: long ? LONG_ALBUM : "Lanterns Over the Harbour",
        albumId: spotifyId("album-now"),
        artworkUrl: art("now-playing"),
        artwork: artwork("now-playing"),
        durationMs: 241_000,
        explicit: false,
        liked: true,
        kind: "track"
      }
    : null;
  return {
    provider: "connect",
    track: trackValue,
    state: track ? (playing ? "playing" : "paused") : "unknown",
    progressMs: track ? 83_000 : 0,
    progressUpdatedAt: now,
    volume: 72,
    muted: false,
    shuffle: true,
    repeat: "context",
    queue: track ? { items, currentIndex: 3 } : null,
    context: track ? { uri: `spotify:playlist:${spotifyId("ctx")}`, title: "Late Night Drive" } : null,
    device,
    audioQuality: device?.isEngine ? "AAC 256 kbps" : ""
  };
}

function mediaItem(kind, index, { long = false } = {}) {
  const id = spotifyId(`${kind}-${index}`);
  const title =
    kind === "artist"
      ? ARTISTS[index % ARTISTS.length]
      : kind === "playlist"
        ? ["Late Night Drive", "Focus Flow", "Discover Weekly", "Release Radar", "Chill Morning", "Daily Mix 1", "On Repeat", "Liked Songs"][index % 8]
        : trackTitle(index + 11);
  return {
    uri: `spotify:${kind}:${id}`,
    kind,
    title: long && index % 2 === 0 ? `${LONG_TITLE}` : title,
    subtitle:
      kind === "artist"
        ? "Artist"
        : kind === "playlist"
          ? `Playlist · ${index % 2 ? "Spotify" : "You"}`
          : `${long && index % 3 === 0 ? LONG_ARTIST : ARTISTS[(index + 2) % ARTISTS.length]}`,
    artworkUrl: art(`${kind}-${index % 18}`),
    ...(kind === "track" || kind === "episode" ? { durationMs: 180_000 + index * 4_000 } : {})
  };
}

function section(title, kind, count, options) {
  return { title, items: Array.from({ length: count }, (_v, i) => mediaItem(kind, i, options)) };
}

function homeResult(options = {}) {
  return {
    title: "Home",
    sections: [
      section("Jump back in", "playlist", 8, options),
      section("Recently played", "album", 12, options),
      section("Made for you", "playlist", 10, options),
      section("Your top artists", "artist", 10, options),
      section("New releases for you", "album", 12, options)
    ]
  };
}
function libraryResult(options = {}) {
  return {
    title: "Your Library",
    sections: [section("Playlists", "playlist", 16, options), section("Albums", "album", 20, options), section("Artists", "artist", 12, options)]
  };
}
function searchResult(query = "golden", options = {}) {
  return {
    title: `Results for “${query}”`,
    sections: [
      section("Songs", "track", 10, options),
      section("Artists", "artist", 8, options),
      section("Albums", "album", 10, options),
      section("Playlists", "playlist", 10, options),
      section("Podcasts", "show", 6, options)
    ]
  };
}

function lyrics({ long = false } = {}) {
  const words = [
    "Underneath the harbour lights we were singing",
    "Every satellite was turning gold",
    "",
    "Hold the line, the night is young and ringing",
    "Paper hearts that never will grow old",
    "We could drive until the morning finds us",
    "Neon signals fading into blue",
    long
      ? "And this particular line goes on and on and on, far longer than any lyric reasonably should, just to see whether the view wraps it nicely"
      : "Leave the city sleeping far behind us",
    "Every road I take leads back to you",
    "",
    "Oh, oh, golden hour satellites",
    "Oh, oh, carry me through the night",
    "Underneath the harbour lights",
    "Golden hour, golden hour"
  ];
  const lines = [];
  for (let repeat = 0; repeat < 3; repeat++) words.forEach((text, i) => lines.push({ timeMs: (repeat * words.length + i) * 5200, text }));
  return {
    status: "synced",
    trackKey: "mock",
    title: long ? LONG_TITLE : "Golden Hour Satellites",
    artist: long ? LONG_ARTIST : "Aurora Lane, Nova Reyes",
    lines,
    plain: lines.map(line => line.text).join("\n"),
    source: "lrclib"
  };
}

function topItems(kind, count, now) {
  return Array.from({ length: count }, (_v, i) => ({
    key: `${kind}-${i}`,
    title: kind === "artist" ? ARTISTS[i % ARTISTS.length] : trackTitle(i + 4),
    subtitle: kind === "artist" ? undefined : ARTISTS[(i + 1) % ARTISTS.length],
    uri: `spotify:${kind === "album" ? "album" : kind === "artist" ? "artist" : "track"}:${spotifyId(`${kind}-${i}`)}`,
    artworkUrl: art(`${kind}-${i % 18}`),
    plays: Math.max(1, 64 - i * 5),
    minutes: Math.max(3, 240 - i * 17),
    firstPlayedAt: now - (90 - i) * 86_400_000,
    lastPlayedAt: now - i * 3_600_000
  }));
}

function historyStats(range = "month", now = Date.now()) {
  const days = 28;
  const startDate = new Date(now - (days - 1) * 86_400_000);
  const start = `${startDate.getFullYear()}-${String(startDate.getMonth() + 1).padStart(2, "0")}-${String(startDate.getDate()).padStart(2, "0")}`;
  return {
    range,
    from: now - days * 86_400_000,
    to: now,
    generatedAt: now,
    totals: {
      plays: 1843,
      minutes: 6122,
      podcastMinutes: 340,
      tracks: 612,
      artists: 188,
      albums: 301,
      activeDays: 26,
      newTracks: 140,
      newArtists: 37,
      topDay: { date: start, minutes: 412 }
    },
    topTracks: topItems("track", 10, now),
    topTracksByMinutes: topItems("track", 10, now),
    topArtists: topItems("artist", 10, now),
    topArtistsByMinutes: topItems("artist", 10, now),
    topAlbums: topItems("album", 10, now),
    topAlbumsByMinutes: topItems("album", 10, now),
    discoveries: topItems("artist", 6, now),
    onRepeat: topItems("track", 6, now),
    heatmap: { start, startWeekday: startDate.getDay(), minutes: Array.from({ length: days }, (_v, i) => (i * 53) % 400) },
    hours: Array.from({ length: 24 }, (_v, i) => Math.round(200 * Math.max(0, Math.sin(((i - 6) / 24) * Math.PI * 2)) + 20)),
    weekdays: [620, 840, 910, 870, 990, 1200, 690],
    streaks: { current: 12, longest: 41, longestStart: start, longestEnd: start },
    years: [2026, 2025]
  };
}

function emptyHistoryStats(range = "month", now = Date.now()) {
  const stats = historyStats(range, now);
  const empty = { ...stats };
  empty.totals = { plays: 0, minutes: 0, podcastMinutes: 0, tracks: 0, artists: 0, albums: 0, activeDays: 0, newTracks: 0, newArtists: 0 };
  for (const key of ["topTracks", "topTracksByMinutes", "topArtists", "topArtistsByMinutes", "topAlbums", "topAlbumsByMinutes", "discoveries", "onRepeat"])
    empty[key] = [];
  empty.heatmap = { ...stats.heatmap, minutes: stats.heatmap.minutes.map(() => 0) };
  empty.hours = stats.hours.map(() => 0);
  empty.weekdays = stats.weekdays.map(() => 0);
  empty.streaks = { current: 0, longest: 0 };
  empty.years = [];
  return empty;
}

function spotifyTop(now = Date.now()) {
  const item = (kind, i) => ({
    uri: `spotify:${kind}:${spotifyId(`sp-${kind}-${i}`)}`,
    title: kind === "artist" ? ARTISTS[i % ARTISTS.length] : trackTitle(i + 20),
    subtitle: kind === "artist" ? undefined : ARTISTS[(i + 4) % ARTISTS.length],
    artworkUrl: art(`sp-${kind}-${i % 12}`)
  });
  return {
    state: "available",
    rangeLabel: "Last 4 weeks",
    topTracks: Array.from({ length: 10 }, (_v, i) => item("track", i)),
    topArtists: Array.from({ length: 10 }, (_v, i) => item("artist", i)),
    recent: Array.from({ length: 10 }, (_v, i) => ({ ...item("track", i + 30), playedAt: now - i * 600_000 }))
  };
}

/** SettingsSnapshot (src/shared/store/schema.ts) with defaults from src/main/application.ts. */
function settings() {
  return {
    general: { disableHardwareAcceleration: false, hideToTrayOnClose: false, showNotificationOnSongChange: false, startOnBoot: false, startMinimized: false },
    appearance: {
      customCSSEnabled: false,
      customCSSPath: null,
      zoom: 100,
      trayIconStyle: 0,
      themePreset: 0,
      compactMode: false,
      smallDisplayMode: false,
      artworkTint: true
    },
    playback: { continueWhereYouLeftOff: true, continueWhereYouLeftOffPaused: true, enableSpeakerFill: false, progressInTaskbar: false },
    engine: { enabled: true, deviceName: "Spotlight Desktop", autoActivate: true, volume: 100 },
    audio: { outputDeviceId: null },
    connect: { clientId: "0123456789abcdef0123456789abcdef", preferredDeviceId: null, autoTransfer: true, launchOfficialApp: false, hasRefreshToken: true },
    integrations: {
      companionServerEnabled: true,
      companionServerCORSWildcardEnabled: false,
      discordPresenceEnabled: true,
      discordShowPlaybackButton: true,
      discordActivityDisplay: 1,
      discordClientId: "",
      discordShowPaused: false,
      nowPlayingExportEnabled: false,
      listenBrainzEnabled: false,
      lastFmEnabled: false,
      lastFmUsername: null,
      lastFmApiKey: "",
      connectMediaKeysEnabled: false,
      pluginManagerEnabled: true,
      pluginPermissionGrants: {},
      localTelemetryEnabled: false,
      hasListenBrainzToken: false,
      hasLastFmSession: false,
      hasLastFmApiSecret: false
    },
    lyrics: { enabled: true },
    history: { enabled: true },
    sleepTimer: { fadeSeconds: 30 },
    ambient: { idleMinutes: 10 },
    shortcuts: {
      playPause: "CmdOrCtrl+Shift+Space",
      next: "CmdOrCtrl+Shift+Right",
      previous: "CmdOrCtrl+Shift+Left",
      toggleLike: "",
      volumeUp: "",
      volumeDown: "",
      volumeDelta: 10,
      shuffle: "",
      repeat: "",
      navigateBack: "",
      navigateForward: ""
    }
  };
}

function memory({ signedIn = true, engine = "ready", issue, needsConsent = false } = {}) {
  return {
    updateState: "current",
    safeStorageAvailable: true,
    companionServerAuthWindowEnabled: false,
    connectStatus: signedIn
      ? { state: "signedIn", displayName: "Alex", product: "premium", ...(issue ? { issue, message: issueMessage(issue) } : {}), needsConsent }
      : { state: "signedOut" },
    widevineStatus: { state: "ready", version: "4.10.2830.0" },
    engineStatus: { state: engine, deviceId: ENGINE_DEVICE.id, deviceName: "Spotlight Desktop" }
  };
}
function issueMessage(issue) {
  return issue === "noActiveDevice"
    ? "No device is active. Choose where to play, or press play to start on Spotlight."
    : issue === "premiumRequired"
      ? "Spotify Premium is required to control playback."
      : "Spotify is busy. Trying again shortly.";
}

const SLEEP_IDLE = { active: false, kind: null, endsAt: null, fading: false, fadeSeconds: 30 };

module.exports = {
  ART_HOST,
  art,
  coverSvg,
  spotifyId,
  queueItems,
  snapshot,
  DEVICES,
  ENGINE_DEVICE,
  homeResult,
  libraryResult,
  searchResult,
  lyrics,
  historyStats,
  emptyHistoryStats,
  spotifyTop,
  settings,
  memory,
  SLEEP_IDLE,
  LONG_TITLE,
  LONG_ARTIST
};
