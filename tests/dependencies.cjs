const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const EventEmitter = require("node:events");

(async () => {
  const root = path.resolve(__dirname, "..");
  const installer = path.dirname(require.resolve("electron-winstaller"));
  const asar = require.resolve("@electron/asar", { paths: [installer] });
  const legacyGlob = require(require.resolve("glob", { paths: [path.dirname(asar)] }));
  const globOpts = { cwd: root, ignore: ["yarn.lock"] };
  const pattern = "{package.json,yarn.lock}";
  assert.equal(legacyGlob.hasMagic(pattern), true);
  assert.deepEqual(legacyGlob.sync(pattern, globOpts), ["package.json"]);
  assert.deepEqual(await require("node:util").promisify(legacyGlob.glob)(pattern, globOpts), ["package.json"]);
  // Exercise the installer's actual callback adapter, including process-exit cleanup.
  const scratch = require("node:child_process").execFileSync(process.execPath, ["-e", `
    const fs = require("node:fs");
    const path = require("node:path");
    require("electron-winstaller/lib/temp-utils").createTempDir("si-").then(dir => {
      fs.mkdirSync(path.join(dir, "nested"));
      process.stdout.write(dir);
    });
  `], { cwd: root, encoding: "utf8" });
  assert.equal(path.dirname(scratch), path.resolve(os.tmpdir()));
  assert.ok(path.basename(scratch).startsWith("si-"));
  assert.ok(!fs.existsSync(scratch), "temporary installer files must be cleaned on exit");
  console.log("PASS: installer scratch directory is created and cleaned on exit");
  const parsed = require("typescript-eslint").parser.parseForESLint(fs.readFileSync(path.join(root, "src/shared/store/schema.ts"), "utf8"), {
    filePath: path.join(root, "src/shared/store/schema.ts"),
    project: "tsconfig.json",
    tsconfigRootDir: root
  });
  assert.ok(parsed.services.program, "patched minimatch must preserve typed parser project discovery");
  console.log("PASS: lint parser discovers typed projects with patched minimatch");
  const { default: Conf } = await import("conf");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "spotlight-upgrade-test-"));
  const store = new Conf({ cwd: directory, defaults: { integrations: {} } });
  store.set("integrations.companionServerAuthTokens", "fixture");
  store.set("appearance.zoom", 80);
  const reloaded = new Conf({ cwd: directory });
  assert.equal(reloaded.get("integrations.companionServerAuthTokens"), "fixture");
  assert.equal(reloaded.get("appearance.zoom"), 80);
  console.log("PASS: Conf settings and saved companion credentials survive reload");

  // Host and Origin guards of the companion server, table driven (the server test below covers them end to end).
  const originBundle = await require("esbuild").build({
    entryPoints: [path.join(root, "src/main/integrations/companion-server/api-shared/origin.ts")],
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false
  });
  const originModule = { exports: {} };
  vm.runInNewContext(originBundle.outputFiles[0].text, { module: originModule, exports: originModule.exports });
  const { isLocalHostHeader, isTrustedCompanionOrigin } = originModule.exports;
  const hostCases = [
    ["localhost", true],
    ["LOCALHOST", true],
    ["Localhost:9873", true],
    ["127.0.0.1", true],
    ["127.0.0.1:65535", true],
    ["[::1]", true],
    ["[::1]:9873", true],
    [undefined, false],
    ["", false],
    [" localhost", false],
    ["localhost.evil.com", false],
    ["localhost.evil.com:9873", false],
    ["127.0.0.1.evil.com", false],
    ["evil.com", false],
    ["127.0.0.2", false],
    ["0.0.0.0", false],
    ["localhost:65536", false],
    ["localhost:123456", false],
    ["localhost:", false],
    ["localhost:abc", false],
    ["user@localhost", false],
    ["localhost/path", false],
    ["localhost?x=1", false],
    ["::1", false],
    ["[::1", false],
    ["[::2]:80", false]
  ];
  for (const [host, expected] of hostCases) assert.equal(isLocalHostHeader(host), expected, "Host " + JSON.stringify(host));
  const originCases = [
    [undefined, true],
    ["null", true],
    ["file://", true],
    ["file:///", true],
    ["http://localhost", true],
    ["http://localhost/", true],
    ["HTTP://LOCALHOST:9873", true],
    ["https://127.0.0.1", true],
    ["http://[::1]:9873", true],
    [["http://localhost"], false],
    [[], false],
    ["", false],
    ["https://localhost.evil.com", false],
    ["http://localhost:70000", false],
    ["http://localhost/path", false],
    ["http://localhost:9873//", false],
    ["http://user@localhost", false],
    ["ftp://localhost", false],
    ["custom://example.com", false],
    ["file://example.com", false],
    ["https://example.com", false]
  ];
  for (const [origin, expected] of originCases) assert.equal(isTrustedCompanionOrigin(origin), expected, "Origin " + JSON.stringify(origin));
  console.log("PASS: companion Host and Origin guards accept only loopback authorities");

  // Atomic writes (local-performance.json): the target is replaced whole, temp files are unique and never left behind.
  const atomicBundle = await require("esbuild").build({
    entryPoints: [path.join(root, "src/main/integrations/atomic-write.ts")],
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false
  });
  const atomicModule = { exports: {} };
  vm.runInNewContext(atomicBundle.outputFiles[0].text, { module: atomicModule, exports: atomicModule.exports, require, process });
  const atomicDir = fs.mkdtempSync(path.join(os.tmpdir(), "spotlight-atomic-"));
  const atomicFile = path.join(atomicDir, "local-performance.json");
  await Promise.all(Array.from({ length: 20 }, (_, n) => atomicModule.exports.writeFileAtomic(atomicFile, JSON.stringify({ n }))));
  assert.ok(Number.isInteger(JSON.parse(fs.readFileSync(atomicFile, "utf8")).n), "the file always holds one complete write");
  assert.deepEqual(fs.readdirSync(atomicDir), ["local-performance.json"], "no temp files remain");
  await assert.rejects(atomicModule.exports.writeFileAtomic(path.join(atomicDir, "missing", "x.json"), "{}"));
  assert.deepEqual(fs.readdirSync(atomicDir), ["local-performance.json"]);
  fs.rmSync(atomicDir, { recursive: true, force: true });
  console.log("PASS: atomic writes replace the file whole and leave no temp files");

  // The Settings page keeps a strict CSP: no wildcard https images, no WebSocket sources in the shipped HTML.
  const settingsHtml = fs.readFileSync(path.join(root, "src/renderer/windows/settings/index.html"), "utf8");
  const settingsCsp = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(settingsHtml)?.[1];
  assert.ok(settingsCsp, "Settings declares a CSP");
  assert.ok(/connect-src 'self';/.test(settingsCsp) && !/\bwss?:/.test(settingsCsp), "Settings connect-src is 'self' only");
  assert.ok(!/img-src[^;]*\shttps:(\s|;|$)/.test(settingsCsp), "Settings img-src does not allow every https host");
  assert.ok(/script-src 'self';/.test(settingsCsp) && /object-src 'none'/.test(settingsCsp), "Settings keeps script-src 'self' and no plugins");
  console.log("PASS: Settings page CSP is strict");

  const authBundle = await require("esbuild").build({
    entryPoints: [path.join(root, "src/main/integrations/companion-server/api-shared/auth.ts")],
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false,
    external: ["electron"]
  });
  const authModule = { exports: {} };
  let now = 0;
  const timers = new Set();
  let storageLocked = false;
  let decryptions = 0;
  const authStorage = {
    encryptString: text => Buffer.from(text),
    decryptString: bytes => {
      decryptions++;
      if (storageLocked) throw new Error("private storage error details");
      return bytes.toString();
    }
  };
  vm.runInNewContext(authBundle.outputFiles[0].text, {
    module: authModule,
    exports: authModule.exports,
    Buffer,
    Date: { now: () => now },
    require: name => name === "crypto" ? { ...crypto, randomInt: max => max - 1 } : name === "electron" ? { safeStorage: authStorage } : require(name),
    setTimeout: (run, delay) => {
      assert.equal(delay, 60_000);
      const timer = { run, unref() {} };
      timers.add(timer);
      return timer;
    },
    clearTimeout: timer => timers.delete(timer)
  });
  const { issue, consume } = authModule.exports.createPairingCodes();
  const [first, other] = await Promise.all([issue("deck", "1.0.0", "Deck"), issue("obs", "2.0.0", "OBS")]);
  assert.equal(first, "9999");
  assert.equal(other, "0000", "a collision wraps around without waiting for a timer");
  const originalTimer = [...timers][0];
  assert.equal(consume("obs", first), false);
  assert.equal(consume("deck", first).appName, "Deck");
  assert.equal(consume("deck", first), false, "pairing codes are single use");
  assert.equal(timers.has(originalTimer), false);
  now = 10_000;
  assert.equal(await issue("deck", "1.0.1", "Updated Deck"), first);
  now = 60_000;
  originalTimer.run();
  assert.equal(consume("obs", other), false, "expired codes are invalid even before their timer runs");
  assert.equal(consume("deck", first).appVersion, "1.0.1", "an earlier timer cannot expire a reused code");
  assert.equal(timers.size, 0);
  console.log("PASS: immediate companion pairing, collisions, expiry, and one-time codes");

  const { createAuthToken, isAuthValid, clearAuthTokenCache, listCompanions, revokeCompanion } = authModule.exports;
  store.set("integrations.companionServerAuthTokens", null);
  const deckToken = createAuthToken(store, "deck", "1.0.0", "Deck");
  const encryptedDeck = store.get("integrations.companionServerAuthTokens");
  const companions = structuredClone(listCompanions(store));
  const deckId = companions[0].id;
  assert.deepEqual(companions, [{ id: deckId, appId: "deck", appVersion: "1.0.0", appName: "Deck" }], "settings receives no token hashes or metadata");
  storageLocked = true;
  assert.equal(isAuthValid(store, deckToken)[0], false);
  assert.throws(() => listCompanions(store), /could not be read/);
  assert.throws(() => revokeCompanion(store, deckId), /could not be read/);
  assert.throws(() => createAuthToken(store, "obs", "1.0.0", "OBS"), { message: "Companion authorizations could not be read" });
  assert.equal(store.get("integrations.companionServerAuthTokens"), encryptedDeck, "a failed read must not overwrite existing pairings");
  storageLocked = false;
  assert.equal(isAuthValid(store, deckToken)[0], true, "retry after storage recovers without re-pairing");
  const reads = decryptions;
  assert.equal(isAuthValid(store, deckToken)[0], true);
  assert.equal(decryptions, reads, "successful reads stay cached");
  clearAuthTokenCache();
  assert.equal(isAuthValid(store, deckToken)[0], true);
  assert.equal(decryptions, reads + 1);
  const obsToken = createAuthToken(store, "obs", "1.0.0", "OBS");
  assert.equal(isAuthValid(store, deckToken)[0], true);
  assert.equal(isAuthValid(store, obsToken)[0], true);
  console.log("PASS: companion credentials survive storage failures, cache invalidation, and recovery");

  const beforeRevoke = store.get("integrations.companionServerAuthTokens");
  const { encryptString } = authStorage;
  authStorage.encryptString = () => { throw new Error("encryption failed"); };
  assert.equal(revokeCompanion(store, "deck"), false, "an app ID is not a pairing ID and must not trigger a write");
  assert.throws(() => revokeCompanion(store, deckId), /encryption failed/);
  assert.equal(store.get("integrations.companionServerAuthTokens"), beforeRevoke);
  authStorage.encryptString = encryptString;
  assert.equal(revokeCompanion(store, deckId), true);
  assert.equal(isAuthValid(store, deckToken)[0], false, "a revoked token is not retained in the cache");
  assert.equal(isAuthValid(store, obsToken)[0], true, "a pairing added after listing is preserved");
  const newDeckToken = createAuthToken(store, "deck", "1.1.0", "Deck");
  assert.equal(revokeCompanion(store, deckId), false, "a stale window cannot revoke a replacement pairing");
  assert.equal(isAuthValid(store, newDeckToken)[0], true);
  console.log("PASS: settings lists only companion details and revokes individual pairings safely");

  const { outputFiles } = await require("esbuild").build({
    entryPoints: [path.join(__dirname, "../src/main/integrations/companion-server/index.ts")],
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false,
    external: ["electron", "electron-log", "conf", "fastify", "socket.io"]
  });
  const module = { exports: {} };
  const ipcMain = new EventEmitter();
  const memoryEvents = new EventEmitter();
  let pairing = false;
  const memoryStore = {
    get: key => key === "safeStorageAvailable" || (key === "companionServerAuthWindowEnabled" && pairing),
    set: (key, value) => {
      assert.equal(key, "companionServerAuthWindowEnabled");
      const previous = pairing;
      pairing = value;
      memoryEvents.emit("changed", { [key]: pairing }, { [key]: previous });
    },
    onStateChanged: fn => memoryEvents.on("changed", fn),
    removeOnStateChanged: fn => memoryEvents.off("changed", fn)
  };
  const prompts = [];
  const promptShown = Promise.withResolvers();
  class ApprovalWindow extends EventEmitter {
    constructor({ webPreferences }) {
      super();
      this.requestId = webPreferences.additionalArguments[0];
      this.webContents = Object.assign(new EventEmitter(), { mainFrame: {}, setWindowOpenHandler() {} });
      prompts.push(this);
    }
    loadFile() {}
    show() { promptShown.resolve(); }
    flashFrame() {}
    isDestroyed() { return this.closed === true; }
    close() {
      this.closed = true;
      this.emit("closed");
    }
  }
  vm.runInNewContext(outputFiles[0].text, {
    module,
    exports: module.exports,
    __dirname,
    ALL_WINDOWS_VITE_DEV_SERVER_URL: null,
    // Fastify checks instanceof Error before translating a thrown error into an HTTP status.
    Error,
    setInterval,
    clearInterval,
    Buffer,
    process,
    console,
    setTimeout,
    clearTimeout,
    URL,
    TextEncoder,
    TextDecoder,
    require: name => {
      if (name === "electron") return { ipcMain, BrowserWindow: ApprovalWindow, safeStorage: { decryptString: bytes => bytes.toString(), encryptString: text => Buffer.from(text) } };
      if (name === "electron-log") return { warn() {}, info() {}, error() {} };
      return require(name);
    }
  });
  const commands = [];
  const tokens = ["toggle-test", "volume-test", "repeat-test"];
  store.set(
    "integrations.companionServerAuthTokens",
    Buffer.from(
      JSON.stringify(
        tokens.map((token, i) => ({
          id: String(i),
          token: crypto.createHash("sha256").update(token).digest("hex")
        }))
      )
    ).toString("hex")
  );
  const companion = new module.exports.default();
  const playlists = [{ uri: "spotify:playlist:37i9dQZF1DXcBWIGoYBM5M", kind: "playlist", title: "Test playlist", artworkUrl: "https://i.scdn.co/image/art" }];
  const playback = {
    provider: {},
    execute: async command => commands.push(command),
    listPlaylists: async () => [...playlists, { uri: "spotify:album:37i9dQZF1DXcBWIGoYBM5M", kind: "album", title: "Not a playlist" }]
  };
  companion.provide(store, memoryStore, playback);
  companion.listenPort = 0;
  await companion.enable();
  const server = companion.fastifyServer;
  assert.ok(server?.server.listening);
  try {
    let response = await server.inject({ method: "GET", url: "/api/v1/state" });
    assert.equal(response.statusCode, 401);
    const payloads = [{ command: "playPause" }, { command: "setVolume", data: 65 }, { command: "repeatMode", data: 2 }];
    for (let i = 0; i < payloads.length; i++) {
      response = await server.inject({ method: "POST", url: "/api/v1/command", headers: { authorization: tokens[i] }, payload: payloads[i] });
      assert.equal(response.statusCode, 204, response.body);
    }
    assert.equal(commands[0].type, "playPause");
    assert.equal(commands[1].volume, 65);
    assert.deepEqual({ ...commands[2] }, { type: "setRepeat", repeat: "track" });
    response = await server.inject({
      method: "POST",
      url: "/api/v1/command",
      headers: { authorization: tokens[0] },
      payload: { command: "setVolume", data: 101 }
    });
    assert.equal(response.statusCode, 400);
    response = await server.inject({ method: "GET", url: "/api/v1/state", headers: { authorization: tokens[0] } });
    assert.equal(response.statusCode, 200);
    assert.ok(Object.hasOwn(response.json(), "player"));
    console.log("PASS: TypeBox 1/Fastify validates existing authenticated Stream Deck commands and rejects invalid input");
    response = await server.inject({ method: "GET", url: "/api/v1/playlists", headers: { authorization: tokens[0] } });
    assert.equal(response.statusCode, 200, response.body);
    assert.deepEqual(response.json(), [
      { id: playlists[0].uri, title: "Test playlist", thumbnails: [{ url: playlists[0].artworkUrl, width: 300, height: 300 }], thumbnailUrl: playlists[0].artworkUrl }
    ]);
    console.log("PASS: companion playlists come from the active provider, playlists only");

    response = await server.inject({ method: "GET", url: "/api/v2/state" });
    assert.equal(response.statusCode, 401);
    response = await server.inject({ method: "GET", url: "/api/v2/state", headers: { authorization: tokens[0] } });
    assert.equal(response.statusCode, 200, response.body);
    assert.ok(Object.hasOwn(response.json(), "provider") && Object.hasOwn(response.json(), "progressUpdatedAt") && Object.hasOwn(response.json(), "serverTime"));
    const sendV2 = payload => server.inject({ method: "POST", url: "/api/v2/command", headers: { authorization: tokens[0] }, payload });
    response = await sendV2({ type: "setRepeat", repeat: "context" });
    assert.equal(response.statusCode, 204, response.body);
    assert.deepEqual({ ...commands.at(-1) }, { type: "setRepeat", repeat: "context" });
    response = await sendV2({ type: "transferToDevice", deviceId: "abc123", play: true });
    assert.equal(response.statusCode, 204, response.body);
    assert.equal(commands.at(-1).deviceId, "abc123");
    for (const invalid of [{ type: "seekTo", positionMs: -1 }, { type: "setVolume", volume: 101 }, { type: "playUri", uri: "https://example.com" }, { type: "eval" }, []]) {
      response = await sendV2(invalid);
      assert.equal(response.statusCode, 400, JSON.stringify(invalid));
      assert.equal(response.json().code, "INVALID_COMMAND");
    }
    response = await server.inject({ method: "GET", url: "/api/v2/playlists", headers: { authorization: tokens[0] } });
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.json().length, 2, "v2 returns every library item with its kind");
    response = await server.inject({ method: "GET", url: "/metadata" });
    assert.deepEqual(response.json().apiVersions, ["v1", "v2"]);
    console.log("PASS: companion v2 exposes snapshots and validated player commands");

    const pause = () => new Promise(resolve => setTimeout(resolve, 150));
    const send = (token, payload) => server.inject({ method: "POST", url: "/api/v1/command", headers: { authorization: token }, payload });
    await pause();
    companion.provide(store, memoryStore, { provider: null });
    response = await server.inject({ method: "GET", url: "/api/v1/playlists", headers: { authorization: tokens[1] } });
    assert.equal(response.json().code, "PLAYER_UNAVAILABLE");
    response = await send(tokens[0], { command: "next" });
    assert.equal(response.json().code, "PLAYER_UNAVAILABLE");
    companion.provide(store, memoryStore, playback);
    assert.equal((await send(tokens[1], { command: "next" })).statusCode, 204);
    assert.equal(commands.at(-1).type, "next");
    assert.equal((await send(tokens[2], { command: "playQueueIndex", data: 0.5 })).statusCode, 400);
    console.log("PASS: companion reports an unavailable player and recovers when a provider is active");
    response = await server.inject({ method: "GET", url: "/metadata", headers: { host: "attacker.example:9873" } });
    assert.equal(response.statusCode, 403, "a rebound DNS name must not reach the API");
    response = await server.inject({ method: "GET", url: "/metadata", headers: { host: "127.0.0.1:9873" } });
    assert.equal(response.statusCode, 200);
    const metadata = headers => server.inject({ method: "GET", url: "/metadata", headers });
    for (const origin of ["file://", "null", "http://localhost:9873", "http://[::1]:9873", "https://127.0.0.1"]) {
      assert.equal((await metadata({ origin })).statusCode, 200, origin);
    }
    for (const origin of ["https://example.com", "custom://example.com", "file://example.com", "http://localhost/path"]) {
      assert.equal((await metadata({ origin })).statusCode, 403, origin);
    }
    assert.equal((await metadata({ host: "localhost:65536" })).statusCode, 403);
    const appId = "deck";
    const requestCode = () => server.inject({
      method: "POST", url: "/api/v1/auth/requestcode", payload: { appId, appName: "Stream Deck", appVersion: "1.0.0" }
    });
    const requestApproval = code => server.inject({ method: "POST", url: "/api/v1/auth/request", payload: { appId, code } });
    const burst = () => Promise.all(Array.from({ length: 21 }, requestCode));
    assert.equal((await burst()).filter(reply => reply.statusCode === 429).length, 1);
    memoryStore.set("companionServerAuthWindowEnabled", true);
    const attempts = await burst();
    assert.equal(attempts.filter(reply => reply.statusCode === 200).length, 20);
    assert.equal(attempts.filter(reply => reply.statusCode === 429).length, 1);
    const [firstCode, pendingCode] = attempts.filter(reply => reply.statusCode === 200).map(reply => reply.json().code);
    const pendingApproval = Promise.resolve(requestApproval(pendingCode));
    await Promise.race([promptShown.promise, pendingApproval.then(reply => assert.fail(reply.body))]);
    assert.equal(prompts.length, 1);
    memoryStore.set("companionServerAuthWindowEnabled", false);
    memoryStore.set("companionServerAuthWindowEnabled", true);
    assert.equal(prompts[0].closed, true);
    assert.equal((await pendingApproval).json().code, "AUTHORIZATION_DENIED");
    assert.equal(ipcMain.listenerCount(`companionAuthorization:result:${prompts[0].requestId}`), 0);
    assert.equal((await requestApproval(firstCode)).json().code, "AUTHORIZATION_INVALID");
    assert.equal((await requestCode()).statusCode, 200, "a new pairing session gets a fresh retry budget");
    console.log("PASS: independent pairing retry budgets, burst cap and immediate session reset");
    assert.equal(prompts.length, 1, "an unused code cannot cross pairing sessions");
    memoryStore.set("companionServerAuthWindowEnabled", false);
    console.log("PASS: closing pairing cancels approval dialogs and invalidates unused codes");
    await pause();
    response = await server.inject({
      method: "POST",
      url: "/api/v1/command",
      headers: { authorization: tokens[1] },
      payload: { command: "changeVideo", data: { videoId: "not a video id" } }
    });
    assert.equal(response.statusCode, 400);
    assert.equal(response.json().code, "INVALID_CHANGE_REQUEST", response.body);
    await pause();
    response = await server.inject({ method: "POST", url: "/api/v1/command", headers: { authorization: tokens[2] }, payload: { command: "seekTo", data: 5 } });
    assert.equal(response.json().code, "INVALID_SEEK_POSITION", "seeking with nothing loaded is a client error, not a server fault");

    const WebSocket = require("ws");
    const connect = (headers, auth, keepOpen = false) =>
      new Promise(resolve => {
        const socket = new WebSocket(`ws://127.0.0.1:${server.server.address().port}/socket.io/?EIO=4&transport=websocket`, { headers });
        socket.on("error", () => {});
        socket.on("unexpected-response", (_request, reply) => resolve(`rejected ${reply.statusCode}`));
        socket.on("message", data => {
          const packet = data.toString();
          if (packet.startsWith("0{")) return socket.send(`40/api/v1/realtime,${JSON.stringify(auth)}`);
          if (!packet.startsWith("40/api/v1/realtime") && !packet.startsWith("44/api/v1/realtime")) return;
          if (keepOpen && packet.startsWith("40")) return resolve(socket);
          socket.close();
          resolve(packet.startsWith("40") ? "connected" : "refused");
        });
      });
    assert.equal(await connect({ Origin: "https://attacker.example" }, { token: tokens[0] }), "rejected 400");
    assert.equal(await connect({ Origin: "custom://example.com" }, { token: tokens[0] }), "rejected 400");
    assert.equal(await connect({ Host: "attacker.example:9873" }, { token: tokens[0] }), "rejected 400");
    // A token that is not a string used to throw inside the handshake and end the application.
    assert.equal(await connect({}, { token: { length: 1 } }), "refused");
    assert.equal(await connect({}, {}), "refused");
    assert.equal(await connect({}, { token: tokens[0] }), "connected");
    assert.equal(await connect({ Origin: "null" }, { token: tokens[0] }), "connected");
    assert.equal(await connect({ Origin: "file://" }, { token: tokens[0] }), "connected");
    console.log("PASS: companion rejects foreign hosts and website origins, malformed socket tokens and unsafe identifiers");
    const connectV2 = (auth, command) =>
      new Promise(resolve => {
        const socket = new WebSocket(`ws://127.0.0.1:${server.server.address().port}/socket.io/?EIO=4&transport=websocket`);
        const events = [];
        socket.on("error", () => {});
        socket.on("message", data => {
          const packet = data.toString();
          if (packet.startsWith("0{")) return socket.send(`40/api/v2/realtime,${JSON.stringify(auth)}`);
          if (packet.startsWith("44/api/v2/realtime")) {
            socket.close();
            return resolve({ refused: true, events });
          }
          if (packet.startsWith("40/api/v2/realtime") && command) socket.send(`42/api/v2/realtime,1${JSON.stringify(["command", command])}`);
          if (packet.startsWith("42/api/v2/realtime,")) events.push(JSON.parse(packet.slice("42/api/v2/realtime,".length)));
          if (packet.startsWith("43/api/v2/realtime,1")) events.push(["ack", ...JSON.parse(packet.slice("43/api/v2/realtime,1".length))]);
          if (events.some(event => event[0] === "state") && (!command || events.some(event => event[0] === "ack"))) {
            socket.close();
            resolve({ refused: false, events });
          }
        });
      });
    assert.equal((await connectV2({ token: "wrong" })).refused, true);
    const live = await connectV2({ token: tokens[1] }, { type: "toggleShuffle" });
    assert.equal(live.refused, false);
    assert.ok(Object.hasOwn(live.events.find(event => event[0] === "state")[1], "provider"));
    assert.equal(live.events.find(event => event[0] === "ack")[1].ok, true);
    assert.equal(commands.at(-1).type, "toggleShuffle");
    const rejected = await connectV2({ token: tokens[1] }, { type: "setVolume", volume: "loud" });
    assert.deepEqual(rejected.events.find(event => event[0] === "ack")[1], { ok: false, error: "INVALID_COMMAND" });
    console.log("PASS: companion v2 realtime sends the current state, acknowledges commands and rejects bad tokens");
    memoryStore.set("companionServerAuthWindowEnabled", true);
    ApprovalWindow.prototype.show = function () {
      setImmediate(() => {
        ipcMain.emit(`companionAuthorization:result:${this.requestId}`, { sender: this.webContents, senderFrame: {} }, false);
        ipcMain.emit(`companionAuthorization:result:${this.requestId}`, { sender: this.webContents, senderFrame: this.webContents.mainFrame }, true);
      });
    };
    const approved = await requestApproval((await requestCode()).json().code);
    assert.equal(approved.statusCode, 200, approved.body);
    assert.equal(pairing, false);
    assert.equal(await connect({ Origin: "file://" }, { token: approved.json().token }), "connected");
    console.log("PASS: a newly approved Stream Deck companion can connect after pairing closes");
    const kept = await connect({}, { token: approved.json().token }, true);
    const revoked = await connect({}, { token: tokens[0] }, true);
    const waitForClose = socket => EventEmitter.once(socket, "close", { signal: AbortSignal.timeout(5000) });
    const disconnected = waitForClose(revoked);
    assert.equal(revokeCompanion(store, "0"), true);
    await disconnected;
    assert.equal(kept.readyState, WebSocket.OPEN);
    const closed = waitForClose(kept);
    await Promise.all([companion.disable(), closed]);
    assert.equal(server.server.listening, false);
    console.log("PASS: revocation disconnects only its live client; server shutdown drains open sockets");
  } finally {
    await companion.disable();
    assert.equal(memoryEvents.listenerCount("changed"), 0);
  }

})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
