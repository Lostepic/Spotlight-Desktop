// Unit tests for the built-in engine: the IPC contract validators (src/shared/engine.ts), the engine page's controller
// driven by a fake Web Playback SDK (src/renderer/engine/controller.ts), the host (src/main/engine/host.ts, with
// Electron mocked) and the engine parts of the playback provider. OWNER: engine agent (extend freely).
const assert = require("node:assert/strict");
const path = require("node:path");
const vm = require("node:vm");
const { EventEmitter } = require("node:events");

const quietLog = { info() {}, warn() {}, debug() {}, error() {} };

async function load(file, mocks = {}) {
  const { outputFiles } = await require("esbuild").build({
    entryPoints: [path.join(__dirname, "../src", file)],
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false,
    external: ["electron", "electron-log", ...Object.keys(mocks)]
  });
  const module = { exports: {} };
  vm.runInNewContext(outputFiles[0].text, {
    module,
    exports: module.exports,
    Buffer,
    process,
    console,
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    require: name => mocks[name] ?? (name === "electron-log" ? quietLog : require(name))
  });
  return module.exports;
}

const plain = value => JSON.parse(JSON.stringify(value));
const DEVICE = "0123456789abcdef0123456789abcdef01234567";
const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));
const ID = "4uLU6hMCjMI75M1A2tKUQC";
const ID2 = "7ouMYWpwJ422jRcDASZB7P";
const ID3 = "3n3Ppam7vgaVa1iaRUc9Lp";
const sdkTrack = (id, name) => ({
  uri: `spotify:track:${id}`,
  id,
  type: "track",
  media_type: "audio",
  name,
  is_playable: true,
  duration_ms: 200_000,
  album: {
    uri: "spotify:album:1DFixLWuPkv3KT3TnV35m3",
    name: "Album",
    images: [
      { url: "https://i.scdn.co/image/small", height: 64, width: 64 },
      { url: "https://i.scdn.co/image/large", height: 640, width: 640 },
      { url: "http://evil.example/x.png", height: 300, width: 300 }
    ]
  },
  artists: [{ uri: "spotify:artist:0OdUWJ0sBjDrqHygGUXeCF", name: "Artist" }]
});
const sdkState = (overrides = {}) => ({
  context: { uri: "spotify:playlist:37i9dQZF1DXcBWIGoYBM5M", metadata: {} },
  disallows: {},
  paused: false,
  loading: false,
  position: 1000,
  duration: 200_000,
  timestamp: Date.now(),
  shuffle: false,
  repeat_mode: 1,
  track_window: { current_track: sdkTrack(ID, "One"), previous_tracks: [], next_tracks: [sdkTrack(ID2, "Two"), sdkTrack(ID3, "Three")] },
  ...overrides
});

/** A fake Spotify.Player that records calls and lets the test fire SDK events. */
function fakeSdk() {
  const players = [];
  class Player {
    constructor(options) {
      this.options = options;
      this.listeners = {};
      this.calls = [];
      this.connectResult = true;
      players.push(this);
    }
    addListener(event, callback) {
      this.listeners[event] = callback;
      return true;
    }
    removeListener(event) {
      delete this.listeners[event];
      return true;
    }
    fire(event, payload) {
      this.listeners[event]?.(payload);
    }
    async connect() {
      this.calls.push("connect");
      return this.connectResult;
    }
    disconnect() {
      this.calls.push("disconnect");
    }
  }
  for (const method of ["setName", "setVolume", "pause", "resume", "togglePlay", "seek", "previousTrack", "nextTrack", "activateElement"]) {
    Player.prototype[method] = async function (...args) {
      if (this.fail === method) throw new Error("failed");
      this.calls.push(args.length ? `${method}:${args[0]}` : method);
    };
  }
  return { Player, players };
}

/** Manual timers for the controller. */
function fakeTimers() {
  const timers = new Map();
  let next = 1;
  return {
    timers,
    setTimeout: (callback, ms) => {
      const id = next++;
      timers.set(id, { callback, ms });
      return id;
    },
    clearTimeout: id => timers.delete(id),
    async runAll() {
      const pending = [...timers.entries()];
      timers.clear();
      for (const [, timer] of pending) await timer.callback();
      await tick();
    }
  };
}

