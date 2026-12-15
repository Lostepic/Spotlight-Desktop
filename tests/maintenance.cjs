const assert = require("node:assert/strict");
const path = require("node:path");
const vm = require("node:vm");
const esbuild = require("esbuild");

let now = 1000;
const requests = [];
async function load(relative, fetchOverride, overrides = {}) {
  const { outputFiles } = await esbuild.build({
    entryPoints: [path.join(__dirname, "../src/main", relative)],
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false,
    external: ["electron", "electron-log", "conf"]
  });
  const module = { exports: {} };
  vm.runInNewContext(outputFiles[0].text, {
    module,
    exports: module.exports,
    console,
    Buffer,
    URL,
    URLSearchParams,
    AbortController,
    AbortSignal,
    Date: class extends Date {
      static now() {
        return now;
      }
    },
    require: name => {
      if (name === "electron") return { app: { getVersion: () => "test" }, safeStorage: {} };
      if (name === "electron-log") return { warn() {}, info() {} };
      return require(name);
    },
    fetch:
      fetchOverride ??
      (async (_url, options) => {
        requests.push(Object.fromEntries(options.body));
        return { ok: true, json: async () => ({}) };
      }),
    ...overrides
  });
  return module.exports;
}

function state(progress, overrides = {}) {
  return {
    provider: "connect",
    track: { id: "song", uri: "spotify:track:0000000000000000000song", durationMs: 40000, title: "Track", artists: ["Artist"], album: "", artwork: [] },
    progressMs: progress * 1000,
    state: "playing",
    queue: null,
    ...overrides
  };
}

