// Unit tests for built-in web mode: the player view's parsing helpers (src/renderer/spotifyview/**)
// and the provider's validation of what the view sends (src/main/playback/web-player-provider.ts).
// Sources are bundled with esbuild and run in a VM context, like tests/spotify-api.cjs. DOM-reading
// code is not exercised here; the pure helpers it delegates to are.
const assert = require("node:assert/strict");
const path = require("node:path");
const vm = require("node:vm");

const quietLog = { info() {}, warn() {}, debug() {}, error() {} };

async function load(file, mocks = {}) {
  const { outputFiles } = await require("esbuild").build({
    entryPoints: [path.join(__dirname, "..", file)],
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
    Date,
    Promise,
    require: name => mocks[name] ?? (name === "electron-log" ? quietLog : require(name))
  });
  return module.exports;
}

const TRACK = "spotify:track:3zMBJKHkqDqm0ZVMKGLHak";
const OTHER = "spotify:track:4CfcXnwLf2MUfnjCnqUMvj";
const media = (overrides = {}) => ({
  paused: false,
  ended: false,
  waiting: false,
  currentTime: 10,
  duration: 200,
  volume: 1,
  muted: false,
  sinkId: "",
  ...overrides
});

async function testState() {
  const state = await load("src/renderer/spotifyview/state.ts");
  const { parsePercent, parseShuffle, parseRepeat, parseRemoteDeviceName, decidePlaybackState, computeProgress, MediaClock } = state;

  // --progress-bar-transform
  assert.ok(Math.abs(parsePercent("34.43679515981938%") - 0.3443679515981938) < 1e-12);
  assert.equal(parsePercent("100%"), 1);
  assert.equal(parsePercent("150%"), 1);
  assert.equal(parsePercent(" 0% "), 0);
  assert.equal(parsePercent("0.5"), null);
  assert.equal(parsePercent(""), null);
  assert.equal(parsePercent(undefined), null);

  // Shuffle: today's button has no aria-checked, only "Enable Shuffle for <context>".
  assert.equal(parseShuffle(null, "Enable Shuffle for Sub Focus Popular"), false);
  assert.equal(parseShuffle(null, "Enable Smart Shuffle for Sub Focus Popular"), true);
  assert.equal(parseShuffle(null, "Disable Shuffle for Sub Focus Popular"), true);
  assert.equal(parseShuffle("true", "Enable Shuffle"), true);
  assert.equal(parseShuffle("mixed", null), true);
  assert.equal(parseShuffle("false", "Disable Shuffle"), false);
  assert.equal(parseShuffle(null, null), null);

  // Repeat: aria-checked first, English labels as fallback.
  assert.equal(parseRepeat("false", "Enable repeat"), "off");
  assert.equal(parseRepeat("true", "Enable repeat one"), "context");
  assert.equal(parseRepeat("mixed", "Disable repeat"), "track");
  assert.equal(parseRepeat(null, "Enable repeat one"), "context");
  assert.equal(parseRepeat(null, "Disable repeat"), "track");
  assert.equal(parseRepeat(null, "Wiederholen"), null);

  assert.equal(parseRemoteDeviceName("Playing on DESKTOP-EXAMPLE"), "DESKTOP-EXAMPLE");
  assert.equal(parseRemoteDeviceName("  Wiedergabe auf  Küche "), "Wiedergabe auf Küche");
  assert.equal(parseRemoteDeviceName(""), null);
  assert.equal(parseRemoteDeviceName(null), null);

  // Playback state. mediaSession.playbackState is "none" in today's web player.
  const decide = input => decidePlaybackState({ remote: false, session: "none", media: null, stalled: false, label: null, ...input });
  assert.equal(decide({ label: "Pause" }), "playing");
  assert.equal(decide({ label: "Play" }), "paused");
  assert.equal(decide({}), "unknown");
  assert.equal(decide({ media: media() }), "playing");
  assert.equal(decide({ media: media({ paused: true }) }), "paused");
  assert.equal(decide({ media: media(), stalled: true }), "buffering");
  // A paused element while the button still offers "Pause" (loading / between tracks) is buffering.
  assert.equal(decide({ media: media({ paused: true }), label: "Pause" }), "buffering");
  // An ended element is ignored in favor of the button.
  assert.equal(decide({ media: media({ ended: true }), label: "Play" }), "paused");
  assert.equal(decide({ session: "playing", media: media() }), "playing");
  assert.equal(decide({ session: "playing", media: media(), stalled: true }), "buffering");
  assert.equal(decide({ session: "paused", media: media() }), "paused");
  // Remote-controlling another device: the local element is idle, the button is the truth.
  assert.equal(decide({ remote: true, media: media({ paused: true }), label: "Pause" }), "playing");
  assert.equal(decide({ remote: true, media: media(), label: "Play" }), "paused");
  assert.equal(decide({ remote: true, session: "playing" }), "playing");

  // Stall detection: buffering only after currentTime has not advanced for > 1.5 s while not paused.
  const clock = new MediaClock();
  assert.equal(clock.stalled, false);
  clock.sample(media({ currentTime: 5 }), 1000);
  clock.sample(media({ currentTime: 6 }), 2000);
  assert.equal(clock.stalled, false);
  clock.sample(media({ currentTime: 6 }), 3000);
  assert.equal(clock.stalled, false, "1.0 s without progress is not a stall yet");
  clock.sample(media({ currentTime: 6 }), 3600);
  assert.equal(clock.stalled, true, "1.6 s without progress is a stall");
  clock.sample(media({ currentTime: 6.5 }), 3700);
  assert.equal(clock.stalled, false, "progress clears the stall");
  clock.sample(media({ currentTime: 6.5, paused: true }), 9000);
  assert.equal(clock.stalled, false, "a paused element never stalls");
  clock.sample(media({ currentTime: 6.5 }), 9100);
  assert.equal(clock.stalled, false, "resuming restarts the window");
  clock.sample(media({ currentTime: 6.5 }), 10_000);
  assert.equal(clock.stalled, false);
  clock.sample(media({ currentTime: 6.5 }), 5000);
  assert.equal(clock.stalled, false, "out-of-order samples are ignored");
  clock.sample(null, 20_000);
  assert.equal(clock.stalled, false, "no sample, no stall");

  // Progress: the slider is ms-based (max = duration, value quantized to step 5000); the bar
  // transform gives the exact position.
  const progress = input => ({
    ...computeProgress({
      barFraction: null,
      input: null,
      positionText: null,
      durationText: null,
      position: null,
      media: null,
      playing: true,
      now: 100_000,
      ...input
    })
  });
  const input = { min: 0, max: 215_538, value: 125_000 };
  assert.deepEqual(progress({ input, barFraction: 0.5, positionText: "1:47", durationText: "3:35" }), { progressMs: 107_769, durationMs: 215_538 });
  assert.deepEqual(progress({ input, positionText: "2:07", durationText: "3:35" }), { progressMs: 127_000, durationMs: 215_538 });
  assert.deepEqual(progress({ input }), { progressMs: 125_000, durationMs: 215_538 });
  assert.deepEqual(progress({ positionText: "2:57", durationText: "3:35" }), { progressMs: 177_000, durationMs: 215_000 });
  assert.deepEqual(progress({ positionText: "1:02:03", durationText: "2:00:00" }), { progressMs: 3_723_000, durationMs: 7_200_000 });
  // A 0-1 slider (older markup) is not mistaken for milliseconds.
  assert.deepEqual(progress({ input: { min: 0, max: 1, value: 0.5 }, durationText: "3:00" }), { progressMs: null, durationMs: 180_000 });
  // Position state refines the DOM when they agree (extrapolated while playing)...
  const position = { duration: 215.538, position: 100, playbackRate: 1, receivedAt: 99_000 };
  assert.deepEqual(progress({ input, barFraction: 0.47, position }), { progressMs: 101_000, durationMs: 215_538 });
  assert.deepEqual(progress({ input, barFraction: 0.47, position, playing: false }), { progressMs: 100_000, durationMs: 215_538 });
  // ...and is ignored when stale.
  assert.deepEqual(progress({ input, barFraction: 0.1, position }), { progressMs: 21_554, durationMs: 215_538 });
  // Without DOM: position state, then the media element.
  assert.deepEqual(progress({ position }), { progressMs: 101_000, durationMs: 215_538 });
  assert.deepEqual(progress({ media: media({ currentTime: 12.3456, duration: 180 }) }), { progressMs: 12_346, durationMs: 180_000 });
  assert.deepEqual(progress({}), { progressMs: null, durationMs: null });
  // Progress never exceeds the duration.
  assert.deepEqual(progress({ positionText: "4:00", durationText: "3:35" }), { progressMs: 215_000, durationMs: 215_000 });
}