(async () => {
  const engine = await load("shared/engine.ts");

  // engine:event validation
  assert.deepEqual(plain(engine.parseEngineEvent({ type: "ready", deviceId: DEVICE, extra: 1 })), { type: "ready", deviceId: DEVICE });
  assert.deepEqual(plain(engine.parseEngineEvent({ type: "loaded" })), { type: "loaded" });
  assert.equal(engine.parseEngineEvent({ type: "ready", deviceId: "bad id" }), null);
  assert.equal(engine.parseEngineEvent({ type: "error", kind: "nope", message: "x" }), null);
  assert.equal(engine.parseEngineEvent({ type: "error", kind: "account", message: "x".repeat(1000) }).message.length, 300);
  assert.deepEqual(plain(engine.parseEngineEvent({ type: "playerState", state: null })), { type: "playerState", state: null });
  assert.equal(engine.parseEngineEvent({ type: "playerState", state: { paused: "no" } }), null);
  const state = engine.parseEngineEvent({
    type: "playerState",
    state: {
      paused: false,
      positionMs: 1234.9,
      durationMs: -5,
      trackUri: "spotify:track:4uLU6hMCjMI75M1A2tKUQC",
      contextUri: "javascript:alert(1)",
      repeatMode: 7
    }
  }).state;
  assert.deepEqual(plain(state), {
    paused: false,
    loading: false,
    positionMs: 1234,
    durationMs: 0,
    timestamp: 0,
    trackUri: "spotify:track:4uLU6hMCjMI75M1A2tKUQC",
    contextUri: null,
    shuffle: false,
    repeatMode: 0,
    track: null,
    nextTracks: []
  });
  for (const bad of [null, [], "ready", { type: "unknown" }, { type: "outputs", requestId: 1.5 }]) assert.equal(engine.parseEngineEvent(bad), null);

  // engine:command validation (engine side)
  assert.deepEqual(plain(engine.parseEngineCommand({ type: "setVolume", volume: 0.5 })), { type: "setVolume", volume: 0.5 });
  assert.equal(engine.parseEngineCommand({ type: "setVolume", volume: 2 }), null);
  assert.deepEqual(plain(engine.parseEngineCommand({ type: "setName", name: "  Desk\u0007 " })), { type: "setName", name: "Desk" });
  assert.equal(engine.parseEngineCommand({ type: "setName", name: "" }), null);
  assert.equal(engine.isEngineSinkId(""), true);
  assert.equal(engine.isEngineSinkId('a"b'), false);
  assert.equal(engine.parseEngineCommand({ type: "eval", code: "x" }), null);

  assert.equal(engine.engineVolume(50), 0.5);
  assert.equal(engine.engineVolume(500), 1);
  assert.equal(engine.engineVolume("x"), 1);
  assert.equal(engine.normalizeDeviceName("x".repeat(65)), null);
  assert.equal(engine.ENGINE_DEFAULT_DEVICE_NAME, "Spotlight Desktop");
  assert.ok(!/spotify/i.test(engine.ENGINE_DEFAULT_DEVICE_NAME), "the product name never contains Spotify");
  assert.match(engine.describeEngineStatus({ state: "needsConsent" }), /Sign in again to enable the built-in player/);
  console.log("PASS: engine IPC contract validates events, commands, names and volumes");

  // SDK state trimming (engine page) and the new commands/events.
  const trimmed = engine.engineStateFromSdk(sdkState());
  assert.equal(trimmed.trackUri, `spotify:track:${ID}`);
  assert.equal(trimmed.contextUri, "spotify:playlist:37i9dQZF1DXcBWIGoYBM5M");
  assert.equal(trimmed.repeatMode, 1);
  assert.equal(trimmed.positionMs, 1000);
  assert.deepEqual(plain(trimmed.track.images.map(image => image.url)), ["https://i.scdn.co/image/large", "https://i.scdn.co/image/small"]);
  assert.deepEqual(plain(trimmed.track.artists), ["Artist"]);
  assert.equal(trimmed.track.albumUri, "spotify:album:1DFixLWuPkv3KT3TnV35m3");
  assert.deepEqual(plain(trimmed.nextTracks.map(track => track.name)), ["Two", "Three"]);
  assert.equal(engine.engineStateFromSdk(null), null);
  // What main receives is validated again (round trip through JSON like IPC).
  const reparsed = engine.parseEngineEvent(plain({ type: "playerState", state: trimmed })).state;
  assert.deepEqual(plain(reparsed), plain(trimmed));
  const many = engine.parseEnginePlayerState({ paused: true, nextTracks: Array.from({ length: 50 }, () => ({ uri: `spotify:track:${ID}` })) });
  assert.equal(many.nextTracks.length, engine.ENGINE_MAX_NEXT_TRACKS);
  assert.equal(engine.parseEngineTrack({ uri: "javascript:alert(1)" }), null);
  assert.deepEqual(plain(engine.parseEngineCommand({ type: "player", requestId: 3, action: "seek", value: 1500.7 })), {
    type: "player",
    requestId: 3,
    action: "seek",
    value: 1500
  });
  assert.equal(engine.parseEngineCommand({ type: "player", requestId: 3, action: "setVolume", value: 3 }), null);
  assert.equal(engine.parseEngineCommand({ type: "player", requestId: 0, action: "pause" }), null);
  assert.equal(engine.parseEngineCommand({ type: "player", requestId: 1, action: "eval" }), null);
  assert.deepEqual(plain(engine.parseEngineCommand({ type: "reconnect", recreate: 1 })), { type: "reconnect", recreate: false });
  assert.deepEqual(plain(engine.parseEngineEvent({ type: "result", requestId: 4, ok: true })), { type: "result", requestId: 4, ok: true });
  assert.equal(engine.parseEngineEvent({ type: "result", requestId: 4, ok: "yes" }), null);
  assert.equal(engine.parseEngineCommand({ type: "setSinkId", deviceId: "" }), null, "output routing is not an engine page command");
  console.log("PASS: SDK player state is trimmed and validated (artwork from Spotify CDNs only, next tracks capped)");

  // ---------------------------------------------------------------- engine page controller with a fake SDK
  const { EngineController, NOT_READY_RECONNECT_MS } = await load("renderer/engine/controller.ts");
  const makeController = (options = {}) => {
    const sdk = fakeSdk();
    const timers = fakeTimers();
    const events = [];
    let commandHandler = null;
    let online = null;
    let loads = 0;
    const tokens = options.tokens ?? ["token-1", "token-2"];
    // What main's engine:getConfig returns (the store); the controller asks again whenever it creates a player.
    const config = { deviceName: "Desk", volume: 0.4 };
    const env = {
      bridge: {
        getToken: options.getToken ?? (async () => (tokens.length ? tokens.shift() : null)),
        getConfig: async () => ({ ...config }),
        emit: event => events.push(plain(event)),
        onCommand: callback => {
          commandHandler = callback;
          return () => {};
        }
      },
      loadSdk: async () => {
        loads++;
        if (loads <= (options.failLoads ?? 0)) throw new Error("network");
        return { Player: sdk.Player };
      },
      onOnline: listener => (online = listener),
      setTimeout: timers.setTimeout,
      clearTimeout: timers.clearTimeout
    };
    const controller = new EngineController(env);
    const command = async value => {
      commandHandler(value);
      await tick();
    };
    return { controller, sdk, timers, events, command, config, online: () => online(), loads: () => loads };
  };

  {
    const t = makeController();
    await t.controller.start();
    await tick();
    assert.deepEqual(t.events.slice(0, 2), [{ type: "loaded" }, { type: "sdkReady" }]);
    const [player] = t.sdk.players;
    assert.equal(player.options.name, "Desk");
    assert.equal(player.options.volume, 0.4);
    assert.equal(player.options.enableMediaSession, true);
    assert.deepEqual(player.calls, ["connect"]);
    // getOAuthToken asks main for a fresh token every time.
    const received = [];
    player.options.getOAuthToken(token => received.push(token));
    player.options.getOAuthToken(token => received.push(token));
    await tick();
    assert.deepEqual(received, ["token-1", "token-2"]);
    player.options.getOAuthToken(token => received.push(token));
    await tick();
    assert.deepEqual(t.events.at(-1), { type: "error", kind: "authentication", message: "no-token" });

    // Commands before "ready" fail fast.
    await t.command({ type: "player", requestId: 1, action: "pause" });
    assert.deepEqual(t.events.at(-1), { type: "result", requestId: 1, ok: false });

    player.fire("ready", { device_id: DEVICE });
    assert.deepEqual(t.events.at(-1), { type: "ready", deviceId: DEVICE });
    player.fire("player_state_changed", sdkState());
    assert.equal(t.events.at(-1).type, "playerState");
    assert.equal(t.events.at(-1).state.track.name, "One");
    player.fire("player_state_changed", null);
    assert.deepEqual(t.events.at(-1), { type: "playerState", state: null });
    for (const [event, kind] of [
      ["initialization_error", "initialization"],
      ["authentication_error", "authentication"],
      ["account_error", "account"],
      ["playback_error", "playback"]
    ]) {
      player.fire(event, { message: `${event} text` });
      assert.deepEqual(t.events.at(-1), { type: "error", kind, message: `${event} text` });
    }
    player.fire("autoplay_failed");
    assert.deepEqual(t.events.at(-1), { type: "error", kind: "autoplay", message: "autoplay_failed" });

    // Player calls answer with a result.
    await t.command({ type: "player", requestId: 2, action: "togglePlay" });
    await t.command({ type: "player", requestId: 3, action: "seek", value: 42_000 });
    await t.command({ type: "player", requestId: 4, action: "setVolume", value: 0.25 });
    await t.command({ type: "player", requestId: 5, action: "nextTrack" });
    await t.command({ type: "player", requestId: 6, action: "previousTrack" });
    assert.deepEqual(player.calls.slice(1), ["togglePlay", "seek:42000", "setVolume:0.25", "nextTrack", "previousTrack"]);
    assert.deepEqual(
      t.events.filter(event => event.type === "result").map(event => [event.requestId, event.ok]),
      [
        [1, false],
        [2, true],
        [3, true],
        [4, true],
        [5, true],
        [6, true]
      ]
    );
    player.fail = "pause";
    await t.command({ type: "player", requestId: 7, action: "pause" });
    assert.deepEqual(t.events.at(-1), { type: "result", requestId: 7, ok: false });
    await t.command({ type: "setName", name: "Office" });
    assert.ok(player.calls.includes("setName:Office"));

    // not_ready: the SDK gets a moment to reconnect by itself, then the engine reconnects.
    player.fire("not_ready", { device_id: DEVICE });
    assert.deepEqual(t.events.at(-1), { type: "notReady", deviceId: DEVICE });
    const [timer] = [...t.timers.timers.values()];
    assert.equal(timer.ms, NOT_READY_RECONNECT_MS);
    await t.timers.runAll();
    assert.deepEqual(player.calls.slice(-2), ["disconnect", "connect"]);

    // Recreate: the old player is dropped (listeners removed, disconnected) and a new one uses main's current name
    // and saved volume (engine.volume).
    t.config.deviceName = "Office";
    t.config.volume = 0.2;
    await t.command({ type: "reconnect", recreate: true });
    assert.equal(t.sdk.players.length, 2);
    assert.equal(Object.keys(player.listeners).length, 0);
    assert.equal(player.calls.at(-1), "disconnect");
    assert.equal(t.sdk.players[1].options.name, "Office");
    assert.equal(t.sdk.players[1].options.volume, 0.2, "a recreated player starts at the saved volume, not 100%");
    // Events from the old player are ignored.
    player.fire?.("ready", { device_id: "old" });
    assert.notDeepEqual(t.events.at(-1), { type: "ready", deviceId: "old" });

    // Back online without a device: reconnect.
    const before = t.sdk.players[1].calls.length;
    t.online();
    await tick();
    assert.ok(t.sdk.players[1].calls.length > before);
  }
  {
    // The SDK script fails to load (offline): retried with backoff, reported after two failures.
    const t = makeController({ failLoads: 2 });
    await t.controller.start();
    assert.equal(t.loads(), 1);
    assert.ok(!t.events.some(event => event.type === "error"));
    await t.timers.runAll();
    assert.equal(t.loads(), 2);
    assert.equal(t.events.at(-1).kind, "initialization");
    assert.match(t.events.at(-1).message, /^sdk-load/);
    await t.timers.runAll();
    assert.equal(t.loads(), 3);
    assert.equal(t.events.at(-1).type, "sdkReady");
    assert.equal(t.sdk.players.length, 1);
  }
  {
    // connect() resolving false is retried.
    const t = makeController();
    const original = t.sdk.Player.prototype.connect;
    let attempts = 0;
    t.sdk.Player.prototype.connect = async function () {
      attempts++;
      return attempts > 1;
    };
    await t.controller.start();
    await tick();
    assert.equal(attempts, 1);
    await t.timers.runAll(); // grace period for an SDK error
    await t.timers.runAll(); // backoff
    assert.equal(attempts, 2);
    t.sdk.Player.prototype.connect = original;
  }
  {
    // connect() resolving false because the SDK rejected the token is left to main (no "offline" retry).
    const t = makeController();
    t.sdk.Player.prototype.connect = async function () {
      setTimeout(() => this.fire("authentication_error", { message: "Authentication failed" }), 1);
      return false;
    };
    await t.controller.start();
    await tick(10);
    await t.timers.runAll();
    assert.equal(t.timers.timers.size, 0, "no retry scheduled");
    assert.ok(!t.events.some(event => event.message === "connect-failed"));
    assert.equal(t.events.at(-1).kind, "authentication");
  }
  {
    // The player is rebuilt while the old player's connect() is still pending (offline): the new one still connects.
    const t = makeController();
    let releaseFirst = null;
    t.sdk.Player.prototype.connect = function () {
      this.calls.push("connect");
      if (!releaseFirst) return new Promise(resolve => (releaseFirst = resolve));
      return Promise.resolve(true);
    };
    void t.controller.start();
    await tick();
    assert.equal(t.sdk.players.length, 1);
    assert.ok(releaseFirst, "the first connect() is pending");
    await t.command({ type: "reconnect", recreate: true });
    assert.equal(t.sdk.players.length, 2);
    assert.deepEqual(t.sdk.players[1].calls, ["connect"], "the new player connects although the old connect() hangs");
    releaseFirst(false);
    await tick();
    await t.timers.runAll();
    assert.equal(t.sdk.players.length, 2, "the old connect() result is ignored");
    t.sdk.players[1].fire("ready", { device_id: DEVICE });
    assert.deepEqual(t.events.at(-1), { type: "ready", deviceId: DEVICE });
    // A further reconnect is not blocked by a stale "connecting" flag.
    await t.command({ type: "reconnect", recreate: false });
    assert.deepEqual(t.sdk.players[1].calls.slice(-2), ["disconnect", "connect"]);
  }
  console.log("PASS: the engine page loads the SDK, forwards its events, runs player calls and reconnects");

  // The engine page's CSP is exactly ENGINE_CSP: no local WebSockets in the shipped page.
  {
    const { ENGINE_CSP } = await load("main/engine/session.ts");
    const html = require("node:fs").readFileSync(path.join(__dirname, "../src/renderer/engine/index.html"), "utf8");
    const csp = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1];
    assert.equal(csp, ENGINE_CSP);
    assert.ok(!/ws:\/\/(localhost|127\.0\.0\.1)/.test(csp));
  }
  console.log("PASS: the engine page's CSP matches ENGINE_CSP and allows no local WebSockets");

  // Transient token failures (offline) are retried with backoff and never reported as an authentication error.
  {
    let attempts = 0;
    const t = makeController({
      getToken: async () => {
        if (++attempts <= 2) throw new Error("token-unavailable");
        return "token-ok";
      }
    });
    await t.controller.start();
    await tick();
    const [player] = t.sdk.players;
    const received = [];
    player.options.getOAuthToken(token => received.push(token));
    await tick();
    assert.deepEqual(received, [], "no token yet");
    assert.ok(!t.events.some(event => event.type === "error" && event.kind === "authentication"), "a network failure is not an authentication error");
    await t.timers.runAll();
    await t.timers.runAll();
    assert.deepEqual(received, ["token-ok"], "the token request is retried until main can answer");
    assert.equal(attempts, 3);
    assert.ok(!t.events.some(event => event.type === "error" && event.kind === "authentication"));
  }
  console.log("PASS: a transient token failure is retried without an authentication error");

  // Widevine: a failed installation (offline on first run) is retried by the next call; success is cached.
  {
    let attempts = 0;
    const { waitForWidevine } = await load("main/engine/widevine.ts", {
      electron: {
        components: {
          WIDEVINE_CDM_ID: "widevine",
          whenReady: async () => {
            if (++attempts === 1) throw new Error("offline");
          },
          status: () => ({ widevine: { status: "ready", version: "4.10" } })
        }
      }
    });
    const values = {};
    const store = { get: key => values[key], set: (key, value) => (values[key] = value) };
    assert.equal(await waitForWidevine(store), false);
    assert.equal(values.widevineStatus.state, "error");
    assert.equal(await waitForWidevine(store), true);
    assert.equal(values.widevineStatus.state, "ready");
    assert.equal(await waitForWidevine(store), true);
    assert.equal(attempts, 2);
  }
  console.log("PASS: a Widevine installation failure is retried; success is cached");

  // engineCanBecomeReady: what decides whether the official app is the fallback.
  assert.equal(engine.engineCanBecomeReady({ state: "starting" }), true);
  assert.equal(engine.engineCanBecomeReady({ state: "waitingForWidevine" }), true);
  assert.equal(engine.engineCanBecomeReady({ state: "notReady" }), true);
  assert.equal(engine.engineCanBecomeReady({ state: "unsupported" }), false);
  assert.equal(engine.engineCanBecomeReady({ state: "needsConsent" }), false);
  assert.equal(engine.engineCanBecomeReady({ state: "error", error: "account" }), false);
  assert.equal(engine.engineCanBecomeReady({ state: "error", error: "playback" }), true);
  assert.equal(engine.engineCanBecomeReady(null), false);

  // ---------------------------------------------------------------- host (Electron mocked)
  const windows = [];
  class FakeContents extends EventEmitter {
    constructor() {
      super();
      this.sent = [];
      this.mainFrame = { framesInSubtree: [], url: "file:///app/engine/index.html" };
      this.mainFrame.framesInSubtree = [this.mainFrame];
    }
    send(channel, payload) {
      this.sent.push([channel, plain(payload)]);
    }
    isDestroyed() {
      return false;
    }
    setWindowOpenHandler() {}
  }
  class FakeWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.webContents = new FakeContents();
      this.destroyed = false;
      windows.push(this);
    }
    loadFile() {
      return Promise.resolve();
    }
    loadURL() {
      return Promise.resolve();
    }
    isDestroyed() {
      return this.destroyed;
    }
    destroy() {
      this.destroyed = true;
      this.emit("closed");
    }
  }
  const powerMonitor = new EventEmitter();
  const hostElectron = {
    BrowserWindow: FakeWindow,
    powerMonitor,
    session: { fromPartition: () => ({ setUserAgent() {}, setPermissionCheckHandler() {}, setPermissionRequestHandler() {} }) },
    components: { WIDEVINE_CDM_ID: "widevine", whenReady: async () => {}, status: () => ({ widevine: { status: "ready", version: "4.10" } }) }
  };
  const { EngineHost } = await load("main/engine/host.ts", { electron: hostElectron });
  const storeValues = {
    "engine.enabled": true,
    "engine.autoActivate": true,
    "engine.deviceName": "Spotlight Desktop",
    "engine.volume": 80,
    "audio.outputDeviceId": null
  };
  const memory = {};
  const hostAccount = Object.assign(new EventEmitter(), {
    signedIn: true,
    scopes: true,
    tokenCalls: [],
    isSignedIn() {
      return this.signedIn;
    },
    hasEngineScopes() {
      return this.scopes;
    },
    async getAccessToken(force) {
      this.tokenCalls.push(!!force);
      return "access";
    }
  });
  const host = new EngineHost({
    store: { get: key => storeValues[key], onDidChange: () => () => {} },
    memoryStore: { get: key => memory[key], set: (key, value) => (memory[key] = value) },
    account: hostAccount,
    preload: "/app/engine/preload.cjs",
    page: { file: "/app/engine/index.html" },
    packaged: true,
    devTools: () => false,
    isQuitting: () => false
  });
  host.start();
  await host.sync();
  assert.equal(windows.length, 1);
  const window = windows[0];
  assert.equal(window.options.show, false);
  assert.equal(window.options.webPreferences.sandbox, true);
  assert.equal(window.options.webPreferences.contextIsolation, true);
  assert.equal(window.options.webPreferences.partition, "persist:engine");
  assert.equal(memory.engineStatus.state, "starting");
  assert.deepEqual(plain(host.getConfig()), { deviceName: "Spotlight Desktop", volume: 0.8 });
  assert.equal(await host.getToken(), "access");

  // control() before ready fails without sending anything.
  assert.equal(await host.control("pause"), false);
  const ready = host.whenReady(1000);
  host.crashes = [Date.now(), Date.now()];
  host.handleEvent({ type: "ready", deviceId: DEVICE });
  assert.equal(host.crashes.length, 2, "registering does not reset the crash limit (crashes age out instead)");
  host.crashes = [];
  assert.equal(await ready, DEVICE);
  assert.equal(memory.engineStatus.state, "ready");
  assert.equal(host.playerState, null);
  host.handleEvent({ type: "playerState", state: engine.engineStateFromSdk(sdkState()) });
  assert.equal(host.playerState.track.name, "One");

  // control() round trip through engine:command / result.
  const pending = host.control("seek", 1234.5);
  const [channel, sent] = window.webContents.sent.at(-1);
  assert.equal(channel, "engine:command");
  assert.deepEqual(sent, { type: "player", requestId: sent.requestId, action: "seek", value: 1234 });
  host.handleEvent({ type: "result", requestId: sent.requestId, ok: true });
  assert.equal(await pending, true);
  assert.equal(await host.control("setVolume", Number.NaN), false);
  const timedOut = await host.control("pause", undefined, 10);
  assert.equal(timedOut, "timeout", "no answer is reported as a timeout, not as a failure (the call may have happened)");

  // recover() is throttled right after registering, then recreates the player.
  host.recover("test");
  assert.equal(host.deviceId, DEVICE, "no recovery within the grace period");
  host.readyAt -= 60_000; // (the bundle runs with the VM's own Date)
  const notReady = [];
  host.on("notReady", id => notReady.push(id));
  host.recover("test");
  assert.equal(host.deviceId, null);
  assert.deepEqual(notReady, [DEVICE]);
  assert.deepEqual(window.webContents.sent.at(-1), ["engine:command", { type: "reconnect", recreate: true }]);
  host.recover("test again");

  // Transient offline errors are not fatal; Premium is.
  host.handleEvent({ type: "error", kind: "initialization", message: "sdk-load: network" });
  assert.equal(memory.engineStatus.state, "notReady");
  host.handleEvent({ type: "sdkReady" });
  assert.equal(memory.engineStatus.state, "starting");
  host.handleEvent({ type: "error", kind: "initialization", message: "Failed to initialize player" });
  assert.equal(memory.engineStatus.state, "error");
  assert.equal(memory.engineStatus.message, "Built-in player unavailable: play on another device.");
  assert.equal(await host.whenReady(1000), null, "an initialization failure is final");
  host.handleEvent({ type: "error", kind: "account", message: "premium" });
  assert.match(memory.engineStatus.message, /Premium/);

  // authentication_error with the right scopes: refresh the token and recreate, twice, then give up.
  hostAccount.tokenCalls.length = 0;
  host.handleEvent({ type: "error", kind: "authentication", message: "Invalid token scopes." });
  await tick();
  assert.deepEqual(hostAccount.tokenCalls, [true]);
  assert.deepEqual(window.webContents.sent.at(-1), ["engine:command", { type: "reconnect", recreate: true }]);
  host.handleEvent({ type: "error", kind: "authentication", message: "repeated right away" });
  assert.deepEqual(hostAccount.tokenCalls, [true], "one rejected connection is counted once");
  host.lastAuthErrorAt = 0;
  host.handleEvent({ type: "error", kind: "authentication", message: "again" });
  await tick();
  host.lastAuthErrorAt = 0;
  host.handleEvent({ type: "error", kind: "authentication", message: "and again" });
  await tick();
  assert.equal(memory.engineStatus.state, "error");
  assert.equal(memory.engineStatus.error, "authentication");
  // Signing in again retries.
  hostAccount.emit("signedIn");
  await host.sync();
  assert.equal(memory.engineStatus.state, "starting");

  // Signing in again on top of a session with the engine scopes keeps the engine (and its token) alive, so a
  // cancelled sign-in does not leave it stopped.
  hostAccount.signedIn = false;
  hostAccount.status = { state: "signingIn" };
  assert.equal(await host.getToken(), "access");
  await host.sync();
  assert.equal(window.destroyed, false, "the engine keeps running while the user signs in again");
  assert.equal(memory.engineStatus.state, "starting");
  hostAccount.signedIn = true;
  hostAccount.status = { state: "signedIn" };

  // Missing scopes: the window closes and the user is asked to sign in again.
  hostAccount.scopes = false;
  host.handleEvent({ type: "error", kind: "authentication", message: "Invalid token scopes." });
  await host.sync();
  assert.equal(memory.engineStatus.state, "needsConsent");
  assert.equal(window.destroyed, true);
  assert.equal(await host.getToken(), null);
  await host.stop();
  console.log("PASS: the host tracks readiness, answers player calls, recovers, and reports Widevine/Premium/sign-in problems");

  // Host: transient token failures, crash cap with a slow retry, unresponsive window, resume, forced recovery.
  {
    const account = Object.assign(new EventEmitter(), {
      signedIn: true,
      failure: null,
      isSignedIn() {
        return this.signedIn;
      },
      hasEngineScopes: () => true,
      async getAccessToken() {
        if (this.failure) throw this.failure;
        return "access";
      }
    });
    const memory2 = {};
    const host2 = new EngineHost({
      store: { get: key => storeValues[key], onDidChange: () => () => {} },
      memoryStore: { get: key => memory2[key], set: (key, value) => (memory2[key] = value) },
      account,
      preload: "/app/engine/preload.cjs",
      page: { file: "/app/engine/index.html" },
      packaged: true,
      devTools: () => false,
      isQuitting: () => false
    });
    host2.start();
    await host2.sync();
    const firstWindow = windows.at(-1);

    // A network problem rejects (the page retries); a rejected sign-in answers null (authentication error).
    account.failure = Object.assign(new Error("offline"), { name: "SpotifyApiError", code: "NETWORK" });
    await assert.rejects(host2.getToken(), /token-unavailable/);
    account.failure = Object.assign(new Error("busy"), { name: "SpotifyApiError", code: "SERVER_ERROR" });
    await assert.rejects(host2.getToken(), /token-unavailable/);
    account.failure = new Error("fetch failed");
    await assert.rejects(host2.getToken(), /token-unavailable/, "an unexpected failure (timeout) is transient too");
    account.failure = Object.assign(new Error("revoked"), { name: "SpotifyApiError", code: "UNAUTHORIZED" });
    assert.equal(await host2.getToken(), null);
    account.failure = null;
    assert.equal(await host2.getToken(), "access");

    // Unresponsive for 15 s: the window is destroyed and recreated. Responding again cancels that.
    firstWindow.webContents.emit("unresponsive");
    assert.ok(host2.unresponsiveTimer, "a restart is scheduled");
    firstWindow.webContents.emit("responsive");
    assert.equal(host2.unresponsiveTimer, null);
    firstWindow.webContents.emit("unresponsive");
    assert.equal(host2.unresponsiveTimer._idleTimeout, 15_000);
    host2.unresponsiveTimer._onTimeout();
    assert.equal(firstWindow.destroyed, true, "an engine window that stays unresponsive is closed");
    assert.equal(host2.restartTimer._idleTimeout, 1_000, "and recreated shortly");
    clearTimeout(host2.restartTimer);
    host2.crashes = [];
    await host2.sync();
    assert.equal(windows.at(-1) === firstWindow, false);

    // More than three crashes a minute: stop restarting quickly, but try again in five minutes.
    for (let crash = 0; crash < 4; crash++) {
      windows.at(-1).webContents.emit("render-process-gone", {}, { reason: "crashed", exitCode: 1 });
      if (crash < 3) {
        assert.equal(host2.restartTimer._idleTimeout, 1_000);
        clearTimeout(host2.restartTimer);
        await host2.sync();
      }
    }
    assert.equal(memory2.engineStatus.state, "error");
    assert.match(memory2.engineStatus.message, /few minutes/);
    assert.equal(host2.restartTimer._idleTimeout, 300_000, "a slow retry is scheduled after too many crashes");
    clearTimeout(host2.restartTimer);
    host2.crashes = [];
    await host2.sync();
    assert.equal(memory2.engineStatus.state, "starting", "the slow retry creates the engine again");

    // Waking up from sleep while registered: the provider is told (device list and SDK state may be stale).
    host2.handleEvent({ type: "ready", deviceId: DEVICE });
    let resumed = 0;
    host2.on("resumed", () => resumed++);
    powerMonitor.emit("resume");
    assert.equal(host2.resumeNotifyTimer._idleTimeout, 2_000);
    host2.resumeNotifyTimer._onTimeout();
    assert.equal(resumed, 1);

    // Forced recovery (Spotify answered 404 for the device) ignores the grace period but not a repeat within 15 s.
    const gone = [];
    host2.on("notReady", id => gone.push(id));
    host2.recover("404");
    assert.deepEqual(gone, [], "unforced recovery waits for the grace period after registering");
    host2.recover("404", true);
    assert.deepEqual(gone, [DEVICE]);
    host2.handleEvent({ type: "ready", deviceId: DEVICE });
    host2.recover("404 again", true);
    assert.deepEqual(gone, [DEVICE], "forced recoveries are at least 15 seconds apart");
    await host2.stop();
  }
  console.log("PASS: the host retries transient token failures, restarts hung or crashed engines and tells the provider about sleep");

  // Provider: the engine is picked after the preferred and the active device, before other computers.
  const electron = { shell: { openExternal: async () => {} } };
  const { default: ConnectProvider, pickDevice } = await load("main/playback/connect-provider.ts", { electron });
  const devices = [
    { id: "phone", name: "Phone", type: "Smartphone" },
    { id: "pc", name: "Official app", type: "Computer" },
    { id: DEVICE, name: "Spotlight Desktop", type: "Computer" }
  ];
  assert.equal(pickDevice(devices, null, DEVICE).id, DEVICE);
  assert.equal(pickDevice(devices, "phone", DEVICE).id, "phone");
  assert.equal(pickDevice([...devices.slice(0, 2), { ...devices[2] }, { id: "tv", name: "TV", type: "TV", active: true }], null, DEVICE).id, "tv");
  assert.equal(pickDevice(devices, null, null).id, "pc");
  console.log("PASS: device picking prefers the chosen device, then the active one, then the built-in engine");

  // Provider: the engine's device is flagged in the device list.
  const fakeEngine = Object.assign(new EventEmitter(), {
    enabled: true,
    autoActivate: true,
    deviceId: DEVICE,
    status: { state: "ready", deviceId: DEVICE },
    whenReady: async () => DEVICE
  });
  const account = Object.assign(new EventEmitter(), {
    api: { getDevices: async () => devices.map(device => ({ id: device.id, name: device.name, type: device.type, is_active: false, is_restricted: false })) },
    isSignedIn: () => true,
    hasSession: () => true,
    restore: async () => {},
    setIssue() {}
  });
  const settings = {};
  const provider = new ConnectProvider({ store: { get: key => settings[key], set() {} }, memoryStore: { get() {}, set() {} }, engine: fakeEngine }, account);
  const listed = await provider.listDevices();
  assert.equal(listed.find(device => device.id === DEVICE).isEngine, true);
  assert.equal(listed.find(device => device.id === "pc").isEngine, undefined);
  console.log("PASS: the built-in engine is marked in the device list");

  // Provider + engine: instant state from the SDK, SDK commands while active, auto-activation and recovery.
  {
    const calls = [];
    let playback = null;
    let listed = devices;
    const engineEmitter = new EventEmitter();
    const controlResults = { ok: true };
    const engineFake = Object.assign(engineEmitter, {
      enabled: true,
      autoActivate: true,
      deviceId: DEVICE,
      status: { state: "ready", deviceId: DEVICE, deviceName: "Spotlight Desktop" },
      playerState: null,
      controls: [],
      recovered: [],
      whenReady: async () => DEVICE,
      async control(action, value) {
        this.controls.push(value === undefined ? action : `${action}:${value}`);
        return controlResults.ok;
      },
      recover(reason) {
        this.recovered.push(reason);
      }
    });
    const providerAccount = Object.assign(new EventEmitter(), {
      api: {
        getPlaybackState: async () => playback,
        getDevices: async () => listed.map(device => ({ id: device.id, name: device.name, type: device.type, is_active: false, is_restricted: false })),
        transferPlayback: async (id, play) => calls.push(`transfer:${id}:${play}`),
        getQueue: async () => null,
        libraryContains: async () => [true],
        play: async (body, id) => calls.push(`play:${id ?? ""}`),
        pause: async () => calls.push("pause"),
        next: async () => calls.push("next"),
        previous: async () => calls.push("previous"),
        seek: async ms => calls.push(`seek:${ms}`),
        setVolume: async volume => calls.push(`volume:${volume}`)
      },
      isSignedIn: () => true,
      hasSession: () => true,
      restore: async () => {},
      setIssue() {}
    });
    const snapshots = [];
    const values = { "connect.autoTransfer": true };
    const engineProvider = new ConnectProvider(
      { store: { get: key => values[key], set: (key, value) => (values[key] = value) }, memoryStore: { get() {}, set() {} }, engine: engineFake },
      providerAccount
    );
    engineProvider.on("snapshot", snapshot => snapshots.push(plain(snapshot)));
    await engineProvider.start();
    await tick(50);
    // Nothing active anywhere: the engine becomes the active device (paused) on startup.
    assert.ok(calls.includes(`transfer:${DEVICE}:false`), `startup activation: ${calls}`);

    // A preferred device that is available wins over the engine.
    calls.length = 0;
    values["connect.preferredDeviceId"] = "phone";
    engineFake.emit("ready", DEVICE);
    await tick(20);
    assert.ok(!calls.some(call => call.startsWith(`transfer:${DEVICE}`)));
    delete values["connect.preferredDeviceId"];

    // Something is active elsewhere: the engine does not take over.
    playback = { is_playing: true, progress_ms: 0, item: null, device: { id: "phone", name: "Phone", type: "Smartphone", is_active: true } };
    engineFake.emit("ready", DEVICE);
    await tick(20);
    assert.ok(!calls.some(call => call.startsWith("transfer:")));
    playback = null;

    // player_state_changed from the engine is published right away, with Up Next from next_tracks.
    snapshots.length = 0;
    engineFake.playerState = engine.engineStateFromSdk(sdkState());
    engineFake.emit("playerState", engineFake.playerState);
    await tick(20);
    const merged = Object.assign({}, ...snapshots);
    assert.equal(merged.track.title, "One");
    assert.equal(merged.track.artworkUrl, "https://i.scdn.co/image/large");
    assert.equal(merged.state, "playing");
    assert.equal(merged.repeat, "context");
    assert.equal(merged.device.isEngine, true);
    assert.deepEqual(
      merged.queue.items.map(item => item.title),
      ["One", "Two", "Three"]
    );
    assert.ok(merged.progressMs >= 1000 && merged.progressMs < 3500);
    assert.equal(merged.track.liked, true, "liked status is fetched from the Web API");

    // Commands go to the SDK while the engine is active.
    calls.length = 0;
    await engineProvider.execute({ type: "pause" });
    await engineProvider.execute({ type: "next" });
    await engineProvider.execute({ type: "seekTo", positionMs: 5000 });
    await engineProvider.execute({ type: "setVolume", volume: 30 });
    assert.deepEqual(engineFake.controls, ["pause", "nextTrack", "seek:5000", "setVolume:0.3"]);
    assert.deepEqual(calls, [], "no Web API player calls while the SDK handles them");

    // The SDK call fails: fall back to the Web API.
    controlResults.ok = false;
    await engineProvider.execute({ type: "previous" });
    assert.deepEqual(calls, ["previous"]);

    // Track change: the existing queue is shifted instead of rebuilt.
    snapshots.length = 0;
    engineFake.playerState = engine.engineStateFromSdk(
      sdkState({ track_window: { current_track: sdkTrack(ID2, "Two"), previous_tracks: [], next_tracks: [sdkTrack(ID3, "Three")] } })
    );
    engineFake.emit("playerState", engineFake.playerState);
    await tick(20);
    const shifted = Object.assign({}, ...snapshots);
    assert.equal(shifted.track.title, "Two");
    assert.deepEqual(
      shifted.queue.items.map(item => item.title),
      ["Two", "Three"]
    );

    // Playback left the engine: commands use the Web API again.
    controlResults.ok = true;
    engineFake.playerState = null;
    engineFake.emit("playerState", null);
    calls.length = 0;
    engineFake.controls.length = 0;
    await engineProvider.execute({ type: "pause" });
    assert.deepEqual(engineFake.controls, []);
    assert.deepEqual(calls, ["pause"]);

    // The engine vanished from /me/player/devices: ask the host to recreate it, but only after two lists in a row
    // miss it (the endpoint sometimes returns incomplete lists), and never while the SDK is playing.
    listed = devices.filter(device => device.id !== DEVICE);
    engineFake.playerState = engine.engineStateFromSdk(sdkState());
    await engineProvider.listDevices();
    await engineProvider.listDevices();
    await engineProvider.listDevices();
    await tick();
    assert.deepEqual(engineFake.recovered, [], "a playing engine is never torn down because of a device list");
    engineFake.playerState = null;
    await engineProvider.listDevices();
    await tick();
    assert.deepEqual(engineFake.recovered, [], "one incomplete list is not enough");
    listed = devices;
    await engineProvider.listDevices();
    listed = devices.filter(device => device.id !== DEVICE);
    await engineProvider.listDevices();
    await tick();
    assert.deepEqual(engineFake.recovered, [], "the miss count restarts when the engine is listed again");
    await engineProvider.listDevices();
    await tick();
    assert.deepEqual(engineFake.recovered, ["not listed in /me/player/devices"]);
    await engineProvider.stop();
    assert.equal(values["engine.volume"], 30, "the engine's volume is saved for the next player");
  }

  // Another device (the official app) is active while the idle engine still holds an old SDK state: pause and play
  // must go to the Web API for that device, never to the SDK (it would do nothing / start the engine's old track).
  {
    const calls = [];
    const officialTrack = {
      uri: `spotify:track:${ID3}`,
      id: ID3,
      name: "Official",
      duration_ms: 180_000,
      artists: [{ name: "A" }],
      album: { name: "B", images: [] }
    };
    let playback = { is_playing: true, progress_ms: 1000, item: officialTrack, device: { id: "pc", name: "Official app", type: "Computer", is_active: true } };
    const idleEngine = Object.assign(new EventEmitter(), {
      enabled: true,
      autoActivate: true,
      deviceId: DEVICE,
      status: { state: "ready", deviceId: DEVICE, deviceName: "Spotlight Desktop" },
      // Stale: the SDK kept its last (paused) track after playback moved to the official app.
      playerState: engine.engineStateFromSdk(sdkState({ paused: true })),
      controls: [],
      whenReady: async () => DEVICE,
      async control(action) {
        this.controls.push(action);
        return true;
      },
      recover() {}
    });
    const routingAccount = Object.assign(new EventEmitter(), {
      api: {
        getPlaybackState: async () => playback,
        getDevices: async () =>
          devices.map(device => ({ id: device.id, name: device.name, type: device.type, is_active: device.id === "pc", is_restricted: false })),
        transferPlayback: async (id, play) => calls.push(`transfer:${id}:${play}`),
        getQueue: async () => null,
        libraryContains: async () => [false],
        play: async (body, id) => calls.push(`play:${id ?? ""}`),
        pause: async id => calls.push(`pause:${id ?? ""}`),
        next: async () => calls.push("next"),
        previous: async () => calls.push("previous"),
        seek: async ms => calls.push(`seek:${ms}`),
        setVolume: async volume => calls.push(`volume:${volume}`)
      },
      isSignedIn: () => true,
      hasSession: () => true,
      restore: async () => {},
      setIssue() {}
    });
    const routingValues = { "connect.autoTransfer": true };
    const routing = new ConnectProvider(
      { store: { get: key => routingValues[key], set: (key, value) => (routingValues[key] = value) }, memoryStore: { get() {}, set() {} }, engine: idleEngine },
      routingAccount
    );
    await routing.start();
    await tick(50);
    // The SDK re-emits its stale paused state after the poll: it must not claim the active device.
    idleEngine.emit("playerState", idleEngine.playerState);
    await tick(20);
    calls.length = 0;
    await routing.execute({ type: "pause" });
    await routing.execute({ type: "play" });
    await routing.execute({ type: "next" });
    assert.deepEqual(idleEngine.controls, [], "no SDK calls while another device is active");
    assert.deepEqual(calls, ["pause:", "play:", "next"], "Web API calls (Spotify applies them to the active device)");

    // Playback moves to the engine (the SDK reports it playing): commands go to the SDK again.
    playback = {
      is_playing: true,
      progress_ms: 1000,
      item: officialTrack,
      device: { id: DEVICE, name: "Spotlight Desktop", type: "Computer", is_active: true }
    };
    idleEngine.playerState = engine.engineStateFromSdk(sdkState());
    idleEngine.emit("playerState", idleEngine.playerState);
    await tick(20);
    calls.length = 0;
    await routing.execute({ type: "pause" });
    assert.deepEqual(idleEngine.controls, ["pause"]);
    assert.deepEqual(calls, []);

    // A Web API poll (sampled after the engine's last state) shows the official app again: back to the Web API.
    playback = { is_playing: true, progress_ms: 2000, item: officialTrack, device: { id: "pc", name: "Official app", type: "Computer", is_active: true } };
    idleEngine.controls.length = 0;
    await new Promise(resolve => setTimeout(resolve, 5));
    await routing.poll();
    calls.length = 0;
    await routing.execute({ type: "pause" });
    assert.deepEqual(idleEngine.controls, []);
    assert.deepEqual(calls, ["pause:"]);
    await routing.stop();
    console.log("PASS: commands use the Web API for the active device unless the built-in engine is the active device");
  }

  // The official app is still the fallback when the engine is on but cannot run (here: no Widevine).
  {
    const opened = [];
    const launchElectron = { shell: { openExternal: async url => opened.push(url) } };
    const { default: LaunchProvider } = await load("main/playback/connect-provider.ts", { electron: launchElectron });
    const deadEngine = Object.assign(new EventEmitter(), {
      enabled: true,
      autoActivate: true,
      deviceId: null,
      status: { state: "unsupported" },
      playerState: null,
      whenReady: async () => null,
      control: async () => false,
      recover() {}
    });
    const launchAccount = Object.assign(new EventEmitter(), {
      api: {
        getPlaybackState: async () => null,
        getDevices: async () => [],
        transferPlayback: async () => {}
      },
      isSignedIn: () => true,
      hasSession: () => true,
      restore: async () => {},
      setIssue() {}
    });
    const launchValues = { "connect.autoTransfer": true, "connect.launchOfficialApp": true };
    const launchProvider = new LaunchProvider(
      { store: { get: key => launchValues[key], set() {} }, memoryStore: { get() {}, set() {} }, engine: deadEngine },
      launchAccount
    );
    launchProvider.ensureDevice(true).catch(() => {});
    await tick(20);
    assert.deepEqual(opened, ["spotify:"], "the official app is launched when the engine cannot run");
    await launchProvider.stop();
  }
  console.log("PASS: the provider uses the engine's state and SDK calls while it is active, activates it when idle and recovers it");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
