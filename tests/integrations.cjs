const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const EventEmitter = require("node:events");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");

const quietLog = { info() {}, warn() {}, debug() {}, error() {} };
const safeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: text => Buffer.from("enc:" + text),
  decryptString: bytes => {
    const text = bytes.toString();
    if (!text.startsWith("enc:")) throw new Error("bad ciphertext");
    return text.slice(4);
  }
};

async function load(file, mocks = {}, globals = {}) {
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
    setTimeout,
    clearTimeout,
    URL,
    URLSearchParams,
    AbortSignal,
    AbortController,
    require: name => mocks[name] ?? (name === "electron-log" ? quietLog : name === "electron" ? { safeStorage, app: { getVersion: () => "test" } } : require(name)),
    ...globals
  });
  return module.exports;
}

/** Minimal Conf: dotted get/set over a plain object. */
function createStore(integrations = {}) {
  const data = {
    integrations: {
      lastFmEnabled: true,
      lastFmApiKey: "",
      lastFmApiSecret: null,
      lastFmSessionKey: null,
      lastFmUsername: null,
      connectMediaKeysEnabled: false,
      ...integrations
    }
  };
  const events = new EventEmitter();
  return {
    data,
    get(key) {
      return key.split(".").reduce((value, part) => value?.[part], data);
    },
    set(key, value) {
      const parts = key.split(".");
      const section = parts[0];
      const previous = structuredClone(data[section]);
      if (parts.length === 1) data[section] = value;
      else data[section][parts[1]] = value;
      events.emit(section, data[section], previous);
    },
    onDidChange(section, fn) {
      events.on(section, fn);
      return () => events.off(section, fn);
    }
  };
}

/** Records Last.fm API calls and answers them from a queue of handlers. */
function createFetch(handlers) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    const params = Object.fromEntries(new URLSearchParams(init.body ? String(init.body) : new URL(url).search));
    calls.push(params);
    const handler = handlers[params.method];
    const result = typeof handler === "function" ? await handler(params, calls) : handler;
    if (result instanceof Error) throw result;
    return { ok: true, status: 200, json: async () => result };
  };
  return { fetch, calls };
}

const KEY = "0123456789abcdef0123456789abcdef";
const SECRET = "fedcba9876543210fedcba9876543210";
const track = {
  id: "4uLU6hMCjMI75M1A2tKUQC",
  uri: "spotify:track:4uLU6hMCjMI75M1A2tKUQC",
  title: "Track",
  artists: ["Main Artist", "Featured"],
  album: "Album",
  durationMs: 200000,
  artwork: []
};