async function testDom() {
  const { parseClock, uriFromHref } = await load("src/renderer/spotifyview/dom.ts");
  assert.equal(parseClock("3:35"), 215_000);
  assert.equal(parseClock("-0:12"), 12_000);
  assert.equal(parseClock("1:02:03"), 3_723_000);
  assert.equal(parseClock("abc"), null);
  // Today's title link targets the album: album id, no track id.
  assert.deepEqual(
    { ...uriFromHref("/album/2pHm3ZP2R3phzCYi7ilGN2") },
    {
      uri: "spotify:album:2pHm3ZP2R3phzCYi7ilGN2",
      type: "album",
      id: "2pHm3ZP2R3phzCYi7ilGN2",
      albumId: "2pHm3ZP2R3phzCYi7ilGN2"
    }
  );
  assert.equal(uriFromHref(`/album/2pHm3ZP2R3phzCYi7ilGN2?highlight=${TRACK}`).uri, TRACK);
  assert.equal(uriFromHref("/track/3zMBJKHkqDqm0ZVMKGLHak").uri, TRACK);
  assert.equal(uriFromHref("https://evil.example/track/3zMBJKHkqDqm0ZVMKGLHak"), null);
}

async function testTrackIdentity() {
  const { parseNowPlaying, TrackIdentity, TRACK_URI_PATTERN } = await load("src/renderer/spotifyview/track-identity.ts");
  assert.ok(TRACK_URI_PATTERN.test(TRACK));
  assert.ok(!TRACK_URI_PATTERN.test("spotify:album:2pHm3ZP2R3phzCYi7ilGN2"));

  // Untrusted hook results.
  assert.equal(parseNowPlaying(null), null);
  assert.equal(parseNowPlaying([]), null);
  assert.equal(parseNowPlaying({ key: 5, uris: [TRACK] }), null);
  assert.equal(parseNowPlaying({ key: "x".repeat(2001), uris: [TRACK] }), null);
  assert.equal(parseNowPlaying({ key: "k", uris: [TRACK, TRACK, OTHER] }).uri, TRACK);
  assert.equal(parseNowPlaying({ key: "k", uris: [OTHER, TRACK] }).uri, OTHER, "ties keep the first");
  assert.equal(parseNowPlaying({ key: "k", uris: ["spotify:album:2pHm3ZP2R3phzCYi7ilGN2", "javascript:alert(1)", 7] }).uri, "");
  assert.equal(parseNowPlaying({ key: "k", uris: "nope" }).uri, "");

  const flush = () => new Promise(resolve => setTimeout(resolve, 0));
  let now = 1000;
  let calls = 0;
  let resolved = 0;
  let answer = () => ({ ok: true, result: { key: "A", uris: [TRACK] } });
  let available = true;
  const identity = new TrackIdentity(
    async () => {
      calls++;
      return answer();
    },
    () => resolved++,
    () => available,
    () => now
  );

  assert.deepEqual({ ...identity.resolve("") }, { uri: "", pending: false });
  // A new key starts one lookup and is pending until it answers.
  assert.deepEqual({ ...identity.resolve("A") }, { uri: "", pending: true });
  assert.deepEqual({ ...identity.resolve("A") }, { uri: "", pending: true });
  assert.equal(calls, 1);
  await flush();
  assert.equal(resolved, 1);
  assert.deepEqual({ ...identity.resolve("A") }, { uri: TRACK, pending: false });
  assert.equal(calls, 1, "a resolved key is cached");

  // A result for another key (the track changed during the lookup) is discarded.
  answer = () => ({ ok: true, result: { key: "A", uris: [OTHER] } });
  assert.equal(identity.resolve("B").pending, true);
  await flush();
  assert.equal(identity.resolve("B").uri, "");
  // Retries are spaced out and capped; the hold ends after 1.5 s.
  now += 1000;
  assert.equal(identity.resolve("B").pending, true);
  assert.equal(calls, 2);
  now += 1000;
  identity.resolve("B");
  assert.equal(calls, 3);
  await flush();
  now += 2000;
  assert.equal(identity.resolve("B").pending, false);
  identity.resolve("B");
  await flush();
  now += 5000;
  identity.resolve("B");
  assert.equal(calls, 4, "at most 3 attempts per key");

  // Another source (the Queue panel's "Now playing" row) can provide the URI for the current key.
  identity.provide("B", OTHER);
  assert.equal(identity.resolve("B").uri, OTHER);
  identity.provide("B", "spotify:album:2pHm3ZP2R3phzCYi7ilGN2");
  assert.equal(identity.resolve("B").uri, OTHER);
  identity.provide("C", TRACK);
  assert.equal(identity.resolve("B").uri, OTHER, "provide() for another key is ignored");

  // Without the hook nothing is attempted and nothing is held.
  available = false;
  const before = calls;
  assert.deepEqual({ ...identity.resolve("D") }, { uri: "", pending: false });
  assert.equal(calls, before);
  available = true;
  answer = () => ({ ok: true, result: { key: "D", uris: [TRACK] } });
  identity.resolve("D");
  await flush();
  assert.equal(identity.resolve("D").uri, TRACK);

  // A rejected lookup does not throw.
  answer = () => {
    throw new Error("boom");
  };
  identity.resolve("E");
  await flush();
  assert.equal(identity.resolve("E").uri, "");
}

