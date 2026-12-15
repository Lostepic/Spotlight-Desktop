// Unit tests for the power-user features: command palette ranking, quick actions, sleep timer and
// ambient helpers (src/shared/palette.ts), the sleep timer (src/main/sleep-timer.ts) and playlist
// tools (src/main/playlist-tools.ts). Runs in Node without a build: node tests/power.cjs
const assert = require("node:assert/strict");
const path = require("node:path");
const vm = require("node:vm");
const esbuild = require("esbuild");

// Values come from a vm context (other realm), so compare structure without prototypes.
const same = (actual, expected, message) => assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected, message);

async function load(relative, extraRequire = {}) {
  const { outputFiles } = await esbuild.build({
    entryPoints: [path.join(__dirname, "../src", relative)],
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false,
    external: ["electron", "electron-log", "conf"]
  });
  const module = { exports: {} };
  const handlers = { on: new Map(), handle: new Map() };
  vm.runInNewContext(outputFiles[0].text, {
    module,
    exports: module.exports,
    console,
    Buffer,
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    require: name => {
      if (name in extraRequire) return extraRequire[name];
      if (name === "electron")
        return {
          app: { getVersion: () => "test" },
          safeStorage: {},
          net: {},
          shell: {},
          ipcMain: { on: (channel, fn) => handlers.on.set(channel, fn), handle: (channel, fn) => handlers.handle.set(channel, fn) }
        };
      if (name === "electron-log") return { warn() {}, info() {}, error() {} };
      return require(name);
    }
  });
  return { ...module.exports, handlers };
}