(async () => {
  const { externalPlayerLink, redactDiagnosticURLs, spotifyWebLink } = await load("music-access.ts");
  for (const url of [
    "http://open.spotify.com/",
    "https://open.spotify.com:444/",
    "https://user@open.spotify.com/",
    "https://open.spotify.com.invalid/",
    "file:///example",
    "invalid"
  ]) {
    assert.equal(externalPlayerLink(url), null);
  }
  assert.equal(externalPlayerLink("https://www.spotify.com/redirect"), null);
  assert.equal(externalPlayerLink("https://accounts.google.com/"), null);
  assert.equal(externalPlayerLink("https://support.spotify.com/article"), "https://support.spotify.com/article");
  assert.equal(spotifyWebLink("spotify:track:4uLU6hMCjMI75M1A2tKUQC"), "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC");
  assert.equal(spotifyWebLink("spotify:track:../../x"), null);
  const diagnostic = redactDiagnosticURLs(
    "ERR_ABORTED: https://accounts.spotify.com/login?continue=private\nHTTPS://open.spotify.com/search/private\nspotlight://play/private file:///private/log\n    at main:11"
  );
  assert.ok(!diagnostic.includes("private"));
  assert.ok(diagnostic.includes("ERR_ABORTED"));
  assert.ok(diagnostic.endsWith("at main:11"));
  const { settingsSnapshot, mergeSettings, individualSettings, validateIndividualSetting } = await load("settings-access.ts");
  const current = {
    state: { lastTrackUri: "private" },
    general: {},
    appearance: {},
    playback: { mode: "web", audioOutputDeviceId: "private" },
    shortcuts: {},
    connect: { clientId: "abc", refreshToken: "private-refresh", preferredDeviceId: null },
    integrations: {
      companionServerEnabled: true,
      companionServerAuthTokens: "private-list",
      listenBrainzToken: "private-token",
      lastFmSessionKey: "private-session"
    }
  };
  const visible = settingsSnapshot(current);
  assert.ok(!JSON.stringify(visible).includes("private"));
  assert.equal(visible.integrations.hasListenBrainzToken, true);
  assert.equal(visible.integrations.hasLastFmSession, true);
  assert.equal(visible.connect.hasRefreshToken, true);
  for (const secret of ["integrations.companionServerAuthTokens", "integrations.listenBrainzToken", "integrations.lastFmSessionKey", "connect.refreshToken"]) {
    assert.equal(individualSettings.has(secret), false);
  }
  const change = mergeSettings(current, current, {
    state: { lastTrackUri: "override" },
    connect: { refreshToken: "stale", hasRefreshToken: false, clientId: " 0123456789abcdef " },
    integrations: { companionServerEnabled: false, companionServerAuthTokens: "stale", listenBrainzToken: null, hasListenBrainzToken: false }
  });
  assert.deepEqual(Object.keys(change).sort(), ["connect", "integrations"]);
  assert.deepEqual({ ...change.integrations }, { ...current.integrations, companionServerEnabled: false });
  assert.deepEqual({ ...change.connect }, { ...current.connect, clientId: "0123456789abcdef" });
  assert.equal(visible.playback.mode, undefined, "settings from the removed web player are not shown");
  assert.equal(visible.engine.enabled, true);
  assert.equal(visible.engine.deviceName, "Spotlight Desktop");
  assert.equal(mergeSettings(current, current, { playback: { mode: "connect" } }).playback.mode, "web", "playback.mode is no longer writable");
  const withEngine = { ...current, engine: { enabled: true, deviceName: "Spotlight Desktop", autoActivate: true, volume: 100 } };
  assert.equal(mergeSettings(withEngine, withEngine, { engine: { deviceName: "  Living room  " } }).engine.deviceName, "Living room");
  assert.equal(mergeSettings(withEngine, withEngine, { engine: { deviceName: " " } }).engine.deviceName, "Spotlight Desktop");
  assert.equal(mergeSettings(withEngine, withEngine, { engine: { deviceName: "x".repeat(65) } }).engine.deviceName, "Spotlight Desktop");
  assert.equal(mergeSettings(withEngine, withEngine, { engine: { volume: 101 } }).engine.volume, 100);
  assert.equal(mergeSettings(withEngine, withEngine, { engine: { volume: 40, enabled: false } }).engine.enabled, false);
  assert.equal(mergeSettings(current, current, { connect: { clientId: "not valid!" } }).connect.clientId, "abc");
  assert.equal(validateIndividualSetting("audio.outputDeviceId", "default"), "default");
  assert.equal(validateIndividualSetting("audio.outputDeviceId", null), null);
  assert.equal(validateIndividualSetting("audio.outputDeviceId", { id: 1 }), undefined);
  assert.equal(individualSettings.has("playback.audioOutputDeviceId"), false);
  assert.equal(validateIndividualSetting("integrations.pluginPermissionGrants", { "a.b": ["player.read"] })["a.b"][0], "player.read");
  assert.equal(validateIndividualSetting("integrations.pluginPermissionGrants", { "a b": [1] }), undefined);
  const ranged = { ...current, appearance: { zoom: 100, themePreset: 0, artworkTint: true }, shortcuts: { volumeDelta: 10, playPause: "" } };
  const rangeChange = mergeSettings(ranged, ranged, {
    appearance: { zoom: 5000, themePreset: 2, artworkTint: false },
    shortcuts: { volumeDelta: 1.5, playPause: "x".repeat(300) }
  });
  assert.deepEqual({ ...rangeChange.appearance }, { zoom: 100, themePreset: 2, artworkTint: false });
  assert.deepEqual({ ...rangeChange.shortcuts }, { volumeDelta: 10, playPause: "" });
  assert.equal(mergeSettings(ranged, ranged, { shortcuts: { playPause: "CmdOrCtrl+Shift+Right" } }).shortcuts.playPause, "CmdOrCtrl+Shift+Right");
  assert.equal(mergeSettings(ranged, ranged, { shortcuts: { playPause: "Ctrl + A" } }).shortcuts.playPause, "");
  assert.equal(mergeSettings(ranged, ranged, { shortcuts: { playPause: "Ctrl+\u0007" } }).shortcuts.playPause, "");
  {
    // Every numeric default that the settings window can write needs an integer range, or its writes are silently dropped.
    const ts = require("typescript");
    const text = require("node:fs").readFileSync(path.join(__dirname, "../src/main/application.ts"), "utf8");
    const source = ts.createSourceFile("application.ts", text, ts.ScriptTarget.Latest, true);
    const declaration = source.statements
      .filter(node => ts.isVariableStatement(node))
      .flatMap(node => [...node.declarationList.declarations])
      .find(node => node.name.getText(source) === "defaultSettings");
    assert.ok(declaration?.initializer, "application.ts declares defaultSettings");
    const { integerRanges } = await load("settings-access.ts");
    const numeric = [];
    const isNumber = node =>
      ts.isNumericLiteral(node) ||
      (ts.isPrefixUnaryExpression(node) && ts.isNumericLiteral(node.operand)) ||
      (ts.isPropertyAccessExpression(node) && ["TrayIconStyle", "ThemePreset"].includes(node.expression.getText(source)));
    for (const section of declaration.initializer.properties) {
      const name = section.name.getText(source);
      if (["metadata", "state", "developer"].includes(name) || !ts.isObjectLiteralExpression(section.initializer)) continue;
      for (const field of section.initializer.properties) if (isNumber(field.initializer)) numeric.push(name + "." + field.name.getText(source));
    }
    assert.ok(numeric.length >= 8, "found the numeric defaults");
    for (const key of numeric) assert.ok(integerRanges[key], key + " is a numeric default without an integerRanges entry");
    for (const key of Object.keys(integerRanges)) assert.ok(numeric.includes(key), key + " has a range but no numeric default");
  }
  console.log("PASS: Settings ranges are enforced");
  console.log("PASS: Settings snapshots omit secrets; stale writes preserve new credentials");
  console.log("PASS: external links and diagnostic redaction");

  const deadlines = new Map();
  const clock = {
    setTimeout: (fn, delay) => {
      deadlines.set(fn, delay);
      return fn;
    },
    clearTimeout: fn => deadlines.delete(fn)
  };
  const { default: MemoryStore, expirePairing } = await load("memory-store/index.ts", undefined, clock);
  const permissions = new MemoryStore();
  expirePairing(permissions);
  const pairing = "companionServerAuthWindowEnabled";
  permissions.set(pairing, true);
  const [first] = deadlines.keys();
  assert.equal(deadlines.get(first), 300000);
  permissions.set("engineStatus", { state: "ready" });
  assert.equal(deadlines.size, 1);
  assert.ok(deadlines.has(first));
  permissions.set(pairing, false);
  assert.equal(deadlines.size, 0);
  permissions.set(pairing, true);
  const [second] = deadlines.keys();
  assert.notEqual(second, first);
  second();
  assert.equal(permissions.get(pairing), false);
  assert.equal(deadlines.size, 0);
  console.log("PASS: pairing starts and expires independently of persistent settings");

  const { createUpdater } = await load("updates.ts", undefined, clock);
  const updater = new (require("node:events").EventEmitter)();
  let checks = 0,
    restarts = 0,
    installed = true;
  const events = [];
  updater.setFeedURL = opts => assert.equal(opts.url, "https://example.org/feed");
  updater.checkForUpdates = () => checks++;
  updater.quitAndInstall = () => restarts++;
  const update = createUpdater(
    updater,
    "https://example.org/feed",
    () => installed,
    true,
    state => events.push(state)
  );
  update.check();
  update.check();
  assert.equal(checks, 0);
  assert.equal(deadlines.size, 1);
  const [check] = deadlines.keys();
  assert.equal(deadlines.get(check), 10000);
  now += 10000;
  check();
  updater.emit("update-available");
  update.restart();
  update.check();
  assert.equal(restarts, 0);
  assert.equal(checks, 1);
  updater.emit("error", new Error("download failed"));
  assert.equal(events.at(-1), "error");
  installed = false;
  update.check();
  assert.equal(checks, 1);
  assert.equal(events.at(-1), "error");
  installed = true;
  update.check();
  assert.equal(checks, 2);
  updater.emit("update-not-available");
  assert.equal(events.at(-1), "current");
  update.check();
  assert.equal(checks, 3);
  updater.emit("update-downloaded");
  assert.equal(events.at(-1), "ready");
  installed = false;
  update.restart();
  assert.equal(events.at(-1), "error");
  assert.equal(restarts, 0);
  installed = true;
  update.check();
  updater.emit("update-downloaded");
  updater.quitAndInstall = () => {
    throw new Error("Cannot restart");
  };
  update.restart();
  assert.equal(events.at(-1), "error");
  updater.quitAndInstall = () => restarts++;
  update.check();
  updater.emit("update-downloaded");
  update.restart();
  update.restart();
  update.check();
  assert.equal(events.at(-1), "restarting");
  assert.equal(checks, 5);
  assert.equal(restarts, 1);
  console.log("PASS: first-run lock, duplicate checks, download retries, and explicit restart only");

  const { default: playerStore } = await load("player-state-store/index.ts");
  const snapshots = [];
  playerStore.addEventListener(value => snapshots.push(value));
  const queue = { items: [{ id: "a", uri: "spotify:track:aaaaaaaaaaaaaaaaaaaaaa", title: "A", artists: [], durationMs: 1 }], currentIndex: 0 };
  playerStore.update({ queue, volume: 20 });
  const initialQueue = playerStore.getState().queue;
  playerStore.update({ volume: 45, muted: true });
  assert.equal(playerStore.getState().queue, initialQueue, "Volume/mute updates must keep the queue identity");
  assert.equal(playerStore.getState().volume, 45);
  assert.equal(playerStore.getState().muted, true);
  assert.ok(Object.isFrozen(playerStore.getState()));
  playerStore.update({ progressMs: 1234 });
  assert.equal(playerStore.getState().progressUpdatedAt, now);
  playerStore.reset("connect");
  assert.equal(playerStore.getState().provider, "connect");
  assert.equal(playerStore.getState().queue, null);
  assert.equal(snapshots.length, 4);
  console.log("PASS: player snapshots merge partial updates, keep identities and reset per provider");

  const { parsePlayerCommand, isSpotifyUri } = await load("../shared/playback.ts");
  assert.deepEqual({ ...parsePlayerCommand({ type: "seekTo", positionMs: 1500.7 }) }, { type: "seekTo", positionMs: 1500 });
  assert.deepEqual({ ...parsePlayerCommand({ type: "next", extra: "dropped" }) }, { type: "next" });
  for (const bad of [
    null,
    [],
    "next",
    { type: "seekTo", positionMs: -1 },
    { type: "setVolume", volume: 101 },
    { type: "setRepeat", repeat: "all" },
    { type: "playUri", uri: "https://open.spotify.com/track/x" },
    { type: "playUri", uri: "spotify:track:short" },
    { type: "transferToDevice", deviceId: "a b" },
    { type: "playQueueIndex", index: 1.5 },
    { type: "volumeUp", step: 0 },
    { type: "unknown" }
  ]) {
    assert.equal(parsePlayerCommand(bad), null, JSON.stringify(bad));
  }
  assert.equal(parsePlayerCommand({ type: "setRepeat", repeat: "context" }).repeat, "context");
  assert.ok(isSpotifyUri("spotify:playlist:37i9dQZF1DXcBWIGoYBM5M"));
  assert.ok(isSpotifyUri("spotify:user:someone:collection"));
  assert.equal(isSpotifyUri("spotify:track:37i9dQZF1DXcBWIGoYBM5M:extra"), false);
  console.log("PASS: untrusted player commands are validated and normalised");

  {
    const { PlaybackManager } = await load("playback/index.ts", undefined, { setTimeout, clearTimeout });
    const { EventEmitter } = require("node:events");
    const log = [];
    class FakeProvider extends EventEmitter {
      constructor(id) {
        super();
        this.id = id;
      }
      async start() {
        log.push(`start:${this.id}`);
        this.emit("snapshot", { volume: 30 });
      }
      async stop() {
        log.push(`stop:${this.id}`);
      }
      async execute(command) {
        log.push(`${this.id}:${command.type}:${command.volume ?? command.repeat ?? ""}`);
      }
    }
    const settings = { "shortcuts.volumeDelta": 5 };
    let created = 0;
    const manager = new PlaybackManager({ store: { get: key => settings[key] }, memoryStore: { set() {} } }, () => (created++, new FakeProvider("connect")));
    await Promise.all([manager.start(), manager.start()]);
    assert.equal(created, 1, "one provider for the whole session");
    assert.equal(manager.provider.id, "connect");
    await manager.execute({ type: "volumeUp" });
    await manager.execute({ type: "cycleRepeat" });
    await manager.execute({ type: "next" });
    let hooked = 0;
    manager.beforeProviderStop(async provider => {
      hooked++;
      await provider.execute({ type: "setVolume", volume: 50 });
    });
    await manager.stop();
    assert.equal(hooked, 1);
    assert.deepEqual(log, ["start:connect", "connect:setVolume:35", "connect:setRepeat:context", "connect:next:", "connect:setVolume:50", "stop:connect"]);
    assert.equal(manager.provider, null);
    assert.equal((await manager.listDevices()).length, 0);
    assert.equal(await manager.search("x"), null);
    console.log("PASS: playback manager runs one provider, normalises commands, runs stop hooks and tolerates missing capabilities");
  }

  const { smallDisplayQueue, smallDisplaySnapshot } = await load("small-display.ts", undefined, {
    require: name => (name === "electron" ? { ipcMain: {}, Menu: {}, screen: {} } : name === "electron-log" ? { warn() {}, info() {} } : require(name))
  });
  const snapshot = smallDisplaySnapshot(state(12, { repeat: "track", shuffle: true }));
  assert.equal(snapshot.progress, 12);
  assert.equal(snapshot.duration, 40);
  assert.equal(snapshot.playing, true);
  assert.equal(snapshot.repeatMode, "track");
  assert.equal(snapshot.shuffle, true);
  const tracks = Array.from({ length: 137 }, (_, index) => ({ uri: "spotify:track:song-" + index, title: "Song", artists: ["A"], durationMs: 61000 }));
  const longQueue = { queue: { items: tracks, currentIndex: 85 } };
  const middle = smallDisplayQueue(longQueue);
  assert.equal(middle.start, 60);
  assert.equal(middle.items.length, 60);
  assert.equal(middle.items.find(item => item.current).id, "spotify:track:song-85");
  assert.equal(middle.items.at(-1).id, "spotify:track:song-119");
  assert.equal(middle.items[0].duration, "1:01");
  assert.equal(middle.hasMore, true);
  assert.equal(smallDisplayQueue(longQueue, 0).items[0].index, 0);
  const end = smallDisplayQueue(longQueue, 120);
  assert.equal(end.items.length, 17);
  assert.equal(end.items[0].id, "spotify:track:song-120");
  assert.equal(end.hasMore, false);
  assert.equal(smallDisplayQueue(longQueue, 600).start, 120);
  assert.equal(smallDisplayQueue({ queue: null }, 60).start, 0);
  console.log("PASS: bounded queue paging, including shortened queues");

  const { visibleWindowBounds, settingsWindowPlacement, isCloseWindowShortcut } = await load("window-behavior.ts");
  const primary = { x: 0, y: 0, width: 1366, height: 768 };
  const left = { x: -1920, y: 0, width: 1920, height: 1080 };
  const saved = { x: -1700, y: 60, width: 1000, height: 700 };
  assert.equal(JSON.stringify(visibleWindowBounds(saved, [primary, left])), JSON.stringify(saved));
  const recovered = visibleWindowBounds(saved, [primary]);
  assert.ok(recovered.x >= 0 && recovered.y >= 0 && recovered.x + recovered.width <= primary.width);
  const oversized = visibleWindowBounds({ x: 0, y: 0, width: 4000, height: 2000 }, [primary]);
  assert.equal(oversized.width, primary.width);
  assert.equal(oversized.height, primary.height);
  const smallBounds = { x: -1800, y: 50, width: 420, height: 360 };
  assert.equal(JSON.stringify(visibleWindowBounds(smallBounds, [primary, left], { width: 320, height: 300 })), JSON.stringify(smallBounds));
  assert.ok(Number.isFinite(visibleWindowBounds({ ...saved, x: NaN }, [primary]).x));
  const showArea = { x: -871, y: 72, width: 871, height: 436 };
  const showSettings = settingsWindowPlacement(showArea, showArea);
  assert.equal(showSettings.y, showArea.y, "Settings must start below the work area's top edge");
  assert.equal(showSettings.height, 436);
  assert.ok(showSettings.minHeight <= showSettings.height);
  const tinyArea = { x: 400, y: -300, width: 400, height: 300 };
  const tinySettings = settingsWindowPlacement(tinyArea, tinyArea);
  assert.equal(tinySettings.minWidth, 400);
  assert.equal(tinySettings.minHeight, 300);
  const atEdge = settingsWindowPlacement({ x: 0, y: 0, width: 150, height: 120 }, primary);
  assert.equal(atEdge.x, 0);
  assert.equal(atEdge.y, 0);
  assert.equal(atEdge.height, 600);
  const input = { type: "keyDown", key: "w", control: true, meta: false, alt: false, shift: false, isAutoRepeat: false };
  assert.equal(isCloseWindowShortcut(input, false), true);
  assert.equal(isCloseWindowShortcut({ ...input, control: false, meta: true }, true), true);
  for (const change of [{ type: "keyUp" }, { alt: true }, { shift: true }, { isAutoRepeat: true }, { key: "q" }]) {
    assert.equal(isCloseWindowShortcut({ ...input, ...change }, false), false);
  }
  assert.equal(isCloseWindowShortcut(input, true), false);
  console.log("PASS: monitor recovery, display bounds and platform close shortcuts");

  const { ListeningSession } = await load("integrations/listening-session.ts");
  const session = new ListeningSession();
  session.update(state(0), 1000);
  session.update(state(0), 1500); // unrelated player event between progress samples
  session.update(state(1), 2000);
  session.update(state(30), 3000); // seek forward
  assert.equal(session.listenedSeconds, 1);
  session.update(state(30, { state: "paused" }), 4000);
  session.update(state(30, { state: "paused" }), 104000); // paused
  assert.equal(session.listenedSeconds, 1);
  session.update(state(31, { state: "buffering" }), 105000); // buffering
  assert.equal(session.listenedSeconds, 1);
  assert.equal(session.sequence, 1);
  session.update(state(39), 107000);
  const sequence = session.sequence;
  session.update(state(0), 108000); // repeat
  assert.equal(session.sequence, sequence + 1);
  assert.equal(session.listenedSeconds, 0);
  console.log("PASS: seeks, pauses, buffering and repeat boundaries");

  // The provider publishes progressMs only on changes or every few seconds; progress is interpolated.
  const connect = new ListeningSession();
  const sample = () => state(0, { provider: "connect", progressUpdatedAt: 1000 });
  connect.update(sample(), 1000);
  for (let now = 6000; now <= 31000; now += 5000) connect.update(sample(), now); // queue/volume events, same sample
  assert.equal(connect.listenedSeconds, 30, "interpolated progress counts listening time between samples");
  const { currentProgressMs } = await load("../shared/playback.ts");
  assert.equal(currentProgressMs({ ...state(10), progressUpdatedAt: 1000 }, 3500), 12500);
  assert.equal(currentProgressMs({ ...state(10, { state: "paused" }), progressUpdatedAt: 1000 }, 3500), 10000);
  assert.equal(currentProgressMs({ ...state(39), progressUpdatedAt: 1000 }, 9000), 40000, "clamped to the duration");
  console.log("PASS: interpolated progress for sparse (Connect) samples");

  const Enhancements = (await load("integrations/enhancements/index.ts")).default;
  const enhancements = new Enhancements();
  enhancements.integrationSettings = { listenBrainzEnabled: true };
  const listens = [];
  enhancements.submitListen = async (_state, type) => listens.push(type);
  async function tick(progress, overrides) {
    now += 1000;
    await enhancements.onState(state(progress, overrides));
  }
  for (let i = 0; i < 40; i++) await tick(i);
  assert.equal(listens.filter(type => type === "single").length, 1);
  await tick(0);
  for (let i = 1; i < 20; i++) await tick(i);
  for (let i = 0; i < 100; i++) await tick(19, { state: "paused" });
  assert.equal(listens.filter(type => type === "single").length, 1);
  await tick(19);
  await tick(20);
  assert.equal(listens.filter(type => type === "single").length, 2);
  assert.equal(listens.filter(type => type === "playing_now").length, 2);
  await tick(21);
  assert.equal(listens.filter(type => type === "single").length, 2);
  await tick(0, { track: { uri: "spotify:track:other", durationMs: 0, title: "Other", artists: ["A"], artwork: [] } });
  assert.equal(listens.filter(type => type === "single").length, 2);
  console.log("PASS: ListenBrainz repeat scrobbles, paused time and missing queues");

  {
    const fs = require("node:fs/promises");
    const { listPluginManifests } = await load("plugin-manifests.ts");
    const { readLocalText } = await load("local-text.ts");
    const fixture = await fs.mkdtemp(path.join(require("node:os").tmpdir(), "spotlight-manifests-"));
    try {
      const css = path.join(fixture, "theme.css");
      const stylesheet = "/* 音楽 */ .player { color: red; }";
      await fs.writeFile(css, stylesheet);
      assert.equal(await readLocalText(css, Buffer.byteLength(stylesheet)), stylesheet);
      assert.equal(await readLocalText(css, Buffer.byteLength(stylesheet) - 1), null);
      assert.equal(await readLocalText(fixture, 1024), null);
      assert.equal(await readLocalText(path.join(fixture, "missing.css"), 1024), null);
      const directory = path.join(fixture, "plugins");
      assert.equal((await listPluginManifests(directory)).length, 0);
      const manifest = { id: "test.player", name: "Test player", permissions: ["player.read"] };
      const write = (name, data) => fs.writeFile(path.join(directory, name), typeof data === "string" ? data : JSON.stringify(data));
      await write("valid.json", { ...manifest, name: " Test player ", permissions: ["player.read", "player.read"], ignored: "not exposed" });
      await write("broken.json", "{");
      await write("large.json", JSON.stringify({ ...manifest, id: "large" }) + " ".repeat(65536));
      await write("ignored.txt", { ...manifest, id: "text" });
      await fs.mkdir(path.join(directory, "folder.json"));
      for (const [i, change] of [
        { id: "duplicate" },
        { id: "duplicate" },
        { id: "__proto__" },
        { id: "constructor" },
        { id: "toString" },
        { id: "prototype" },
        { id: "../invalid" },
        { id: 42 },
        { id: "empty", name: " " },
        { id: "control", name: "a\nb" },
        { id: "invalid", name: {} },
        { id: "unknown", permissions: ["player.read", "unknown"] },
        { id: "nonstring", permissions: [true] }
      ].entries())
        await write(`reject-${i}.json`, { ...manifest, ...change });
      const outside = path.join(fixture, "outside.json");
      await fs.writeFile(outside, JSON.stringify({ ...manifest, id: "outside" }));
      assert.equal((await listPluginManifests(outside)).length, 0, "A blocked directory must not fail Settings");
      try {
        const linkedFolder = path.join(fixture, "linked-folder");
        await fs.symlink(directory, linkedFolder, process.platform === "win32" ? "junction" : "dir");
        assert.equal((await listPluginManifests(linkedFolder)).length, 0, "A linked plugins directory must not be followed");
        const linked = path.join(directory, "linked.json");
        await fs.symlink(outside, linked, "file");
        assert.equal(await readLocalText(linked, 65536), null);
      } catch (error) {
        // Windows can disallow creating links without developer privileges.
        if (process.platform !== "win32" || error.code !== "EPERM") throw error;
      }
      assert.deepEqual(JSON.parse(JSON.stringify(await listPluginManifests(directory))), [manifest]);
    } finally {
      await fs.rm(fixture, { recursive: true, force: true });
    }
    console.log("PASS: limited declarative plugin discovery, invalid files and duplicate grants");
  }

  {
    // Exercise the Windows fallback even on hosts without permission to create symlinks.
    const info = { isFile: () => true, dev: 1n, ino: 2n, size: 3n };
    let entry = info,
      opens = 0,
      closes = 0,
      bytes = 0;
    const descriptor = {
      stat: async () => info,
      read: async (buffer, offset, length) => {
        assert.ok(length <= 4 - offset);
        buffer[offset] = 97;
        bytes++;
        return { bytesRead: 1 };
      },
      close: async () => {
        closes++;
      }
    };
    const { readLocalText } = await load("local-text.ts", undefined, {
      require: name => {
        if (name === "node:fs") return { constants: { O_RDONLY: 0 } };
        if (name === "node:fs/promises")
          return {
            open: async () => {
              opens++;
              return descriptor;
            },
            lstat: async () => {
              assert.equal(opens, closes + 1);
              return entry;
            }
          };
        return require(name);
      }
    });
    assert.equal(await readLocalText("growing.css", 3), null);
    assert.equal(bytes, 4, "Partial reads must stop at the original size plus one byte");
    entry = { ...info, ino: 3n };
    assert.equal(await readLocalText("replaced.json", 3), null);
    entry = { ...info, isFile: () => false };
    assert.equal(await readLocalText("linked.css", 3), null);
    assert.equal(bytes, 4, "Rejected paths must not read contents");
    assert.equal(opens, 3);
    assert.equal(closes, opens);
    console.log("PASS: bounded single-handle local text reads, size changes and link checks");
  }

  {
    // Exercise the actual shortcut callbacks without launching Electron or registering OS hotkeys.
    const ts = require("typescript");
    const text = await require("node:fs/promises").readFile(path.join(__dirname, "../src/main/application.ts"), "utf8");
    const source = ts.createSourceFile("application.ts", text, ts.ScriptTarget.Latest);
    const fn = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "registerShortcuts");
    const shortcuts = { playPause: "A", next: "A", previous: "invalid", shuffle: "reserved" };
    const callbacks = new Map(),
      failures = new Map(),
      sent = [];
    const context = {
      store: { get: () => shortcuts },
      memoryStore: failures,
      log: { info() {} },
      sendMainWindowNavigation: direction => sent.push(direction),
      runCommand: command => sent.push(command.type),
      mediaKeys: { sync() {} },
      globalShortcut: {
        unregisterAll: () => callbacks.clear(),
        register(key, callback) {
          if (key === "invalid") throw new Error("Invalid accelerator");
          if (key === "reserved") return false;
          callbacks.set(key, callback);
          return true;
        }
      }
    };
    const register = vm.runInNewContext(ts.transpile(fn.getText(source), { target: ts.ScriptTarget.ES2022 }) + "\nregisterShortcuts", context);
    register();
    assert.deepEqual(
      [...failures].filter(([, failed]) => failed).map(([key]) => key),
      ["shortcutsNextRegisterFailed", "shortcutsPreviousRegisterFailed", "shortcutsShuffleRegisterFailed"]
    );
    callbacks.get("A")();
    assert.deepEqual(sent, ["playPause"]);
    Object.assign(shortcuts, {
      playPause: "",
      next: "N",
      previous: "P",
      toggleLike: "U",
      repeat: "R",
      volumeUp: "I",
      volumeDown: "J",
      shuffle: "S",
      navigateBack: "B",
      navigateForward: "F"
    });
    register();
    assert.ok(!callbacks.has("A") && ![...failures.values()].some(Boolean));
    sent.length = 0;
    for (const key of ["N", "P", "U", "R", "I", "J", "S", "B", "F"]) callbacks.get(key)();
    assert.deepEqual(sent, ["next", "previous", "toggleLike", "cycleRepeat", "volumeUp", "volumeDown", "toggleShuffle", "back", "forward"]);
    console.log("PASS: shortcut conflicts, invalid bindings, registration resets and provider commands");
  }
  {
    // Consistency of the project's own files: versions, documentation links and source hygiene.
    const fs = require("node:fs");
    const root = path.join(__dirname, "..");
    const read = file => fs.readFileSync(path.join(root, file), "utf8");
    const manifest = JSON.parse(read("package.json"));
    const version = manifest.version;
    const walk = (directory, extensions) =>
      fs.readdirSync(path.join(root, directory), { withFileTypes: true }).flatMap(entry => {
        const relative = directory + "/" + entry.name;
        if (entry.isDirectory()) return entry.name === "node_modules" ? [] : walk(relative, extensions);
        return extensions.some(extension => entry.name.endsWith(extension)) ? [relative] : [];
      });
    const compare = (a, b) => {
      const [x, y] = [a, b].map(text => text.split(".").map(Number));
      return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
    };

    // The product name never contains "Spotify" (descriptions may say "for Spotify").
    for (const value of [manifest.name, manifest.productName]) assert.ok(!/spotify/i.test(value), "name " + value + " must not contain Spotify");
    for (const file of walk("src/renderer", [".html"])) {
      const title = /<title>([^<]*)<\/title>/i.exec(read(file))?.[1] ?? "";
      assert.ok(!/spotify/i.test(title), file + " title must not contain Spotify");
    }

    // Versions agree: README badge, alt text and status, newest release heading, user-facing docs.
    const readme = read("README.md");
    assert.ok(readme.includes('alt="Version ' + version + '"'), "README badge alt text names " + version);
    assert.ok(readme.includes("badge/version-" + version + "-"), "README badge image shows " + version);
    assert.ok(/^> Status: (\d+\.\d+\.\d+)/m.exec(readme)?.[1] === version, "README status line names " + version);
    const newest = [...read("docs/CHANGELOG.md").matchAll(/^## (Unreleased|\d+\.\d+\.\d+)\b/gm)].map(match => match[1]).find(name => name !== "Unreleased");
    assert.equal(newest, version, "the newest CHANGELOG heading is the package.json version");
    for (const file of ["README.md", ...walk("docs", [".md"]).filter(name => !name.endsWith("CHANGELOG.md"))]) {
      for (const match of read(file).matchAll(/\b[Vv]ersion (\d+\.\d+\.\d+)\b/g))
        assert.ok(compare(match[1], version) <= 0, file + " mentions version " + match[1] + " newer than " + version);
    }
    // About shows app.getVersion(): no screen may carry its own copy of the version number.
    for (const file of walk("src/renderer", [".vue", ".ts"])) {
      assert.ok(!new RegExp("[\"']" + version.replace(/\./g, "\\.") + "[\"']").test(read(file)), file + " hard-codes the app version");
    }

    // Every relative link in the README and docs resolves, anchors included.
    const slug = heading =>
      heading
        .toLowerCase()
        .replace(/[^\w\s-]/g, "")
        .trim()
        .replace(/\s/g, "-");
    const anchors = text => new Set([...text.matchAll(/^#{1,6}\s+(.+?)\s*$/gm)].map(match => slug(match[1].replace(/[*_`]/g, ""))));
    let linksChecked = 0;
    for (const file of ["README.md", "CONTRIBUTING.md", ...walk("docs", [".md"])]) {
      if (!fs.existsSync(path.join(root, file))) continue;
      const text = read(file);
      for (const match of text.matchAll(/\]\(([^)\s]+)\)/g)) {
        const [target, hash] = match[1].split("#");
        if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
        const resolved = target ? path.join(path.dirname(path.join(root, file)), target) : path.join(root, file);
        assert.ok(fs.existsSync(resolved), file + " links to missing " + match[1]);
        if (hash && resolved.endsWith(".md")) assert.ok(anchors(fs.readFileSync(resolved, "utf8")).has(hash), file + " links to missing anchor " + match[1]);
        linksChecked++;
      }
    }
    assert.ok(linksChecked > 10);

    // No leftovers of the removed embedded web player, and Spotify web pages only where the app needs them.
    const sources = walk("src", [".ts", ".vue", ".js"]);
    for (const file of sources) {
      const text = read(file);
      assert.ok(!/from\s+["'][^"']*(ytmview|web-mode|web-player|webplayer)[^"']*["']/.test(text), file + " imports the removed web player");
      assert.ok(!/webviewTag\s*:\s*true|<webview[\s>]|\bWebContentsView\b|\bBrowserView\b/.test(text), file + " embeds web content");
      assert.ok(!/music\.youtube\.com/.test(text), file + " refers to YouTube Music");
    }
    const spotifyWeb = new Set(["src/main/music-access.ts", "src/main/integrations/discord-presence/activity.ts", "src/shared/small-display.ts"]);
    for (const file of sources) {
      if (
        read(file)
          .split(/\r?\n/)
          .some(line => !/^\s*(\/\/|\*|\/\*)/.test(line) && line.includes("open.spotify.com"))
      )
        assert.ok(spotifyWeb.has(file), file + " uses open.spotify.com: route it through music-access.ts or extend this list on purpose");
    }
    console.log("PASS: versions, documentation links, naming and source hygiene are consistent");
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
