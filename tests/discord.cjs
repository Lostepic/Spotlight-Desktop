const assert = require("node:assert/strict");
const EventEmitter = require("node:events");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");

const realSetTimeout = setTimeout;
// Values created inside the vm context have other prototypes: compare their JSON.
const plain = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const same = (actual, expected, message) => assert.deepEqual(plain(actual), plain(expected), message);
const notSame = (actual, expected, message) => assert.notDeepEqual(plain(actual), plain(expected), message);
const quiet = { info() {}, warn() {}, debug() {}, error() {} };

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
    queueMicrotask,
    require: name => mocks[name] ?? (name === "electron-log" ? quiet : require(name)),
    ...globals
  });
  return module.exports;
}

function frame(op, json) {
  const bytes = Buffer.from(JSON.stringify(json));
  const header = Buffer.alloc(8);
  header.writeUInt32LE(op, 0);
  header.writeUInt32LE(bytes.length, 4);
  return Buffer.concat([header, bytes]);
}

/** Deterministic clock and timers for the code under test. Real I/O still runs between steps. */
function fakeTime() {
  let clock = 1_700_000_000_000;
  const timers = new Set();
  const settle = () => new Promise(resolve => realSetTimeout(resolve, 15));
  const api = {
    now: () => clock,
    timers,
    globals: {
      setTimeout: (fn, delay = 0) => {
        const timer = { fn, at: clock + Math.max(0, delay), unref() {} };
        timers.add(timer);
        return timer;
      },
      clearTimeout: timer => timers.delete(timer),
      Date: class extends Date {
        static now() {
          return clock;
        }
      }
    },
    settle,
    async advance(ms) {
      const end = clock + ms;
      await settle();
      for (;;) {
        const next = [...timers].filter(t => t.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        clock = next.at;
        timers.delete(next);
        next.fn();
        await settle();
      }
      clock = end;
      await settle();
    }
  };
  return api;
}

/** A fake Discord client: speaks the IPC framing on a named pipe (Unix socket elsewhere). */
class FakeDiscord {
  constructor(pipePath) {
    this.path = pipePath;
    this.handshakes = [];
    this.frames = [];
    this.pongs = [];
    this.sockets = new Set();
    this.rejectIds = new Set();
    this.server = net.createServer(socket => this.accept(socket));
  }
  listen() {
    return new Promise((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(this.path, () => resolve());
    });
  }
  async stop() {
    for (const socket of this.sockets) socket.destroy();
    await new Promise(resolve => this.server.close(() => resolve()));
    this.server = net.createServer(socket => this.accept(socket));
  }
  kick() {
    for (const socket of this.sockets) socket.destroy();
  }
  accept(socket) {
    this.sockets.add(socket);
    socket.on("close", () => this.sockets.delete(socket));
    socket.on("error", () => {});
    let pending = Buffer.alloc(0);
    socket.on("data", chunk => {
      pending = Buffer.concat([pending, chunk]);
      while (pending.length >= 8) {
        const op = pending.readUInt32LE(0);
        const length = pending.readUInt32LE(4);
        if (pending.length < 8 + length) return;
        const json = JSON.parse(pending.toString("utf8", 8, 8 + length));
        pending = pending.subarray(8 + length);
        this.receive(socket, op, json);
      }
    });
  }
  receive(socket, op, json) {
    if (op === 0) {
      this.handshakes.push(json);
      if (this.rejectIds.has(json.client_id)) {
        socket.write(frame(2, { code: 4000, message: "Invalid Client ID" }));
        socket.end();
        return;
      }
      socket.write(frame(1, { cmd: "DISPATCH", evt: "READY", data: { v: 1, user: { id: "1", username: "test" } }, nonce: null }));
    } else if (op === 1) {
      this.frames.push(json);
      socket.write(frame(1, { cmd: json.cmd, data: {}, evt: null, nonce: json.nonce }));
    } else if (op === 4) {
      this.pongs.push(json);
    }
  }
  ping() {
    for (const socket of this.sockets) socket.write(frame(3, { nonce: "heartbeat" }));
  }
  get activities() {
    return this.frames.filter(f => f.cmd === "SET_ACTIVITY").map(f => f.args.activity ?? null);
  }
}

(async () => {
  // ---------- IPC framing ----------
  const sockets = [];
  class Socket extends EventEmitter {
    writable = true;
    destroyed = false;
    writes = [];
    constructor() {
      super();
      sockets.push(this);
    }
    write(buffer) {
      this.writes.push(buffer);
    }
    destroy() {
      this.destroyed = true;
      this.emit("close");
    }
    end() {
      this.destroy();
    }
  }
  const { default: IPC, OPCode } = await load("integrations/discord-presence/minimal-discord-client/ipc.ts", { net: { Socket } });
  const ipc = new IPC();
  const received = [];
  ipc.on("data", (op, json) => received.push([op, json]));
  ipc.on("error", () => {});
  const ping = frame(OPCode.PING, { nonce: "fragmented" });
  sockets[0].emit("data", ping.subarray(0, 3));
  sockets[0].emit("data", ping.subarray(3, 10));
  assert.equal(received.length, 0);
  sockets[0].emit("data", ping.subarray(10));
  assert.equal(received[0][0], OPCode.PING);
  assert.equal(received[0][1].nonce, "fragmented");
  sockets[0].emit("data", Buffer.concat([frame(OPCode.FRAME, { n: 1 }), frame(OPCode.FRAME, { n: 2 })]));
  assert.equal(received.length, 3);
  const invalid = Buffer.alloc(8);
  invalid.writeUInt32LE(2 * 1024 * 1024, 4);
  sockets[0].emit("data", invalid);
  assert.equal(sockets[0].destroyed, true);
  assert.equal(ipc.send({ ignored: true }), false, "writes after a disconnect are dropped");
  assert.equal(sockets.length, 1);
  ipc.destroy();
  sockets[0].emit("error", new Error("late socket error"));
  sockets[0].emit("data", invalid);
  console.log("PASS: fragmented/coalesced Discord frames, size limits and disconnected writes");

  // ---------- IPC endpoints ----------
  const { discordIpcPaths } = await load("integrations/discord-presence/minimal-discord-client/paths.ts");
  const windowsPaths = discordIpcPaths("win32", {});
  assert.equal(windowsPaths.length, 10);
  assert.equal(windowsPaths[0], "\\\\?\\pipe\\discord-ipc-0");
  assert.equal(windowsPaths[9], "\\\\?\\pipe\\discord-ipc-9");
  const linuxPaths = discordIpcPaths("linux", { XDG_RUNTIME_DIR: "/run/user/1000/", TMPDIR: "/tmp" }, dir =>
    ["/run/user/1000/app/com.discordapp.Discord", "/run/user/1000/snap.discord"].includes(dir)
  );
  same(linuxPaths.slice(0, 4), [
    "/run/user/1000/discord-ipc-0",
    "/run/user/1000/app/com.discordapp.Discord/discord-ipc-0",
    "/run/user/1000/snap.discord/discord-ipc-0",
    "/tmp/discord-ipc-0"
  ]);
  assert.equal(linuxPaths.length, 40, "four directories, ids 0-9");
  same(discordIpcPaths("darwin", { TMPDIR: "/var/folders/x/T/" }, () => false).slice(0, 2), ["/var/folders/x/T/discord-ipc-0", "/tmp/discord-ipc-0"]);
  console.log("PASS: Discord IPC endpoints on Windows, Linux (flatpak/snap) and macOS");

  // ---------- Activity payload ----------
  const activityModule = await load("integrations/discord-presence/activity.ts");
  const { buildActivity, stabilizeTimestamps, discordText, largeImage } = activityModule;
  const now = 1_700_000_000_000;
  const artwork = "https://i.scdn.co/image/ab67616d0000b273aaaaaaaaaaaaaaaaaaaaaaaa";
  const track = {
    id: "4uLU6hMCjMI75M1A2tKUQC",
    uri: "spotify:track:4uLU6hMCjMI75M1A2tKUQC",
    title: "Never Gonna Give You Up",
    artists: ["Rick Astley"],
    album: "Whenever You Need Somebody",
    albumId: "6N9PS4QXF1D0OWPk0Sxtb4",
    artworkUrl: artwork,
    artwork: [{ url: artwork, width: 640, height: 640 }],
    durationMs: 213_000,
    kind: "track"
  };
  const snap = (patch = {}) => ({ provider: "connect", track, state: "playing", progressMs: 13_000, progressUpdatedAt: now, ...patch });
  const opts = (patch = {}) => ({ showButton: true, displayType: 1, showPaused: false, ...patch });

  const playing = buildActivity(snap(), opts(), now);
  assert.equal(playing.type, 2, "Listening activity");
  assert.equal(playing.status_display_type, 1);
  assert.equal(playing.details, "Never Gonna Give You Up");
  assert.equal(playing.details_url, "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC");
  assert.equal(playing.state, "Rick Astley");
  assert.equal(playing.assets.large_image, artwork, "album art is sent as an external URL");
  assert.equal(playing.assets.large_text, "Whenever You Need Somebody");
  assert.equal(playing.assets.large_url, "https://open.spotify.com/album/6N9PS4QXF1D0OWPk0Sxtb4");
  assert.equal(playing.assets.small_image, "spotlight");
  same(playing.timestamps, { start: now - 13_000, end: now - 13_000 + 213_000 });
  same(playing.buttons, [{ label: "Open in Spotify", url: "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC" }]);
  assert.equal(playing.instance, false);

  // Progress is interpolated from the sample time (Connect mode polls).
  assert.equal(buildActivity(snap({ progressUpdatedAt: now - 4_000 }), opts(), now).timestamps.start, now - 17_000);
  // Buffering keeps the bar but does not advance it.
  assert.equal(buildActivity(snap({ state: "buffering", progressUpdatedAt: now - 4_000 }), opts(), now).timestamps.start, now - 13_000);
  for (const display of [0, 2]) assert.equal(buildActivity(snap(), opts({ displayType: display }), now).status_display_type, display);
  assert.equal(buildActivity(snap(), opts({ showButton: false }), now).buttons, undefined);

  assert.equal(buildActivity(snap({ state: "paused" }), opts(), now), null, "paused clears by default");
  const pausedActivity = buildActivity(snap({ state: "paused" }), opts({ showPaused: true }), now);
  assert.equal(pausedActivity.state, "Paused · Rick Astley");
  assert.equal(pausedActivity.timestamps, undefined, "no progress bar while paused");
  assert.equal(pausedActivity.assets.small_text, "Paused");
  assert.equal(buildActivity(snap({ track: null }), opts({ showPaused: true }), now), null);
  assert.equal(buildActivity(null, opts(), now), null);

  // Web mode without a track id (Spotify's new markup links the album only): no track links.
  const anonymous = buildActivity(snap({ track: { ...track, id: "", uri: "" } }), opts(), now);
  assert.equal(anonymous.buttons, undefined);
  assert.equal(anonymous.details_url, undefined);
  assert.equal(anonymous.assets.large_url, "https://open.spotify.com/album/6N9PS4QXF1D0OWPk0Sxtb4");

  const episode = buildActivity(
    snap({
      track: {
        ...track,
        id: "512ojhOuo1ktJprKbVcKyQ",
        uri: "spotify:episode:512ojhOuo1ktJprKbVcKyQ",
        title: "Episode 1",
        artists: ["Publisher"],
        album: "The Show",
        albumId: undefined,
        kind: "episode"
      }
    }),
    opts(),
    now
  );
  assert.equal(episode.state, "The Show", "episodes show the show name");
  assert.equal(episode.buttons[0].url, "https://open.spotify.com/episode/512ojhOuo1ktJprKbVcKyQ");
  assert.equal(episode.assets.large_url, "https://open.spotify.com/episode/512ojhOuo1ktJprKbVcKyQ");

  const long = discordText("x".repeat(300));
  assert.equal(Array.from(long).length, 128);
  assert.ok(long.endsWith("…"));
  assert.equal(Array.from(discordText("😀".repeat(200))).length, 128, "never splits a surrogate pair");
  assert.equal(discordText("A"), "A​", "1-character text is padded to Discord's minimum");
  assert.equal(discordText("  a \n  b  "), "a b");
  assert.equal(discordText("   "), undefined);
  const hugeTitle = buildActivity(snap({ track: { ...track, title: "T".repeat(500), artists: ["A".repeat(100), "B".repeat(100)] } }), opts(), now);
  assert.equal(hugeTitle.details.length, 128);
  assert.equal(hugeTitle.state.length, 128);

  const longUrl = "https://example.com/" + "a".repeat(300);
  assert.equal(largeImage({ ...track, artworkUrl: longUrl, artwork: [] }), "spotlight", "too long for Discord: use the logo asset");
  const noArt = buildActivity(snap({ track: { ...track, artworkUrl: undefined, artwork: [] } }), opts(), now);
  assert.equal(noArt.assets.large_image, "spotlight");
  assert.equal(noArt.assets.small_image, undefined, "no duplicate logo badge");
  assert.equal(
    largeImage({
      ...track,
      artworkUrl: undefined,
      artwork: [
        { url: "https://a/small", width: 64, height: 64 },
        { url: "https://a/big", width: 640, height: 640 }
      ]
    }),
    "https://a/big"
  );

  const first = buildActivity(snap(), opts(), now);
  const jitter = buildActivity(snap({ progressMs: 14_400, progressUpdatedAt: now + 1_000 }), opts(), now + 1_000);
  assert.equal(stabilizeTimestamps(first, jitter).timestamps, first.timestamps, "sampling jitter keeps the old timestamps");
  const seek = buildActivity(snap({ progressMs: 120_000, progressUpdatedAt: now + 1_000 }), opts(), now + 1_000);
  notSame(stabilizeTimestamps(first, seek).timestamps, first.timestamps, "a seek moves the progress bar");
  assert.equal(stabilizeTimestamps(first, null), null);
  console.log("PASS: Listening activity shape, links, episodes, pause, truncation, artwork and seek detection");

  // ---------- Throttle ----------
  {
    const time = fakeTime();
    const { ActivityThrottle } = await load("integrations/discord-presence/throttle.ts", {}, time.globals);
    const sent = [];
    const throttle = new ActivityThrottle(value => (sent.push({ value, at: time.now() }), true), "null");
    for (let i = 0; i < 10; i++) throttle.push(i, String(i));
    await time.advance(749);
    assert.equal(sent.length, 0, "coalesce window");
    await time.advance(1);
    same(
      sent.map(s => s.value),
      [9],
      "a burst sends only the latest value"
    );
    for (let i = 10; i < 40; i++) {
      throttle.push(i, String(i));
      await time.advance(1_000);
    }
    for (const entry of sent) {
      const inWindow = sent.filter(other => other.at > entry.at - 20_000 && other.at <= entry.at).length;
      assert.ok(inWindow <= 5, `at most 5 updates per 20 s (saw ${inWindow})`);
    }
    await time.advance(25_000);
    assert.equal(sent.at(-1).value, 39, "the latest value is sent once the window allows");
    const count = sent.length;
    throttle.push(39, "39");
    await time.advance(30_000);
    assert.equal(sent.length, count, "an unchanged value is not resent");
    throttle.push(null, "null");
    throttle.push(39, "39");
    await time.advance(30_000);
    assert.equal(sent.length, count, "a change that is undone within the coalesce window sends nothing");
    console.log("PASS: SET_ACTIVITY coalescing and the 5-per-20-seconds limit");
  }

  // ---------- Fake Discord over the real IPC pipe ----------
  const pipePath =
    process.platform === "win32" ? `\\\\?\\pipe\\spotlight-discord-test-${process.pid}` : path.join(os.tmpdir(), `spotlight-discord-test-${process.pid}.sock`);
  const discord = new FakeDiscord(pipePath);
  const time = fakeTime();
  let playerState = snap({ progressUpdatedAt: time.now() });
  let playerListener = null;
  const player = {
    getState: () => playerState,
    addEventListener: listener => (playerListener = listener),
    removeEventListener: listener => {
      if (playerListener === listener) playerListener = null;
    }
  };
  const setPlayer = patch => {
    playerState = { ...playerState, progressUpdatedAt: time.now(), ...patch };
    playerListener?.(playerState);
  };
  const BUILT_IN_ID = "111111111111111111";
  const presenceModule = await load(
    "integrations/discord-presence/index.ts",
    {
      "./paths": { __esModule: true, discordIpcPaths: () => [pipePath] },
      "./client-id": { __esModule: true, DISCORD_CLIENT_ID: BUILT_IN_ID },
      "../../player-state-store": { __esModule: true, default: player }
    },
    time.globals
  );
  const { default: Presence, getDiscordPresence, onDiscordPresenceStatus } = presenceModule;
  const memoryWrites = [];
  const memory = { set: (key, value) => memoryWrites.push([key, value]) };
  const statuses = [];
  onDiscordPresenceStatus(status => statuses.push(status));
  const waitFor = async (condition, message) => {
    for (let i = 0; i < 200 && !condition(); i++) await time.settle();
    assert.ok(condition(), message);
  };

  const presence = new Presence();
  assert.equal(getDiscordPresence(), presence);
  assert.equal(presence.getStatus(), "disabled");
  presence.provide(memory, true, 1, "");
  presence.enable();
  await waitFor(() => presence.getStatus() === "not-running", "no Discord pipe: not running");
  same(memoryWrites.at(-1), ["discordPresenceConnectionFailed", true]);
  await time.advance(5_000);
  await time.advance(10_000);
  assert.equal(presence.getStatus(), "not-running");
  assert.equal([...time.timers].length, 1, "exactly one retry is pending");

  await discord.listen();
  await time.advance(20_000);
  await waitFor(() => presence.getStatus() === "connected", "connects once Discord starts");
  same(discord.handshakes[0], { v: 1, client_id: BUILT_IN_ID }, "handshake v1 with the built-in id");
  same(memoryWrites.at(-1), ["discordPresenceConnectionFailed", false]);
  await time.advance(1_000);
  await waitFor(() => discord.activities.length === 1, "the current track is sent after connecting");
  const sentFrame = discord.frames[0];
  assert.equal(sentFrame.cmd, "SET_ACTIVITY");
  assert.equal(sentFrame.args.pid, process.pid);
  assert.equal(typeof sentFrame.nonce, "string");
  const live = sentFrame.args.activity;
  assert.equal(live.type, 2);
  assert.equal(live.details, "Never Gonna Give You Up");
  assert.equal(live.state, "Rick Astley");
  assert.equal(live.assets.large_image, artwork);
  assert.equal(live.timestamps.end - live.timestamps.start, 213_000);
  assert.equal(live.buttons[0].url, "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC");

  discord.ping();
  await waitFor(() => discord.pongs.length === 1, "PING is answered with PONG");
  assert.equal(discord.pongs[0].nonce, "heartbeat");

  // Progress ticks: same track, normal playback. Nothing is resent.
  for (let i = 0; i < 5; i++) {
    await time.advance(1_000);
    // What a provider reports: the real position, sampled now, with up to 400 ms of jitter.
    setPlayer({ progressMs: time.now() - live.timestamps.start - (i % 2) * 400 });
  }
  await time.advance(2_000);
  assert.equal(discord.activities.length, 1, "progress ticks do not resend the activity");

  // Seek: the progress bar moves.
  setPlayer({ progressMs: 150_000 });
  await time.advance(1_000);
  await waitFor(() => discord.activities.length === 2, "a seek resends the timestamps");
  assert.equal(discord.activities[1].timestamps.start, time.now() - 1_000 - 150_000);

  // Skipping through 20 tracks in 4 seconds: throttled and coalesced.
  await time.advance(20_000);
  const before = discord.activities.length;
  for (let i = 0; i < 20; i++) {
    setPlayer({ track: { ...track, title: `Skip ${i}` }, progressMs: 0 });
    await time.advance(200);
  }
  await time.advance(1_000);
  const burst = discord.activities.length - before;
  assert.ok(burst >= 1 && burst <= 5, `skipping is throttled (sent ${burst})`);
  await time.advance(25_000);
  await waitFor(() => discord.activities.at(-1)?.details === "Skip 19", "the final track wins");

  // Pause clears (default), resume restores.
  setPlayer({ state: "paused" });
  await time.advance(1_000);
  await waitFor(() => discord.activities.at(-1) === null, "pause clears the activity");
  assert.equal(discord.frames.at(-1).args.activity, undefined, "clearing sends SET_ACTIVITY without an activity");
  setPlayer({ state: "playing" });
  await time.advance(5_000);
  await waitFor(() => discord.activities.at(-1)?.details === "Skip 19", "resume restores the activity");

  // Paused presence when discordShowPaused is on.
  await time.advance(20_000);
  presence.provide(memory, true, 2, "", true);
  setPlayer({ state: "paused" });
  await time.advance(1_000);
  await waitFor(() => discord.activities.at(-1)?.state === "Paused · Rick Astley", "paused presence");
  assert.equal(discord.activities.at(-1).timestamps, undefined);
  assert.equal(discord.activities.at(-1).status_display_type, 2);

  // Stop clears even with discordShowPaused.
  await time.advance(20_000);
  setPlayer({ track: null });
  await time.advance(1_000);
  await waitFor(() => discord.activities.at(-1) === null, "stopping clears the activity");

  // Discord restarts: reconnect with backoff and restore the activity.
  setPlayer({ track, state: "playing", progressMs: 1_000 });
  await time.advance(20_000);
  const handshakes = discord.handshakes.length;
  await discord.stop();
  await waitFor(() => presence.getStatus() === "not-running", "Discord quitting is noticed");
  await time.advance(5_000);
  await discord.listen();
  await time.advance(10_000);
  await waitFor(() => presence.getStatus() === "connected", "reconnects after Discord restarts");
  assert.equal(discord.handshakes.length, handshakes + 1);
  await time.advance(1_000);
  await waitFor(() => discord.activities.at(-1)?.details === "Never Gonna Give You Up", "activity restored after reconnecting");
  assert.ok(statuses.includes("connecting") && statuses.includes("connected") && statuses.includes("not-running"));

  // Test presence while connected: a sample for 10 s, then the real activity again.
  await time.advance(20_000);
  same(await presence.testPresence(), { ok: true });
  await time.advance(1_000);
  await waitFor(() => discord.activities.at(-1)?.state === "Rich Presence test", "test activity shown");
  await time.advance(10_000);
  await time.advance(1_000);
  await waitFor(() => discord.activities.at(-1)?.details === "Never Gonna Give You Up", "real activity restored after the test");

  // Invalid application id: reported, retried slowly, no spam.
  const BAD_ID = "222222222222222222";
  discord.rejectIds.add(BAD_ID);
  presence.provide(memory, true, 1, BAD_ID, false);
  await waitFor(() => presence.getStatus() === "invalid-client-id", "invalid application id is reported");
  const rejected = discord.handshakes.filter(h => h.client_id === BAD_ID).length;
  assert.equal(rejected, 1, "the id is refused once and not retried on every pipe");
  await time.advance(60_000);
  assert.equal(discord.handshakes.filter(h => h.client_id === BAD_ID).length, rejected, "no fast retries for an invalid id");
  await time.advance(5 * 60_000);
  await waitFor(() => discord.handshakes.filter(h => h.client_id === BAD_ID).length === rejected + 1, "retried after 5 minutes");

  // Disable: the pipe is closed (Discord removes the activity) and nothing is pending.
  presence.disable();
  assert.equal(presence.getStatus(), "disabled");
  await waitFor(() => discord.sockets.size === 0, "disabling closes the pipe");
  assert.equal(playerListener, null, "the player listener is removed");
  assert.equal(time.timers.size, 0, "no timers remain");

  // Test presence while the integration is off: short-lived connection with the configured id.
  const framesBefore = discord.frames.length;
  const OVERRIDE = "333333333333333333";
  same(await presence.testPresence(OVERRIDE), { ok: true });
  assert.equal(discord.handshakes.at(-1).client_id, OVERRIDE);
  await waitFor(() => discord.frames.length === framesBefore + 1, "sample sent");
  assert.equal(discord.activities.at(-1).details, "Spotlight Desktop");
  await time.advance(10_000);
  await waitFor(() => discord.activities.at(-1) === null && discord.sockets.size === 0, "sample cleared and connection closed after 10 s");
  same(await presence.testPresence(BAD_ID), { ok: false, status: "invalid-client-id" });
  await discord.stop();
  same(await presence.testPresence(OVERRIDE), { ok: false, status: "not-running" });
  console.log("PASS: fake Discord pipe: handshake, payload, PING, throttling, seek, pause/stop, reconnect, invalid id, test presence");

  // No application id at all.
  const idle = await load(
    "integrations/discord-presence/index.ts",
    {
      "./paths": { __esModule: true, discordIpcPaths: () => [pipePath] },
      "./client-id": { __esModule: true, DISCORD_CLIENT_ID: "" },
      "../../player-state-store": { __esModule: true, default: player }
    },
    time.globals
  );
  const unconfigured = new idle.default();
  unconfigured.provide(memory, true, 1, "not-a-snowflake");
  unconfigured.enable();
  assert.equal(unconfigured.getStatus(), "no-client-id");
  same(await unconfigured.testPresence(""), { ok: false, status: "no-client-id" });
  unconfigured.disable();
  assert.equal(idle.resolveDiscordClientId(" 123456789012345678 "), "123456789012345678");
  console.log("PASS: missing or invalid application id setting");

  const { showAuxiliaryWindow } = await load("window-behavior.ts");
  const actions = [];
  showAuxiliaryWindow({
    isDestroyed: () => false,
    isMinimized: () => true,
    isVisible: () => false,
    restore: () => actions.push("restore"),
    show: () => actions.push("show"),
    focus: () => actions.push("focus")
  });
  same(actions, ["restore", "show", "focus"]);
  showAuxiliaryWindow({ isDestroyed: () => true });
  console.log("PASS: hidden/minimized Settings windows can be restored and focused");
})().catch(error => {
  console.error(error);
  process.exit(1);
});