(async () => {
  const palette = await load("shared/palette.ts");
  const {
    fuzzyScore,
    rankPaletteEntries,
    buildPaletteCommands,
    quickActions,
    searchResultEntries,
    playlistEntries,
    parseSleepTimerRequest,
    normalizeFadeSeconds,
    fadeVolume,
    formatCountdown,
    idleClockDue,
    normalizeIdleMinutes,
    ambientPalette,
    isPaletteShortcut
  } = palette;

  // ---- fuzzy matching ----
  assert.equal(fuzzyScore("xyz", "Next song"), null);
  assert.ok(fuzzyScore("nxt", "Next song") > 0);
  assert.ok(fuzzyScore("next", "Next song") > fuzzyScore("next", "Turn shuffle on next"));
  assert.ok(fuzzyScore("ns", "Next song") > fuzzyScore("ns", "Turn shuffle on"), "word starts win");
  assert.ok(fuzzyScore("beyonce", "Beyoncé") !== null, "accents are ignored");
  assert.equal(fuzzyScore("", "anything"), 0);

  const paletteContext = {
    mode: "connect",
    ready: true,
    playing: true,
    liked: false,
    shuffle: false,
    repeat: "off",
    muted: false,
    volume: 50,
    smallDisplay: false,
    compact: false,
    sleepTimerActive: false,
    playlistTools: true,
    hostActions: ["openAmbient", "switchMode"],
    themes: []
  };
  const commands = buildPaletteCommands(paletteContext);
  const ids = commands.map(entry => entry.id);
  for (const id of [
    "playPause",
    "next",
    "previous",
    "toggleLike",
    "toggleShuffle",
    "cycleRepeat",
    "volumeUp",
    "volumeDown",
    "mute",
    "pickPlaylist",
    "sleep15",
    "sleep90",
    "sleepEndOfTrack",
    "openSettings",
    "toggleSmallDisplay",
    "toggleCompact",
    "chooseTheme",
    "openAmbient",
    "switchMode"
  ]) {
    assert.ok(ids.includes(id), `missing ${id}`);
  }
  assert.ok(!ids.includes("sleepCancel"));
  assert.ok(!ids.includes("openLyrics"), "host actions are only offered when the host supports them");
  assert.equal(new Set(ids).size, ids.length, "ids are unique");
  assert.equal(commands.find(entry => entry.id === "playPause").title, "Pause");
  assert.equal(commands.find(entry => entry.id === "switchMode").title, "Switch to built-in player");
  const notReady = buildPaletteCommands({
    ...paletteContext,
    ready: false,
    sleepTimerActive: true,
    smallDisplay: true,
    themes: [{ id: 2, name: "Aurora" }]
  }).map(entry => entry.id);
  assert.ok(!notReady.includes("toggleLike") && !notReady.includes("pickPlaylist"));
  assert.ok(notReady.includes("sleepCancel") && notReady.includes("theme2") && !notReady.includes("toggleCompact"));

  assert.equal(rankPaletteEntries("", commands, 3).length, 3);
  assert.equal(rankPaletteEntries("next", commands)[0].id, "next");
  assert.equal(rankPaletteEntries("sleep 30", commands)[0].id, "sleep30");
  assert.equal(rankPaletteEntries("settings", commands)[0].id, "openSettings");
  assert.equal(rankPaletteEntries("heart", commands)[0].id, "toggleLike", "keywords match");
  assert.equal(rankPaletteEntries("screensaver", commands)[0].id, "openAmbient");
  same(rankPaletteEntries("qqqq", commands), []);

  // ---- quick actions ----
  same(quickActions("1:30", { ready: true })[0].action, { kind: "player", command: { type: "seekTo", positionMs: 90000 } });
  same(quickActions("go to 2:05", { ready: true })[0].action.command, { type: "seekTo", positionMs: 125000 });
  assert.equal(quickActions("1:30", { ready: false }).length, 0);
  assert.equal(quickActions("1:75", { ready: true }).length, 0);
  same(quickActions("vol 40", { ready: true })[0].action.command, { type: "setVolume", volume: 40 });
  same(quickActions("75%", { ready: true })[0].action.command, { type: "setVolume", volume: 75 });
  assert.equal(quickActions("vol 140", { ready: true }).length, 0);
  same(quickActions("sleep 20", { ready: true })[0].action, { kind: "sleepTimer", request: { kind: "minutes", minutes: 20 } });
  same(quickActions("sleep in 5 min", { ready: true })[0].action.request, { kind: "minutes", minutes: 5 });
  assert.equal(quickActions("sleep 0", { ready: true }).length, 0);
  assert.equal(quickActions("hello", { ready: true }).length, 0);

  // ---- search results ----
  const id = n => String(n).padStart(22, "a");
  const result = {
    title: "Search",
    sections: [
      {
        title: "Songs",
        items: [1, 2, 3, 4, 5, 6].map(n => ({
          uri: `spotify:track:${id(n)}`,
          kind: "track",
          title: `Song ${n}`,
          subtitle: "Artist",
          artworkUrl: "https://i.scdn.co/x"
        }))
      },
      { title: "Artists", items: [{ uri: `spotify:artist:${id(7)}`, kind: "artist", title: "Artist" }] },
      { title: "Albums", items: [{ uri: `spotify:album:${id(8)}`, kind: "album", title: "Album", artworkUrl: "http://insecure" }] },
      {
        title: "Playlists",
        items: [
          { uri: `spotify:playlist:${id(9)}`, kind: "playlist", title: "List" },
          { uri: "javascript:alert(1)", kind: "playlist", title: "Bad" }
        ]
      },
      { title: "Dupes", items: [{ uri: `spotify:track:${id(1)}`, kind: "track", title: "Song 1 again" }] }
    ]
  };
  const entries = searchResultEntries(result, 8);
  assert.equal(entries.length, 8);
  same(
    entries.map(entry => entry.title),
    ["Song 1", "Song 2", "Song 3", "Song 4", "Artist", "Album", "List", "Song 5"]
  );
  assert.equal(entries[0].action.kind, "playUri");
  assert.equal(entries[0].subtitle, "Song • Artist");
  assert.equal(entries[5].artworkUrl, undefined, "non-https artwork is dropped");
  assert.ok(entries.every(entry => !entry.action.uri.startsWith("javascript")));
  same(searchResultEntries(null), []);
  same(
    playlistEntries([
      { uri: `spotify:playlist:${id(9)}`, kind: "playlist", title: "Mine" },
      { uri: `spotify:album:${id(8)}`, kind: "album", title: "Not a playlist" }
    ]).map(entry => entry.action),
    [{ kind: "addToPlaylist", playlistUri: `spotify:playlist:${id(9)}`, title: "Mine" }]
  );

  // ---- shortcut ----
  const key = (overrides = {}) => ({ key: "k", ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...overrides });
  assert.ok(isPaletteShortcut(key({ ctrlKey: true }), false));
  assert.ok(isPaletteShortcut(key({ key: "K", ctrlKey: true }), false));
  assert.ok(!isPaletteShortcut(key({ metaKey: true }), false));
  assert.ok(isPaletteShortcut(key({ metaKey: true }), true));
  assert.ok(!isPaletteShortcut(key({ ctrlKey: true, shiftKey: true }), false));
  assert.ok(!isPaletteShortcut(key({ ctrlKey: true, key: "j" }), false));

  // ---- sleep timer helpers ----
  same(parseSleepTimerRequest({ kind: "minutes", minutes: 30 }), { kind: "minutes", minutes: 30 });
  same(parseSleepTimerRequest({ kind: "endOfTrack", extra: 1 }), { kind: "endOfTrack" });
  for (const bad of [
    null,
    [],
    "x",
    { kind: "minutes", minutes: 0 },
    { kind: "minutes", minutes: 1.5 },
    { kind: "minutes", minutes: 721 },
    { kind: "minutes", minutes: "30" },
    { kind: "hours", minutes: 1 }
  ]) {
    assert.equal(parseSleepTimerRequest(bad), null, JSON.stringify(bad));
  }
  assert.equal(normalizeFadeSeconds(undefined), 30);
  assert.equal(normalizeFadeSeconds(-5), 0);
  assert.equal(normalizeFadeSeconds(500), 120);
  assert.equal(normalizeFadeSeconds(12.6), 13);
  assert.equal(fadeVolume(80, 60_000, 30_000), 80);
  assert.equal(fadeVolume(80, 30_000, 30_000), 80);
  assert.equal(fadeVolume(80, 0, 30_000), 0);
  assert.equal(fadeVolume(80, -10, 30_000), 0);
  const mid = fadeVolume(80, 15_000, 30_000);
  assert.ok(mid > 0 && mid < 40, `eased fade ${mid}`);
  let last = 81;
  for (let remaining = 30_000; remaining >= 0; remaining -= 1000) {
    const volume = fadeVolume(80, remaining, 30_000);
    assert.ok(volume <= last, "fade never gets louder");
    last = volume;
  }
  assert.equal(fadeVolume(80, 1000, 0), 80, "no fade when fadeSeconds is 0");
  assert.equal(formatCountdown(0), "0:00");
  assert.equal(formatCountdown(61_001), "1:02");
  assert.equal(formatCountdown(3_600_000), "1:00:00");

  // ---- ambient helpers ----
  assert.equal(normalizeIdleMinutes(undefined), 10);
  assert.equal(normalizeIdleMinutes(0), 0);
  assert.equal(normalizeIdleMinutes(1000), 240);
  assert.equal(idleClockDue({ playing: true, pausedSince: 0, idleMinutes: 1, now: 10 * 60_000 }), false);
  assert.equal(idleClockDue({ playing: false, pausedSince: null, idleMinutes: 1, now: 10 * 60_000 }), false);
  assert.equal(idleClockDue({ playing: false, pausedSince: 0, idleMinutes: 0, now: 10 * 60_000 }), false);
  assert.equal(idleClockDue({ playing: false, pausedSince: 0, idleMinutes: 5, now: 4 * 60_000 }), false);
  assert.equal(idleClockDue({ playing: false, pausedSince: 0, idleMinutes: 5, now: 5 * 60_000 }), true);
  assert.equal(ambientPalette(null), null);
  const colours = ambientPalette([200, 40, 40]);
  assert.equal(colours.length, 3);
  assert.ok(
    colours.every(colour => /^hsl\(\d+ \d+% \d+%\)$/.test(colour)),
    colours.join()
  );
  assert.match(ambientPalette([128, 128, 128])[0], /^hsl\(0 0% /, "greyscale stays neutral");
  assert.match(ambientPalette([200, 40, 40], true)[0], / 78%\)$/, "light themes get light washes");

  // ---- SleepTimer ----
  let clock = 1_000_000;
  let snapshot;
  const sent = [];
  const timeouts = [];
  const intervals = new Set();
  const { SleepTimer, END_OF_TRACK_MARGIN_MS, registerSleepTimerIpc, handlers: timerHandlers } = await load("main/sleep-timer.ts");
  const track = (uri, durationMs = 200_000) => ({ id: uri.slice(-22), uri, title: "Song", artists: [], album: "", artwork: [], durationMs });
  const makeSnapshot = overrides => ({
    provider: "web",
    track: track(`spotify:track:${id(1)}`),
    state: "playing",
    progressMs: 0,
    progressUpdatedAt: clock,
    volume: 70,
    muted: false,
    shuffle: false,
    repeat: "off",
    queue: null,
    ...overrides
  });
  const makeTimer = (fade = 30) =>
    new SleepTimer({
      getState: () => snapshot,
      execute: async command => {
        sent.push(command);
        if (command.type === "setVolume") snapshot = { ...snapshot, volume: command.volume };
        if (command.type === "pause") snapshot = { ...snapshot, state: "paused" };
      },
      fadeSeconds: () => fade,
      now: () => clock,
      setInterval: fn => {
        const handle = { fn };
        intervals.add(handle);
        return handle;
      },
      clearInterval: handle => intervals.delete(handle),
      setTimeout: (fn, ms) => timeouts.push({ fn, ms })
    });
  const advance = (ms, timer) => {
    for (let step = 0; step < ms; step += 500) {
      clock += 500;
      timer.tick();
    }
  };
  const flush = () => new Promise(resolve => setImmediate(resolve));

  // Minutes: no change until the fade window, eased fade, pause, then restore.
  snapshot = makeSnapshot();
  const timer = makeTimer();
  const statuses = [];
  timer.on("status", status => statuses.push(status));
  assert.equal(timer.start({ kind: "minutes", minutes: 1 }), true);
  assert.equal(intervals.size, 1);
  same(statuses.at(-1), { active: true, kind: "minutes", endsAt: clock + 60_000, fading: false, fadeSeconds: 30 });
  advance(29_000, timer);
  await flush();
  assert.equal(sent.length, 0, "no commands before the fade");
  advance(2_000, timer);
  await flush();
  assert.equal(statuses.at(-1).fading, true);
  advance(28_000, timer);
  await flush();
  const fadeSteps = sent.filter(command => command.type === "setVolume").map(command => command.volume);
  assert.ok(fadeSteps.length >= 10 && fadeSteps.length <= 30, `web steps about once a second (${fadeSteps.length})`);
  assert.ok(
    fadeSteps.every((value, index) => index === 0 || value <= fadeSteps[index - 1]),
    "monotonic fade"
  );
  assert.ok(fadeSteps.at(-1) < 10);
  advance(1_500, timer);
  await flush();
  assert.equal(sent.at(-1).type, "pause");
  assert.equal(statuses.at(-1).active, false);
  assert.equal(intervals.size, 0, "interval cleared");
  assert.equal(timeouts.length, 1);
  timeouts.shift().fn();
  await flush();
  same(sent.at(-1), { type: "setVolume", volume: 70 }, "volume restored after the pause");

  // Cancel during the fade restores the volume right away.
  sent.length = 0;
  snapshot = makeSnapshot({ volume: 60 });
  const cancelTimer = makeTimer(10);
  cancelTimer.start({ kind: "minutes", minutes: 1 });
  advance(55_000, cancelTimer);
  await flush();
  assert.ok(sent.some(command => command.type === "setVolume" && command.volume < 60));
  cancelTimer.cancel();
  await flush();
  same(sent.at(-1), { type: "setVolume", volume: 60 });
  assert.equal(cancelTimer.status.active, false);
  assert.equal(intervals.size, 0);

  // Connect mode steps the volume less often (Web API calls).
  sent.length = 0;
  snapshot = makeSnapshot({ provider: "connect", volume: 90 });
  const connectTimer = makeTimer(30);
  connectTimer.start({ kind: "minutes", minutes: 1 });
  advance(59_000, connectTimer);
  await flush();
  const connectSteps = sent.filter(command => command.type === "setVolume").length;
  assert.ok(connectSteps >= 8 && connectSteps <= 13, `connect steps every 2.5 s (${connectSteps})`);
  connectTimer.cancel();

  // A mode switch during the fade continues on the new provider from its own volume.
  sent.length = 0;
  snapshot = makeSnapshot({ provider: "web", volume: 80 });
  const switchTimer = makeTimer(30);
  switchTimer.start({ kind: "minutes", minutes: 1 });
  advance(40_000, switchTimer);
  snapshot = makeSnapshot({ provider: "connect", volume: 50, progressUpdatedAt: clock });
  advance(19_500, switchTimer);
  await flush();
  const afterSwitch = sent.filter(command => command.type === "setVolume").map(command => command.volume);
  assert.ok(afterSwitch.some(volume => volume <= 50 && volume > 0));
  advance(1_000, switchTimer);
  await flush();
  assert.equal(sent.filter(command => command.type === "pause").length, 1);
  timeouts.shift().fn();
  await flush();
  same(sent.at(-1), { type: "setVolume", volume: 50 }, "restores the provider that faded");

  // The PlaybackManager stop hook hands the faded volume back to the provider that is stopping.
  sent.length = 0;
  snapshot = makeSnapshot({ provider: "web", volume: 70 });
  const releaseTimer = makeTimer(30);
  releaseTimer.start({ kind: "minutes", minutes: 1 });
  advance(45_000, releaseTimer);
  await flush();
  assert.ok(snapshot.volume < 70, "fading");
  const released = [];
  assert.equal(
    releaseTimer.releaseProvider("connect", async command => released.push(command)),
    null,
    "other provider: nothing to restore"
  );
  await releaseTimer.releaseProvider("web", async command => released.push(command));
  same(released, [{ type: "setVolume", volume: 70 }], "old provider restored before it stops");
  assert.equal(releaseTimer.status.fading, false);
  assert.equal(releaseTimer.status.active, true, "the timer keeps running");
  assert.equal(
    releaseTimer.releaseProvider("web", async command => released.push(command)),
    null,
    "only once"
  );
  releaseTimer.cancel();

  // Quitting inside the restore delay runs the pending restore right away.
  sent.length = 0;
  timeouts.length = 0;
  snapshot = makeSnapshot({ provider: "connect", volume: 60 });
  const quitTimer = makeTimer(10);
  quitTimer.start({ kind: "minutes", minutes: 1 });
  advance(61_000, quitTimer);
  await flush();
  assert.equal(sent.filter(command => command.type === "pause").length, 1);
  assert.equal(timeouts.length, 1, "restore scheduled");
  const onQuit = [];
  await quitTimer.releaseProvider("connect", async command => onQuit.push(command));
  same(onQuit, [{ type: "setVolume", volume: 60 }]);
  timeouts.length = 0;

  // User pauses during the fade: finish quietly and restore.
  sent.length = 0;
  snapshot = makeSnapshot({ volume: 40 });
  const pausedTimer = makeTimer(30);
  pausedTimer.start({ kind: "minutes", minutes: 1 });
  advance(45_000, pausedTimer);
  snapshot = { ...snapshot, state: "paused" };
  advance(500, pausedTimer);
  await flush();
  assert.equal(pausedTimer.status.active, false);
  same(sent.at(-1), { type: "setVolume", volume: 40 });
  assert.ok(!sent.some(command => command.type === "pause"));

  // End of track: needs a song, fades in its last seconds, pauses just before the end.
  sent.length = 0;
  snapshot = makeSnapshot({ track: null });
  const endTimer = makeTimer(10);
  assert.equal(endTimer.start({ kind: "endOfTrack" }), false);
  snapshot = makeSnapshot({ progressMs: 180_000, progressUpdatedAt: clock, volume: 50 });
  assert.equal(endTimer.start({ kind: "endOfTrack" }), true);
  assert.equal(endTimer.status.kind, "endOfTrack");
  const trackEnd = clock + 20_000;
  assert.equal(endTimer.status.endsAt, trackEnd);
  advance(9_000, endTimer);
  await flush();
  assert.equal(sent.length, 0);
  while (!sent.some(command => command.type === "pause") && clock < trackEnd + 5_000) advance(500, endTimer);
  assert.ok(
    sent.some(command => command.type === "setVolume" && command.volume < 50),
    "faded during the last seconds"
  );
  assert.ok(clock <= trackEnd - END_OF_TRACK_MARGIN_MS + 500, "paused before the song ends");
  await flush();
  assert.equal(sent.at(-1).type, "pause");
  assert.equal(endTimer.status.active, false);
  timeouts.shift().fn();

  // End of track: a skipped song pauses right away.
  sent.length = 0;
  snapshot = makeSnapshot({ progressMs: 10_000, progressUpdatedAt: clock });
  const skipTimer = makeTimer(10);
  skipTimer.start({ kind: "endOfTrack" });
  snapshot = makeSnapshot({ track: track(`spotify:track:${id(2)}`), progressUpdatedAt: clock });
  advance(500, skipTimer);
  await flush();
  same(sent, [{ type: "pause" }]);

  // End of track survives a mode switch (store reset → no track → new provider's song).
  sent.length = 0;
  snapshot = makeSnapshot({ progressMs: 10_000, progressUpdatedAt: clock });
  const modeTimer = makeTimer(10);
  modeTimer.start({ kind: "endOfTrack" });
  snapshot = makeSnapshot({ provider: "connect", track: null, state: "unknown" });
  advance(1_000, modeTimer);
  snapshot = makeSnapshot({ provider: "connect", track: track(`spotify:track:${id(3)}`), progressMs: 0, progressUpdatedAt: clock });
  advance(1_000, modeTimer);
  await flush();
  assert.equal(sent.length, 0, "the new provider's song is followed, not treated as a skip");
  assert.equal(modeTimer.status.active, true);
  modeTimer.cancel();

  // Replacing a running timer keeps one interval.
  snapshot = makeSnapshot();
  const replace = makeTimer();
  replace.start({ kind: "minutes", minutes: 30 });
  replace.start({ kind: "minutes", minutes: 15 });
  assert.equal(intervals.size, 1);
  assert.equal(replace.status.endsAt, clock + 15 * 60_000);
  replace.dispose();
  assert.equal(intervals.size, 0);

  // IPC: sender checks and validation.
  const executed = [];
  const pushes = [];
  const ipcContext = {
    store: { get: key => (key === "sleepTimer.fadeSeconds" ? 20 : undefined) },
    playback: { execute: async command => executed.push(command), beforeProviderStop: () => () => undefined },
    senderIs: (event, kind) => event.kind === kind,
    getMainWindow: () => ({ isDestroyed: () => false, webContents: { isDestroyed: () => false, send: (channel, value) => pushes.push([channel, value]) } })
  };
  const ipcTimer = registerSleepTimerIpc(ipcContext);
  timerHandlers.on.get("sleepTimer:start")({ kind: "playerView" }, { kind: "minutes", minutes: 5 });
  assert.equal(ipcTimer.status.active, false, "player view cannot start the timer");
  timerHandlers.on.get("sleepTimer:start")({ kind: "main" }, { kind: "minutes", minutes: -5 });
  assert.equal(ipcTimer.status.active, false, "invalid requests are ignored");
  timerHandlers.on.get("sleepTimer:start")({ kind: "main" }, { kind: "minutes", minutes: 5 });
  assert.equal(ipcTimer.status.active, true);
  assert.equal(ipcTimer.status.fadeSeconds, 20, "reads sleepTimer.fadeSeconds");
  assert.equal(pushes.at(-1)[0], "sleepTimer:status");
  assert.equal(timerHandlers.handle.get("sleepTimer:getStatus")({ kind: "playerView" }).active, false);
  assert.equal(timerHandlers.handle.get("sleepTimer:getStatus")({ kind: "settings" }).active, true);
  timerHandlers.on.get("sleepTimer:cancel")({ kind: "playerView" });
  assert.equal(ipcTimer.status.active, true);
  timerHandlers.on.get("sleepTimer:cancel")({ kind: "main" });
  assert.equal(ipcTimer.status.active, false);
  ipcTimer.dispose();

  // ---- playlist tools ----
  const { writablePlaylists, playlistIdFromUri, addToPlaylist, registerPlaylistToolsIpc, handlers: playlistHandlers } = await load("main/playlist-tools.ts");
  const playlists = [
    { uri: `spotify:playlist:${id(1)}`, name: "Mine", owner: { id: "me", display_name: "Me" }, items: { total: 3 } },
    { uri: `spotify:playlist:${id(2)}`, name: "Followed", owner: { id: "someone" } },
    { uri: `spotify:playlist:${id(3)}`, name: "Shared", owner: { id: "friend" }, collaborative: true },
    { uri: `spotify:playlist:${id(1)}`, name: "Mine duplicate", owner: { id: "me" } },
    null,
    { uri: "bad", name: "Broken", owner: { id: "me" } }
  ];
  same(
    writablePlaylists(playlists, "me").map(item => item.title),
    ["Mine", "Shared"]
  );
  same(
    writablePlaylists(playlists, "").map(item => item.title),
    ["Shared"],
    "unknown user: only collaborative"
  );
  assert.equal(playlistIdFromUri(`spotify:playlist:${id(5)}`), id(5));
  assert.equal(playlistIdFromUri(`spotify:album:${id(5)}`), null);
  assert.equal(playlistIdFromUri(`spotify:playlist:${id(5)}/../x`), null);
  assert.equal((await addToPlaylist({}, "spotify:playlist:bad", `spotify:track:${id(1)}`)).ok, false);
  assert.match((await addToPlaylist({}, `spotify:playlist:${id(1)}`, "")).message, /not known/);
  assert.equal((await addToPlaylist({}, `spotify:playlist:${id(1)}`, `spotify:album:${id(1)}`)).ok, false);
  registerPlaylistToolsIpc({ store: {}, memoryStore: {}, senderIs: (event, kind) => event.kind === kind });
  assert.equal((await playlistHandlers.handle.get("playlists:listWritable")({ kind: "playerView" })).ok, false);
  assert.equal((await playlistHandlers.handle.get("playlists:addCurrent")({ kind: "settings" }, `spotify:playlist:${id(1)}`)).ok, false);
  assert.equal((await playlistHandlers.handle.get("playlists:addCurrent")({ kind: "main" }, 42)).ok, false);
  // No song playing: refused before any API call.
  assert.match((await playlistHandlers.handle.get("playlists:addCurrent")({ kind: "main" }, `spotify:playlist:${id(1)}`)).message, /not known/);

  console.log("power: all tests passed");
})().catch(error => {
  console.error(error);
  process.exit(1);
});
