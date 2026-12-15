// Unit tests for the built-in engine seam: the IPC contract validators (src/shared/engine.ts) and the engine parts of
// the playback provider (device picking, engine flag). OWNER: engine agent (extend freely).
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
    state: { paused: false, positionMs: 1234.9, durationMs: -5, trackUri: "spotify:track:4uLU6hMCjMI75M1A2tKUQC", contextUri: "javascript:alert(1)", repeatMode: 7 }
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
    repeatMode: 0
  });
  for (const bad of [null, [], "ready", { type: "unknown" }, { type: "outputs", requestId: 1.5 }]) assert.equal(engine.parseEngineEvent(bad), null);

  // engine:command validation (engine side)
  assert.deepEqual(plain(engine.parseEngineCommand({ type: "setVolume", volume: 0.5 })), { type: "setVolume", volume: 0.5 });
  assert.equal(engine.parseEngineCommand({ type: "setVolume", volume: 2 }), null);
  assert.deepEqual(plain(engine.parseEngineCommand({ type: "setName", name: "  Desk\u0007 " })), { type: "setName", name: "Desk" });
  assert.equal(engine.parseEngineCommand({ type: "setName", name: "" }), null);
  assert.deepEqual(plain(engine.parseEngineCommand({ type: "setSinkId", deviceId: "" })), { type: "setSinkId", deviceId: "" });
  assert.equal(engine.parseEngineCommand({ type: "setSinkId", deviceId: "a\"b" }), null);
  assert.equal(engine.parseEngineCommand({ type: "eval", code: "x" }), null);

  assert.equal(engine.engineVolume(50), 0.5);
  assert.equal(engine.engineVolume(500), 1);
  assert.equal(engine.engineVolume("x"), 1);
  assert.equal(engine.normalizeDeviceName("x".repeat(65)), null);
  assert.equal(engine.ENGINE_DEFAULT_DEVICE_NAME, "Spotlight Desktop");
  assert.ok(!/spotify/i.test(engine.ENGINE_DEFAULT_DEVICE_NAME), "the product name never contains Spotify");
  assert.match(engine.describeEngineStatus({ state: "needsConsent" }), /Sign in again to enable the built-in player/);
  console.log("PASS: engine IPC contract validates events, commands, names and volumes");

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
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
