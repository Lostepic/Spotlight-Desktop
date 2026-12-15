// Provider routing tests: how ConnectProvider (src/main/playback/connect-provider.ts) talks to the Web API and the
// built-in engine when things go wrong: devices flipping, rate limits, missing devices, offline, sleep, failed
// commands. A fake client and a fake engine stand in for Spotify. OWNER: engine-core.
const assert = require("node:assert/strict");
const path = require("node:path");
const vm = require("node:vm");
const { EventEmitter } = require("node:events");

const quietLog = { info() {}, warn() {}, debug() {}, error() {} };

async function load(file, mocks = {}) {
  const { outputFiles } = await require("esbuild").build({
    entryPoints: [path.join(__dirname, "../src/main", file)],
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

const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));
const ID = "4uLU6hMCjMI75M1A2tKUQC";
const ID2 = "7ouMYWpwJ422jRcDASZB7P";
const ID3 = "3n3Ppam7vgaVa1iaRUc9Lp";
const ENGINE_ID = "0123456789abcdef0123456789abcdef01234567";
const NEW_ENGINE_ID = "fedcba9876543210fedcba9876543210fedcba98";

const apiError = (code, extra = {}) => Object.assign(new Error(code), { name: "SpotifyApiError", code, status: 0, ...extra });
const apiTrack = (id = ID, name = "Song") => ({
  type: "track",
  id,
  uri: `spotify:track:${id}`,
  name,
  duration_ms: 200_000,
  artists: [{ name: "Artist" }],
  album: { id: "1DFixLWuPkv3KT3TnV35m3", name: "Album", images: [] }
});
const playbackOn = (device, overrides = {}) => ({
  device: { id: device.id, name: device.name ?? device.id, type: device.type ?? "Computer", is_active: true, volume_percent: 50, supports_volume: true },
  repeat_state: "off",
  shuffle_state: false,
  context: { uri: `spotify:playlist:${ID3}`, type: "playlist" },
  progress_ms: 1000,
  is_playing: true,
  item: apiTrack(),
  ...overrides
});

/** A fake Web API client whose methods record their calls and can be told to fail. */
function fakeApi(log) {
  const api = {
    failures: {},
    playback: null,
    devices: [{ id: "pc", name: "PC", type: "Computer", is_active: false }],
    async call(name, ...args) {
      log.push(args.length ? `${name}:${args.map(arg => (typeof arg === "object" ? JSON.stringify(arg) : arg)).join(",")}` : name);
      const failure = this.failures[name];
      if (failure) {
        const error = typeof failure === "function" ? failure(args) : failure;
        if (error) throw error;
      }
    },
    async getPlaybackState() {
      await this.call("state");
      return this.playback;
    },
    async getQueue() {
      await this.call("queue");
      return null;
    },
    async libraryContains() {
      return [false];
    },
    async getDevices() {
      await this.call("devices");
      return this.devices;
    }
  };
  for (const name of ["play", "pause", "next", "previous", "seek", "setVolume", "setShuffle", "setRepeat", "transferPlayback", "addToQueue"]) {
    api[name] = async function (...args) {
      await this.call(name, ...args.filter(arg => arg !== undefined));
    };
  }
  return api;
}

function fakeAccount(api, options = {}) {
  const account = Object.assign(new EventEmitter(), {
    api,
    issues: [],
    userProfile: { id: "me" },
    signedIn: true,
    usable: undefined,
    isSignedIn() {
      return this.signedIn;
    },
    hasSession: () => true,
    restore: async () => {},
    setIssue(issue, message) {
      this.issues.push(issue ?? (message ? `message:${message}` : null));
    },
    ...options
  });
  if (options.withUsable) account.hasUsableSession = () => account.usable ?? account.signedIn;
  return account;
}

function fakeEngine(extra = {}) {
  return Object.assign(new EventEmitter(), {
    enabled: true,
    autoActivate: true,
    deviceId: ENGINE_ID,
    status: { state: "ready", deviceId: ENGINE_ID, deviceName: "Spotlight Desktop" },
    playerState: null,
    controls: [],
    recovered: [],
    controlResult: true,
    whenReady: async () => ENGINE_ID,
    async control(action, value) {
      this.controls.push(value === undefined ? action : `${action}:${value}`);
      return typeof this.controlResult === "function" ? this.controlResult(action) : this.controlResult;
    },
    recover(reason, force) {
      this.recovered.push(force ? `${reason} (forced)` : reason);
    },
    ...extra
  });
}

(async () => {
  const electron = { shell: { openExternal: async () => {} } };
  const { default: ConnectProvider, POLL_BACKGROUND_MS, POLL_PLAYING_MS } = await load("playback/connect-provider.ts", { electron });
  const engineShared = await load("../shared/engine.ts");

  const sdkTrack = (id, name) => ({
    uri: `spotify:track:${id}`,
    id,
    type: "track",
    media_type: "audio",
    name,
    is_playable: true,
    duration_ms: 200_000,
    album: { uri: "spotify:album:1DFixLWuPkv3KT3TnV35m3", name: "Album", images: [] },
    artists: [{ uri: "spotify:artist:0OdUWJ0sBjDrqHygGUXeCF", name: "Artist" }]
  });
  const sdkState = (overrides = {}) =>
    engineShared.engineStateFromSdk({
      context: { uri: null, metadata: {} },
      disallows: {},
      paused: false,
      loading: false,
      position: 1000,
      duration: 200_000,
      timestamp: Date.now(),
      shuffle: false,
      repeat_mode: 0,
      track_window: { current_track: sdkTrack(ID, "One"), previous_tracks: [], next_tracks: [sdkTrack(ID2, "Two"), sdkTrack(ID3, "Three")] },
      ...overrides
    });

  const make = ({ engine = null, settings = {}, accountOptions = {} } = {}) => {
    const calls = [];
    const api = fakeApi(calls);
    const account = fakeAccount(api, accountOptions);
    const values = { "connect.autoTransfer": true, ...settings };
    const provider = new ConnectProvider(
      { store: { get: key => values[key], set: (key, value) => (values[key] = value) }, memoryStore: { get() {}, set() {} }, engine },
      account
    );
    const snapshots = [];
    provider.on("snapshot", snapshot => snapshots.push(snapshot));
    return { provider, api, account, calls, values, snapshots };
  };

  // ---- 404 "no active device": transfer to a device and retry; the result is reported (executeChecked)
  {
    const t = make();
    t.provider.schedulePoll = () => {};
    await t.provider.start();
    let failedOnce = false;
    t.api.failures.setShuffle = () => {
      if (failedOnce) return null;
      failedOnce = true;
      return apiError("NO_ACTIVE_DEVICE", { status: 404 });
    };
    const result = await t.provider.executeChecked({ type: "setShuffle", shuffle: true });
    assert.deepEqual({ ...result }, { ok: true });
    assert.deepEqual(
      t.calls.filter(call => /^(setShuffle|transferPlayback)/.test(call)),
      ["setShuffle:true", "transferPlayback:pc,false", "setShuffle:true"],
      "no active device: transfer to the available device, then retry"
    );
    await t.provider.stop();
  }

  // ---- Add to queue: appended through the Web API, queue refreshed, no-device retried, failure reported
  {
    const t = make();
    t.provider.schedulePoll = () => {};
    await t.provider.start();
    const uri = `spotify:track:${ID2}`;
    assert.equal((await t.provider.executeChecked({ type: "addToQueue", uri })).ok, true);
    assert.ok(t.calls.includes(`addToQueue:${uri}`));
    assert.ok(t.calls.includes("queue"), "the queue is refreshed so Up Next shows the new song");
    t.api.failures.addToQueue = apiError("RESTRICTED", { status: 403, message: "x" });
    const failed = await t.provider.executeChecked({ type: "addToQueue", uri });
    assert.equal(failed.ok, false);
    assert.match(failed.message, /not available/);
    assert.ok(
      t.account.issues.some(issue => typeof issue === "string" && issue.startsWith("message:")),
      "a failed command is published as a status message"
    );
    await t.provider.stop();
  }

  // ---- 429: the next poll waits for the whole Retry-After
  {
    const t = make();
    await t.provider.start();
    await tick(10);
    t.provider.clearPoll();
    t.api.failures.state = apiError("RATE_LIMITED", { status: 429, retryAfterMs: 8000 });
    t.provider.schedulePoll(0);
    await tick(20);
    const wait = t.provider.pollDueAt - Date.now();
    assert.ok(wait > 7000 && wait <= 8100, `the poll is rescheduled after the Retry-After (${wait} ms)`);
    assert.ok(t.account.issues.includes("rateLimited"));
    await t.provider.stop();
  }

  // ---- stop() during an in-flight poll: nothing is published or scheduled afterwards
  {
    const t = make();
    await t.provider.start();
    await tick(10);
    t.provider.clearPoll();
    let release;
    t.api.getPlaybackState = () => new Promise(resolve => (release = () => resolve(playbackOn({ id: "pc" }))));
    t.provider.schedulePoll(0);
    await tick(20);
    assert.ok(release, "the poll is in flight");
    t.snapshots.length = 0;
    const stopping = t.provider.stop();
    release();
    await stopping;
    assert.deepEqual(t.snapshots, [], "a response that arrives after stop() is dropped");
    assert.equal(t.provider.pollTimer, null, "no poll is scheduled after stop()");
  }

  // ---- The active device flips while a command runs: the straddling poll is discarded, the next one is trusted
  {
    const engine = fakeEngine();
    const t = make({ engine });
    t.provider.schedulePoll = () => {};
    await t.provider.start();
    engine.playerState = sdkState();
    engine.emit("playerState", engine.playerState);
    await tick(20);
    assert.equal(t.provider.engineActiveId(), ENGINE_ID, "the engine is the active device");
    // The command is waiting for the SDK; meanwhile Spotify says the phone is active.
    let answer;
    engine.control = () => new Promise(resolve => (answer = resolve));
    const command = t.provider.execute({ type: "pause" });
    await tick(5);
    t.api.playback = playbackOn({ id: "phone", type: "Smartphone" });
    await t.provider.poll();
    t.snapshots.length = 0;
    answer(true);
    await command;
    assert.ok(!t.snapshots.some(snapshot => snapshot.device?.id === "phone"), "a poll that ran during a command does not change the device");
    t.calls.length = 0;
    engine.control = async () => assert.fail("the SDK is not used once another device is active");
    await tick(5);
    await t.provider.poll();
    await t.provider.execute({ type: "pause" });
    assert.ok(t.calls.includes("pause"), "after the flip commands go to the Web API");
    await t.provider.stop();
  }

  // ---- E5: offline after two failed polls in a row, cleared by the next good one
  {
    const t = make();
    t.provider.schedulePoll = () => {};
    await t.provider.start();
    t.api.failures.state = apiError("NETWORK", { message: "offline" });
    await t.provider.poll();
    assert.ok(!t.account.issues.includes("offline"), "one failed poll is a blip");
    await t.provider.poll();
    assert.ok(t.account.issues.includes("offline"));
    t.api.failures.state = null;
    t.api.playback = playbackOn({ id: "pc" });
    await t.provider.poll();
    assert.equal(t.account.issues.at(-1), null, "the issue is cleared by a successful poll");
    assert.equal(t.provider.networkFailures, 0);
    await t.provider.stop();
  }

  // ---- E2: polling restarts when a cancelled re-sign-in returns to signedIn; signingIn with a token is usable
  {
    const t = make({ accountOptions: { withUsable: true } });
    const scheduled = [];
    t.provider.schedulePoll = delay => scheduled.push(delay);
    await t.provider.start();
    scheduled.length = 0;
    t.account.emit("status", { state: "signingIn" });
    assert.deepEqual(scheduled, [], "nothing to do while signing in");
    t.account.emit("status", { state: "signedIn" });
    assert.deepEqual(scheduled, [0], "back to signedIn: poll again");
    // Signing in again over a live token: the session is usable.
    t.account.signedIn = false;
    t.account.usable = true;
    t.api.playback = playbackOn({ id: "pc" });
    await t.provider.poll();
    assert.equal(t.provider.fields?.track?.title, "Song", "polls keep running while signingIn with a token");
    t.calls.length = 0;
    await t.provider.execute({ type: "pause" });
    assert.ok(t.calls.includes("pause"), "commands work while signingIn with a token");
    t.account.usable = false;
    t.calls.length = 0;
    await t.provider.execute({ type: "pause" });
    assert.ok(!t.calls.includes("pause"), "no token, no command");
    await t.provider.stop();
  }

  // ---- E9: an SDK skip that times out is not sent again through the Web API
  {
    const engine = fakeEngine();
    const t = make({ engine });
    t.provider.schedulePoll = () => {};
    await t.provider.start();
    engine.playerState = sdkState();
    engine.emit("playerState", engine.playerState);
    await tick(20);
    t.calls.length = 0;
    engine.controlResult = "timeout";
    await t.provider.execute({ type: "next" });
    await t.provider.execute({ type: "previous" });
    assert.deepEqual(
      t.calls.filter(call => call === "next" || call === "previous"),
      [],
      "a timed out skip may have happened: poll, never skip twice"
    );
    engine.controlResult = false;
    await t.provider.execute({ type: "next" });
    assert.ok(t.calls.includes("next"), "an explicit failure falls back to the Web API");
    await t.provider.stop();
  }

  // ---- E3: Spotify says 404 for the engine's device: recreate the engine and retry on its new id
  {
    const engine = fakeEngine();
    const t = make({ engine });
    t.provider.schedulePoll = () => {};
    t.api.devices = [{ id: ENGINE_ID, name: "Spotlight Desktop", type: "Computer", is_active: false }];
    await t.provider.start();
    engine.recover = function (reason, force) {
      this.recovered.push(force ? `${reason} (forced)` : reason);
      this.deviceId = null;
      setTimeout(() => {
        this.deviceId = NEW_ENGINE_ID;
      }, 10);
    };
    engine.whenReady = async function () {
      await tick(30);
      return this.deviceId;
    };
    t.api.failures.play = args => (args.length && String(args[1] ?? args.at(-1)).includes(ENGINE_ID) ? apiError("NOT_FOUND", { status: 404 }) : null);
    // First call has no device id and says "no active device", the second targets the engine, which Spotify has dropped.
    let first = true;
    const baseFailure = t.api.failures.play;
    t.api.failures.play = args => {
      if (first) {
        first = false;
        return apiError("NO_ACTIVE_DEVICE", { status: 404 });
      }
      return baseFailure(args);
    };
    const result = await t.provider.executeChecked({ type: "play" });
    assert.deepEqual([...engine.recovered], ["device not found (404) (forced)"]);
    assert.ok(
      t.calls.some(call => call.startsWith("play") && call.includes(NEW_ENGINE_ID)),
      `retried on the new device: ${t.calls}`
    );
    assert.equal(result.ok, true);
    assert.ok(t.account.issues.includes("startingPlayer"), "the UI is told the player restarts");
    await t.provider.stop();
  }

  // ---- E3: after sleep a stale "playing" state does not hide a dropped engine
  {
    const engine = fakeEngine();
    const t = make({ engine });
    t.provider.schedulePoll = () => {};
    t.api.devices = [{ id: "pc", name: "PC", type: "Computer", is_active: false }]; // the engine is gone from the list
    await t.provider.start();
    engine.playerState = sdkState();
    engine.emit("playerState", engine.playerState);
    await tick(20);
    await t.provider.listDevices();
    await t.provider.listDevices();
    assert.deepEqual([...engine.recovered], [], "while playing (fresh state) an incomplete device list never tears the engine down");
    engine.emit("resumed");
    await tick(3600); // two checks, RESUME_CHECK_GAP_MS apart
    assert.deepEqual([...engine.recovered], ["not listed in /me/player/devices"], "after waking up the stale state no longer protects the engine");
    await t.provider.stop();
  }

  // ---- E14: a long jump in the queue uses the SDK while the engine plays, and does not hammer the API
  {
    const engine = fakeEngine();
    const t = make({ engine });
    t.provider.schedulePoll = () => {};
    await t.provider.start();
    engine.playerState = sdkState();
    engine.emit("playerState", engine.playerState);
    await tick(20);
    t.calls.length = 0;
    await t.provider.execute({ type: "playQueueIndex", index: 2, uri: `spotify:track:${ID3}` });
    assert.deepEqual([...engine.controls], ["nextTrack", "nextTrack"], "the SDK skips, one call per track");
    assert.ok(!t.calls.includes("next"), "no Web API request per skipped track");
    await t.provider.stop();
  }
  {
    // Other device, rate limited: stop skipping and say so.
    const t = make();
    t.provider.schedulePoll = () => {};
    await t.provider.start();
    t.provider.queue = {
      items: [1, 2, 3, 4].map(n => ({ id: `${n}`, uri: `spotify:track:${ID}`.replace(/.$/, String(n)), title: `T${n}`, artists: [], durationMs: 1 })),
      currentIndex: 0
    };
    t.provider.fields = { track: apiTrack(), state: "playing", context: null };
    let nexts = 0;
    t.api.next = async function () {
      nexts++;
      t.provider.rateLimitedUntil = Date.now() + 5000; // Spotify answers 429 after the first skip
      this.call("next");
    };
    await t.provider.execute({ type: "playQueueIndex", index: 3 });
    assert.equal(nexts, 1, "stops after the rate limit instead of sending the remaining skips");
    assert.ok(t.account.issues.includes("rateLimited"));
    await t.provider.stop();
  }

  // ---- E13: slower polls while another device plays and no window shows live progress
  {
    const t = make();
    t.provider.schedulePoll = () => {};
    await t.provider.start();
    t.api.playback = playbackOn({ id: "pc" }, { item: { ...apiTrack(), duration_ms: 600_000 } });
    await t.provider.poll();
    assert.equal(t.provider.nextDelay(), POLL_PLAYING_MS, "1 s while a window shows live progress");
    t.provider.setPollingVisibility(false);
    assert.equal(t.provider.nextDelay(), POLL_BACKGROUND_MS);
    assert.ok(POLL_BACKGROUND_MS >= 3000 && POLL_BACKGROUND_MS <= 5000);
    t.provider.setPollingVisibility(true);
    assert.equal(t.provider.nextDelay(), POLL_PLAYING_MS);
    await t.provider.stop();
  }

  // ---- E7: library pages beyond 50 playlists / albums; search asks for podcasts and episodes
  {
    const t = make();
    t.provider.schedulePoll = () => {};
    await t.provider.start();
    const makePlaylists = (from, count) =>
      Array.from({ length: count }, (_, i) => ({
        uri: `spotify:playlist:${String(from + i).padStart(22, "0")}`,
        name: `List ${from + i}`,
        owner: { display_name: "me" }
      }));
    const requestedOffsets = [];
    t.api.getMyPlaylists = async (limit, offset) => {
      requestedOffsets.push(offset);
      const items = offset === 0 ? makePlaylists(0, 50) : offset === 50 ? makePlaylists(50, 20) : [];
      return { items, next: offset === 0 ? "next" : null, total: 70 };
    };
    t.api.getSavedAlbums = async () => ({ items: [], next: null });
    const library = await t.provider.browse("library");
    assert.deepEqual(requestedOffsets, [0, 50]);
    assert.equal(library.sections[0].items.length, 71, "Liked Songs plus all 70 playlists");
    requestedOffsets.length = 0;
    assert.equal((await t.provider.listPlaylists()).length, 71, "the playlist picker pages too");
    let searchTypes = null;
    t.api.search = async (query, types) => {
      searchTypes = types;
      return { shows: { items: [{ uri: `spotify:show:${ID}`, name: "A Show", publisher: "Pub" }] }, episodes: { items: [] } };
    };
    const found = await t.provider.search("show");
    assert.deepEqual([...searchTypes], ["track", "artist", "album", "playlist", "show", "episode"]);
    assert.equal(found.sections[0].title, "Podcasts");
    await t.provider.stop();
  }

  // ---- E8: album / playlist / artist / Liked Songs pages
  {
    const t = make();
    t.provider.schedulePoll = () => {};
    await t.provider.start();
    t.api.getAlbumTracks = async (id, limit, offset) => ({
      items: [{ ...apiTrack(ID, "Intro"), track_number: 1, album: undefined }, null, { ...apiTrack(ID2, "Outro"), track_number: 2 }],
      next: offset === 0 ? "more" : null,
      total: 5
    });
    const album = await t.provider.getContextItems("spotify:album:1DFixLWuPkv3KT3TnV35m3");
    assert.equal(album.kind, "album");
    assert.deepEqual(
      [...album.items.map(item => [item.title, item.trackNumber])],
      [
        ["Intro", 1],
        ["Outro", 2]
      ]
    );
    assert.equal(album.nextOffset, 3, "the next page starts after the raw items (nulls count)");
    assert.equal(album.total, 5);
    t.api.getPlaylistItems = async () => {
      throw apiError("FORBIDDEN", { status: 403 });
    };
    const forbidden = await t.provider.getContextItems(`spotify:playlist:${ID3}`);
    assert.deepEqual([...forbidden.items], []);
    assert.match(forbidden.message, /own and collaborative playlists/, "a playlist Spotify does not let us read degrades with a message");
    t.api.getPlaylistItems = async () => ({ items: [{ item: apiTrack(ID, "Mine") }, { item: apiTrack(ID, "Mine") }], next: null });
    const own = await t.provider.getContextItems(`spotify:playlist:${ID3}`);
    assert.equal(own.items.length, 2, "duplicates in a playlist are kept");
    t.api.getArtistAlbums = async () => ({
      items: [{ uri: "spotify:album:1DFixLWuPkv3KT3TnV35m3", name: "Record", artists: [{ name: "A" }], release_date: "2020-01-01" }],
      next: null
    });
    assert.equal((await t.provider.getContextItems(`spotify:artist:${ID}`)).items[0].kind, "album");
    t.api.getSavedTracks = async () => ({ items: [{ track: apiTrack(ID2, "Liked") }], next: null });
    assert.equal((await t.provider.getContextItems("spotify:user:me:collection")).items[0].title, "Liked");
    assert.equal(await t.provider.getContextItems(`spotify:track:${ID}`), null, "tracks are not contexts");
    await t.provider.stop();
  }

  // ---- E15: PlaybackManager.executeChecked reports a real failure (settings:transferPlayback uses it)
  {
    const { PlaybackManager } = await load("playback/index.ts", { electron });
    const outcomes = [];
    const provider = Object.assign(new EventEmitter(), {
      id: "connect",
      async start() {},
      async stop() {},
      async execute() {},
      async executeChecked(command) {
        outcomes.push(command.type);
        return command.deviceId === "gone" ? { ok: false, message: "Device not found." } : { ok: true };
      }
    });
    const manager = new PlaybackManager({ store: { get() {} }, memoryStore: { get() {}, set() {} } }, () => provider);
    assert.equal((await manager.executeChecked({ type: "transferToDevice", deviceId: "pc" })).ok, false, "not started: not ok");
    await manager.start();
    assert.deepEqual({ ...(await manager.executeChecked({ type: "transferToDevice", deviceId: "pc" })) }, { ok: true });
    const rejected = await manager.executeChecked({ type: "transferToDevice", deviceId: "gone" });
    assert.equal(rejected.ok, false, "a rejected transfer is not reported as success");
    assert.equal(rejected.message, "Device not found.");
    // A provider that throws is a failure, not an unhandled rejection.
    provider.executeChecked = async () => {
      throw new Error("boom");
    };
    assert.equal((await manager.executeChecked({ type: "play" })).ok, false);
    await manager.stop();
  }
  {
    // End to end with the real provider: a rejected transfer is a failed command and the preferred device is not saved.
    const t = make();
    t.provider.schedulePoll = () => {};
    await t.provider.start();
    t.api.failures.transferPlayback = apiError("NOT_FOUND", { status: 404, message: "Device not found" });
    const result = await t.provider.executeChecked({ type: "transferToDevice", deviceId: "gone" });
    assert.equal(result.ok, false);
    assert.equal(t.values["connect.preferredDeviceId"], undefined);
    t.api.failures.transferPlayback = null;
    assert.equal((await t.provider.executeChecked({ type: "transferToDevice", deviceId: "pc" })).ok, true);
    assert.equal(t.values["connect.preferredDeviceId"], "pc");
    await t.provider.stop();
  }

  // ---- E14: "startingPlayer" while the engine registers
  {
    const engine = fakeEngine({ deviceId: null, status: { state: "starting" } });
    engine.whenReady = async () => {
      await tick(20);
      return ENGINE_ID;
    };
    const t = make({ engine });
    t.provider.schedulePoll = () => {};
    t.api.devices = [];
    await t.provider.start();
    const id = await t.provider.ensureDevice(false);
    assert.equal(id, ENGINE_ID);
    assert.ok(t.account.issues.includes("startingPlayer"));
    assert.notEqual(t.account.issues.at(-1), "startingPlayer", "the issue is cleared once the player is ready");
    await t.provider.stop();
  }

  console.log("playback routing tests passed");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