async function testProvider() {
  const electron = { ipcMain: { on() {}, removeListener() {} } };
  const provider = await load("src/main/playback/web-player-provider.ts", { electron });
  const { sanitizeSnapshot, sanitizeDevice, sanitizeTrack } = provider;

  assert.deepEqual(
    { ...sanitizeDevice({ id: "web-player-remote", name: " DESKTOP-EXAMPLE " }) },
    {
      id: "web-player-remote",
      name: "DESKTOP-EXAMPLE",
      type: "Computer",
      active: true
    }
  );
  assert.equal(sanitizeDevice({ id: "web-player-remote", name: "" }).id, "web-player");
  assert.equal(sanitizeDevice({ id: "something-else", name: "Evil", type: "Speaker" }).id, "web-player");
  assert.equal(sanitizeDevice({ id: "web-player-remote", name: "x".repeat(500) }).name.length, 100);
  assert.equal(sanitizeDevice(null).name, "Built-in web player");

  const track = sanitizeTrack({
    id: "3zMBJKHkqDqm0ZVMKGLHak",
    uri: TRACK,
    title: "On & On (feat. bbyclose)",
    artists: ["Sub Focus", "bbyclose"],
    album: "",
    albumId: "06z3wshQtpYwZnDoVle3pw",
    artworkUrl: "https://i.scdn.co/image/ab67616d0000b273",
    artwork: [{ url: "https://i.scdn.co/image/ab67616d0000b273", width: 640, height: 640 }],
    durationMs: 215_538,
    liked: false,
    kind: "track"
  });
  assert.equal(track.uri, TRACK);
  assert.equal(track.albumId, "06z3wshQtpYwZnDoVle3pw");
  assert.equal(track.liked, false);
  // A URI that does not match the id is dropped, the track is kept.
  assert.equal(sanitizeTrack({ id: "3zMBJKHkqDqm0ZVMKGLHak", uri: OTHER, title: "x" }).uri, "");

  const snapshot = sanitizeSnapshot({
    state: "buffering",
    progressMs: 1234.4,
    shuffle: false,
    repeat: "off",
    device: { id: "web-player-remote", name: "Phone" }
  });
  assert.equal(snapshot.state, "buffering");
  assert.equal(snapshot.progressMs, 1234);
  assert.equal(snapshot.device.name, "Phone");
}

(async () => {
  await testState();
  await testDom();
  await testTrackIdentity();
  await testProvider();
  console.log("web-player tests passed");
})().catch(error => {
  console.error(error);
  process.exit(1);
});