(async () => {
  // Signing and request shape.
  const lastFmApi = handlers => {
    const recorder = createFetch(handlers);
    return load("integrations/lastfm/client.ts", {}, { fetch: recorder.fetch }).then(client => ({ client, calls: recorder.calls }));
  };
  {
    const { client } = await lastFmApi({});
    const expected = crypto.createHash("md5").update("api_keyKmethodauth.getSessiontokenT" + "secret").digest("hex");
    assert.equal(client.signParams({ method: "auth.getSession", api_key: "K", token: "T", format: "json" }, "secret"), expected);
    assert.equal(client.authorizationUrl(KEY, "tok"), `https://www.last.fm/api/auth/?api_key=${KEY}&token=tok`);
  }
  {
    const { client, calls } = await lastFmApi({ "track.scrobble": { scrobbles: { "@attr": { accepted: 2, ignored: 1 } } } });
    const ignored = await client.scrobble({ apiKey: KEY, apiSecret: SECRET, sessionKey: "SK" }, [
      { artist: "A", track: "One", album: "X", duration: 200, timestamp: 1000.7 },
      { artist: "B", track: "Two", timestamp: 2000 }
    ]);
    assert.equal(ignored, 1);
    const sent = calls[0];
    assert.equal(sent["artist[0]"], "A");
    assert.equal(sent["timestamp[0]"], "1000");
    assert.equal(sent["duration[0]"], "200");
    assert.equal(sent["track[1]"], "Two");
    assert.equal(sent.format, "json");
    const { api_sig: signature, ...unsigned } = sent;
    assert.equal(signature, client.signParams(unsigned, SECRET), "every parameter except format is signed");
  }
  console.log("PASS: Last.fm request signing, auth URL and batched scrobble parameters");

  // Desktop authentication: poll until the token is approved, then store the session encrypted.
  {
    let polls = 0;
    const opened = [];
    const recorder = createFetch({
      "auth.getToken": { token: "tok123" },
      "auth.getSession": () => (++polls < 3 ? { error: 14, message: "Unauthorized Token" } : { session: { key: "session-key", name: "listener" } })
    });
    const { LastFmSignIn } = await load("integrations/lastfm/auth.ts", {}, { fetch: recorder.fetch });
    const { writeLastFmCredentials, readLastFmSession } = await load("integrations/lastfm/credentials.ts");
    const store = createStore();
    const instant = () => Promise.resolve();
    assert.deepEqual({ ...(await new LastFmSignIn(store, url => opened.push(url), instant).signIn()) }, { ok: false, error: "noCredentials" });
    writeLastFmCredentials(store, { apiKey: KEY.toUpperCase(), apiSecret: SECRET });
    assert.equal(store.data.integrations.lastFmApiKey, KEY);
    assert.notEqual(store.data.integrations.lastFmApiSecret, SECRET, "the shared secret is stored encrypted");
    const signIn = new LastFmSignIn(store, url => opened.push(url), instant);
    const result = await signIn.signIn();
    assert.deepEqual({ ...result }, { ok: true, username: "listener" });
    assert.equal(opened[0], `https://www.last.fm/api/auth/?api_key=${KEY}&token=tok123`);
    assert.equal(polls, 3);
    assert.equal(store.data.integrations.lastFmUsername, "listener");
    assert.equal(readLastFmSession(store).sessionKey, "session-key");
    assert.notEqual(store.data.integrations.lastFmSessionKey, "session-key");
    writeLastFmCredentials(store, { apiKey: KEY, apiSecret: SECRET });
    assert.equal(readLastFmSession(store).sessionKey, "session-key", "re-saving the same key keeps the session");
    writeLastFmCredentials(store, { apiKey: SECRET, apiSecret: KEY });
    assert.equal(readLastFmSession(store), null, "a different API key signs out");

    // Cancelling while waiting for approval.
    writeLastFmCredentials(store, { apiKey: KEY, apiSecret: SECRET });
    polls = -100;
    let release;
    const waiting = new LastFmSignIn(store, () => {}, (_ms, signal) => new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }) || (release = resolve)));
    const pending = waiting.signIn();
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(waiting.running, true);
    assert.deepEqual({ ...(await waiting.signIn()) }, { ok: false, error: "busy" });
    waiting.cancel();
    assert.deepEqual({ ...(await pending) }, { ok: false, error: "cancelled" });
    assert.equal(typeof release, "function");
  }
  console.log("PASS: Last.fm desktop sign-in polls approval, stores secrets encrypted, cancels and signs out on key change");

  // Scrobbler: first artist, retry queue, invalid sessions.
  {
    let failNext = 0;
    const recorder = createFetch({
      "track.updateNowPlaying": {},
      "track.scrobble": () => (failNext-- > 0 ? { error: 11, message: "Service Offline" } : { scrobbles: { "@attr": { ignored: 0 } } })
    });
    const timers = [];
    const { LastFmScrobbler, lastFmTrack } = await load(
      "integrations/lastfm/index.ts",
      {},
      { fetch: recorder.fetch, setTimeout: fn => (timers.push(fn), { unref() {} }), clearTimeout() {} }
    );
    const store = createStore({ lastFmApiKey: KEY, lastFmApiSecret: Buffer.from("enc:" + SECRET).toString("hex"), lastFmSessionKey: Buffer.from("enc:SK").toString("hex") });
    assert.deepEqual({ ...lastFmTrack(track) }, { artist: "Main Artist", track: "Track", album: "Album", duration: 200 });
    assert.equal(lastFmTrack({ ...track, artists: [] }), null);
    const scrobbler = new LastFmScrobbler(store);
    await scrobbler.nowPlaying(track);
    assert.equal(recorder.calls.at(-1).method, "track.updateNowPlaying");
    assert.equal(recorder.calls.at(-1).sk, "SK");
    failNext = 1;
    const startedAt = Date.now() - 100_000;
    await scrobbler.scrobble(track, startedAt);
    assert.equal(scrobbler.queued, 1, "a temporary failure keeps the scrobble");
    assert.equal(timers.length, 1);
    await scrobbler.scrobble({ ...track, uri: "spotify:track:other", title: "Other" }, startedAt + 1000);
    assert.equal(scrobbler.queued, 0, "the next submission sends the backlog in one batch");
    const batch = recorder.calls.at(-1);
    assert.equal(batch["track[0]"], "Track");
    assert.equal(batch["track[1]"], "Other");
    assert.equal(batch["timestamp[0]"], String(Math.floor(startedAt / 1000)));
    recorder.calls.length = 0;
    const invalid = createFetch({ "track.scrobble": { error: 9, message: "Invalid session key" } });
    const { LastFmScrobbler: Revoked } = await load("integrations/lastfm/index.ts", {}, { fetch: invalid.fetch });
    const revoked = new Revoked(store);
    await revoked.scrobble(track, startedAt);
    assert.equal(store.data.integrations.lastFmSessionKey, null, "an invalid session signs out");
    assert.equal(revoked.queued, 0);
  }
  console.log("PASS: Last.fm now playing, primary-artist metadata, retry backlog and revoked sessions");

  // Scrobble rules shared by ListenBrainz and Last.fm.
  {
    const { scrobbleThresholdReached } = await load("integrations/listening-session.ts");
    assert.equal(scrobbleThresholdReached(30, 30), false, "tracks of 30 seconds or less never scrobble");
    assert.equal(scrobbleThresholdReached(60, 29), false);
    assert.equal(scrobbleThresholdReached(60, 30), true, "half the track");
    assert.equal(scrobbleThresholdReached(1200, 239), false);
    assert.equal(scrobbleThresholdReached(1200, 240), true, "or four minutes");
  }
  {
    let now = 1_000_000;
    const Enhancements = (
      await load(
        "integrations/enhancements/index.ts",
        { "../../player-state-store": { __esModule: true, default: {} } },
        {
          Date: class extends Date {
            static now() {
              return now;
            }
          }
        }
      )
    ).default;
    const enhancements = new Enhancements();
    enhancements.integrationSettings = { lastFmEnabled: true, listenBrainzEnabled: false };
    const submitted = [];
    enhancements.submitLastFm = async (_state, type) => submitted.push(type);
    enhancements.submitListen = async () => assert.fail("ListenBrainz is disabled");
    const state = (progress, overrides = {}) => ({ provider: "connect", track, progressMs: progress * 1000, state: "playing", ...overrides });
    {
      for (let i = 0; i <= 101; i++) {
        now += 1000;
        await enhancements.onState(state(i));
      }
      assert.deepEqual(submitted, ["playing_now", "single"]);
      const episode = { ...track, uri: "spotify:episode:4uLU6hMCjMI75M1A2tKUQC", kind: "episode" };
      for (let i = 0; i <= 150; i++) {
        now += 1000;
        await enhancements.onState(state(i, { track: episode }));
      }
      assert.deepEqual(submitted, ["playing_now", "single"], "podcast episodes are not scrobbled");
    }
  }
  console.log("PASS: Last.fm follows the 30 second / half / four minute rule and skips podcast episodes");

  // Artwork host allow-list.
  {
    const { isArtworkUrl, artworkExtension } = await load("integrations/artwork.ts");
    assert.equal(isArtworkUrl("https://i.scdn.co/image/ab67616d0000b273"), true);
    assert.equal(isArtworkUrl("https://image-cdn-ak.spotifycdn.com/image/ab67"), true);
    for (const url of ["http://i.scdn.co/image/x", "https://scdn.co.evil.example/x", "https://user:pass@i.scdn.co/x", "file:///C:/x.jpg", "https://evilscdn.co/x", null]) {
      assert.equal(isArtworkUrl(url), false, String(url));
    }
    assert.equal(artworkExtension(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), "jpg");
    assert.equal(artworkExtension(Buffer.from("not an image")), null);
  }
  console.log("PASS: artwork is only fetched over https from Spotify image hosts");

  // Now-playing artwork file for OBS.
  {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "spotlight-artwork-test-"));
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    const fetched = [];
    const Enhancements = (
      await load("integrations/enhancements/index.ts", {
        "../../player-state-store": { __esModule: true, default: {} },
        electron: { app: { getPath: () => directory, getVersion: () => "test" }, safeStorage },
        "../artwork": {
          __esModule: true,
          fetchArtwork: async url => (fetched.push(url), jpeg)
        }
      })
    ).default;
    try {
      const enhancements = new Enhancements();
      const art = "https://i.scdn.co/image/large";
      const withArt = { ...track, artwork: [{ url: "https://i.scdn.co/image/small", width: 64, height: 64 }, { url: art, width: 640, height: 640 }] };
      await enhancements.exportNowPlaying({ provider: "web", track: withArt, progressMs: 1000, state: "playing", device: { name: "This PC" } });
      await new Promise(resolve => setTimeout(resolve, 50));
      const folder = path.join(directory, "Spotlight Desktop");
      const json = JSON.parse(await fs.readFile(path.join(folder, "now-playing.json"), "utf8"));
      assert.equal(json.artwork, art);
      assert.equal(json.artworkFile, path.join(folder, "now-playing-artwork.jpg"));
      assert.equal(json.device, "This PC");
      assert.deepEqual(await fs.readFile(path.join(folder, "now-playing-artwork.jpg")), jpeg);
      await enhancements.exportNowPlaying({ provider: "web", track: withArt, progressMs: 2000, state: "playing" });
      await new Promise(resolve => setTimeout(resolve, 50));
      assert.deepEqual(fetched, [art], "unchanged artwork is downloaded once");
      await enhancements.exportNowPlaying({ provider: "web", track: null, progressMs: 0, state: "paused" });
      await new Promise(resolve => setTimeout(resolve, 50));
      await assert.rejects(fs.access(path.join(folder, "now-playing-artwork.jpg")), "stale artwork is removed");
    } finally {
      await fs.rm(directory, { recursive: true, force: true });
    }
  }
  console.log("PASS: now-playing export writes the cover for OBS once per track and removes it when nothing plays");

  // Connect mode media keys.
  {
    const registered = new Map();
    const globalShortcut = {
      isRegistered: key => registered.has(key),
      register: (key, fn) => (registered.set(key, fn), true),
      unregister: key => registered.delete(key)
    };
    const { default: MediaKeys } = await load("integrations/media-keys/index.ts", { electron: { globalShortcut } });
    const store = createStore();
    const executed = [];
    const playback = Object.assign(new EventEmitter(), { mode: "connect", execute: async command => executed.push(command) });
    const keys = new MediaKeys();
    keys.provide(store, playback);
    keys.enable();
    assert.equal(registered.size, 0, "off by default: the official app owns the media keys");
    store.set("integrations.connectMediaKeysEnabled", true);
    assert.deepEqual([...registered.keys()].sort(), ["MediaNextTrack", "MediaPlayPause", "MediaPreviousTrack", "MediaStop"]);
    registered.get("MediaPlayPause")();
    assert.equal(executed.at(-1).type, "playPause");
    playback.mode = "web";
    playback.emit("providerChanged", "web");
    assert.equal(registered.size, 0, "web mode uses the player's media session instead");
    playback.mode = "connect";
    registered.set("MediaNextTrack", () => "user shortcut");
    playback.emit("providerChanged", "connect");
    assert.equal(registered.get("MediaNextTrack")(), "user shortcut", "user shortcuts keep their keys");
    registered.clear(); // globalShortcut.unregisterAll()
    keys.sync();
    assert.equal(registered.size, 4, "sync restores keys after unregisterAll");
    keys.disable();
    assert.equal(registered.size, 0);
  }
  console.log("PASS: Connect mode media keys are opt-in, follow the mode and yield to user shortcuts");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
