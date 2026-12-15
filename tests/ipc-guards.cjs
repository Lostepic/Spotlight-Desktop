// IPC guard table: the ipcMain channels of ten modules (settings, playback, connect, integrations, history, lyrics,
// engine, playlists, sleep timer, diagnostics) are exercised with a fake ipcMain and a fake AppContext. Channels registered
// in application.ts, small-display and the companion server are not loaded here (see tests/links.cjs and the built test).
//   1. From a sender of the wrong kind a handler must do nothing and return an inert value.
//   2. From an allowed sender, malformed payloads (including __proto__ and Object.prototype names) must not throw,
//      write settings, run playback commands or pollute Object.prototype.
//   3. Targeted rules (help keys, non-boolean memoryStore values, validated commands) are asserted per channel.
// Read-only against src: a failure here is a bug in the module that registers the channel.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "spotlight-ipc-"));
const handlers = new Map(); // channel -> { fn, module, kind: "on" | "handle" }
const effects = []; // side effects outside the context (shell, dialog, clipboard, files opened by the user)
let currentModule = "";

const quiet = { info() {}, warn() {}, debug() {}, error() {}, transports: { file: { getFile: () => ({ path: path.join(tmp, "main.log") }) } } };
const inert = () => new Proxy(function () {}, { get: (_t, key) => (key === "then" ? undefined : inert()), apply: () => undefined });
const record =
  name =>
  (...args) => (effects.push(name), undefined);
const electron = new Proxy(
  {
    app: {
      getPath: () => tmp,
      getVersion: () => "test",
      isPackaged: true,
      once() {},
      on() {},
      relaunch: record("app.relaunch"),
      exit: record("app.exit")
    },
    ipcMain: {
      on: (channel, fn) => handlers.set(channel, { fn, module: currentModule, kind: "on" }),
      handle: (channel, fn) => handlers.set(channel, { fn, module: currentModule, kind: "handle" }),
      once() {},
      removeHandler() {}
    },
    safeStorage: { isEncryptionAvailable: () => false, encryptString: text => Buffer.from(text), decryptString: bytes => bytes.toString() },
    shell: { openExternal: async url => (effects.push("shell.openExternal:" + url), undefined), openPath: async () => (effects.push("shell.openPath"), "") },
    dialog: {
      showMessageBox: async () => (effects.push("dialog.showMessageBox"), { response: 0 }),
      showSaveDialog: async () => (effects.push("dialog.showSaveDialog"), { canceled: true }),
      showOpenDialog: async () => (effects.push("dialog.showOpenDialog"), { canceled: true })
    },
    clipboard: { writeText: () => effects.push("clipboard.writeText") },
    BrowserWindow: { fromWebContents: () => null, getAllWindows: () => [] },
    net: { fetch: async () => Promise.reject(new Error("no network in tests")) }
  },
  { get: (target, key) => (key in target ? target[key] : inert()) }
);

async function load(file) {
  const { outputFiles } = await require("esbuild").build({
    entryPoints: [path.join(__dirname, "..", file)],
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false,
    logLevel: "silent",
    external: ["electron", "electron-log", "conf"]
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
    AbortController,
    AbortSignal,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    queueMicrotask,
    fetch: async () => Promise.reject(new Error("no network in tests")),
    require: name => (name === "electron" ? electron : name === "electron-log" ? { __esModule: true, default: quiet, ...quiet } : require(name))
  });
  return module.exports;
}

const getDeep = (object, key) => key.split(".").reduce((value, part) => (value === undefined || value === null ? undefined : value[part]), object);
function setDeep(object, key, value) {
  const parts = key.split(".");
  const last = parts.pop();
  const target = parts.reduce((current, part) => (current[part] ??= {}), object);
  target[last] = value;
}

async function main() {
  const { TrayIconStyle, ThemePreset } = await load("src/shared/store/schema.ts");
  const { ENGINE_DEFAULT_DEVICE_NAME } = await load("src/shared/engine.ts");

  // The real defaults, evaluated from application.ts so this test follows the schema.
  const appText = fs.readFileSync(path.join(__dirname, "../src/main/application.ts"), "utf8");
  const source = ts.createSourceFile("application.ts", appText, ts.ScriptTarget.Latest, true);
  const declaration = source.statements
    .filter(node => ts.isVariableStatement(node))
    .flatMap(node => [...node.declarationList.declarations])
    .find(node => node.name.getText(source) === "defaultSettings");
  assert.ok(declaration?.initializer, "application.ts declares defaultSettings");
  const defaults = JSON.parse(
    JSON.stringify(
      vm.runInNewContext(ts.transpile("const defaults = " + declaration.initializer.getText(source) + ";") + "\ndefaults", {
        TrayIconStyle,
        ThemePreset,
        ENGINE_DEFAULT_DEVICE_NAME
      })
    )
  );

  // Fake context.
  const data = JSON.parse(JSON.stringify(defaults));
  data.connect.clientId = "0123456789abcdef0123456789abcdef";
  data.connect.refreshToken = "secret-refresh";
  data.integrations.companionServerAuthTokens = null;
  data.integrations.listenBrainzToken = "secret-lb";
  const writes = [];
  const store = {
    get store() {
      return data;
    },
    get: (key, fallback) => getDeep(data, key) ?? fallback,
    set(key, value) {
      writes.push(key);
      if (typeof key === "string") setDeep(data, key, value);
      else Object.assign(data, JSON.parse(JSON.stringify(key)));
    },
    delete: key => writes.push("delete:" + key),
    clear: () => writes.push("clear"),
    onDidChange() {
      return () => undefined;
    },
    onDidAnyChange() {
      return () => undefined;
    }
  };
  const memory = { safeStorageAvailable: true, companionServerAuthWindowEnabled: false };
  const memorySets = [];
  const memoryStore = {
    get: key => memory[key],
    set: (key, value) => (memorySets.push([key, value]), (memory[key] = value)),
    snapshot: () => ({ ...memory }),
    onStateChanged() {
      return () => undefined;
    }
  };
  const calls = [];
  const spy = name =>
    new Proxy(
      {},
      {
        get: (_target, key) =>
          key === "then" ? undefined : key === "beforeProviderStop" ? () => () => undefined : (...args) => (calls.push(`${name}.${String(key)}`), undefined)
      }
    );
  let allowed = null; // the one sender kind that is accepted
  const context = {
    store,
    memoryStore,
    playback: spy("playback"),
    engine: spy("engine"),
    defaultSettings: defaults,
    getMainWindow: () => null,
    getSettingsWindow: () => null,
    senderIs: (event, kind) => allowed === kind && event.kind === kind
  };

  const modules = [
    ["src/main/ipc/settings-ipc.ts", "registerSettingsIpc"],
    ["src/main/ipc/playback-ipc.ts", "registerPlaybackIpc"],
    ["src/main/ipc/connect-ipc.ts", "registerConnectIpc"],
    ["src/main/ipc/integrations-ipc.ts", "registerIntegrationsIpc"],
    ["src/main/history/index.ts", "registerHistoryIpc"],
    ["src/main/lyrics/index.ts", "registerLyricsIpc"],
    ["src/main/engine/ipc.ts", "registerEngineIpc"],
    ["src/main/playlist-tools.ts", "registerPlaylistToolsIpc"],
    ["src/main/sleep-timer.ts", "registerSleepTimerIpc"],
    ["src/main/diagnostics.ts", "registerDiagnostics"]
  ];
  for (const [file, name] of modules) {
    currentModule = file;
    const exported = await load(file);
    assert.equal(typeof exported[name], "function", `${file} exports ${name}`);
    exported[name](context);
  }
  assert.ok(handlers.size >= 40, `registered ${handlers.size} channels`);
  for (const [channel, { module }] of handlers) {
    assert.ok(/^[a-zA-Z]+:[a-zA-Z]+$/.test(channel), `${channel} (${module}) is namespace:action`);
  }

  const event = kind => ({ kind, sender: {}, reply: (...args) => effects.push("reply:" + args[0]) });
  const run = async (channel, kind, ...args) => {
    const entry = handlers.get(channel);
    assert.ok(entry, `${channel} is registered`);
    try {
      const result = entry.fn(event(kind), ...args);
      return entry.kind === "handle" ? await result : result;
    } catch (error) {
      throw new Error(`${channel} (${entry.module}) threw for ${kind} with ${JSON.stringify(args)?.slice(0, 80)}: ${error.message}`);
    }
  };
  const snapshot = () => JSON.stringify({ data, memorySets, calls, effects, writes });
  const isDenied = result =>
    result === undefined ||
    result === null ||
    result === false ||
    result === "disabled" ||
    (Array.isArray(result) && result.length === 0) ||
    (typeof result === "object" && (result.ok === false || result.active === false));

  const hostile = JSON.parse('{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}}}');
  const payloads = [
    [],
    [undefined],
    [null],
    [""],
    ["__proto__"],
    ["toString"],
    ["constructor"],
    ["hasOwnProperty"],
    ["connect.refreshToken"],
    ["x".repeat(100_000)],
    [0],
    [-1],
    [NaN],
    [true],
    [[]],
    [["__proto__"]],
    [{}],
    [hostile],
    [{ type: "playUri", uri: { toString: () => "spotify:track:0000000000000000000000" } }],
    [{ type: "__proto__" }],
    [{ connect: { refreshToken: "stale" }, __proto__: { polluted: true } }],
    [JSON.parse('{"connect":{"__proto__":{"polluted":true},"clientId":123},"integrations":{"companionServerAuthTokens":"x"}}')],
    [() => undefined],
    [Symbol.iterator.description],
    ["data:image/png;base64,AAAA"],
    [null, null],
    [{}, [], null]
  ];

  // 1. Wrong sender kind: nothing happens.
  const kinds = ["main", "settings", "engine"];
  let checked = 0;
  for (const [channel] of handlers) {
    for (const kind of [...kinds, "other"]) {
      allowed = "nobody";
      for (const args of [[], ...payloads]) {
        const before = snapshot();
        const result = await run(channel, kind, ...args);
        assert.ok(isDenied(result), `${channel} from a denied ${kind} sender returned ${JSON.stringify(result)}`);
        assert.equal(snapshot(), before, `${channel} from a denied ${kind} sender had an effect`);
        checked++;
      }
    }
  }
  console.log(`PASS: ${handlers.size} channels ignore ${checked} calls from senders that fail senderIs`);

  // 2. Allowed sender with malformed payloads: no throw, no store writes, no playback, no engine events, no prototype pollution.
  const initialData = JSON.stringify(data);
  // Channels that open something for the user or start network flows when called with an allowed sender and a plausible
  // payload are exercised in 3; the malformed table skips channels whose handler takes no payload.
  checked = 0;
  for (const [channel, entry] of handlers) {
    if (entry.fn.length < 2) continue;
    for (const kind of kinds) {
      allowed = kind;
      for (const args of payloads) {
        // A non-empty string up to 512 characters is a legitimate ListenBrainz token, and null forgets it.
        if (channel === "listenBrainz:setToken" && (args[0] === null || (typeof args[0] === "string" && args[0].trim() && args[0].length <= 512))) continue;
        const before = calls.length;
        await run(channel, kind, ...args);
        // Strings are legitimate device ids and search terms elsewhere; commands and engine events are structured.
        if (channel === "playback:execute" || channel === "engine:event")
          assert.equal(calls.length, before, `${channel} accepted ${JSON.stringify(args)?.slice(0, 80)} from ${kind}`);
        checked++;
      }
    }
  }
  if (JSON.stringify(data) !== initialData) {
    const a = JSON.parse(initialData);
    const diff = [];
    const walk = (x, y, prefix) => {
      for (const key of new Set([...Object.keys(x ?? {}), ...Object.keys(y ?? {})])) {
        if (x?.[key] && typeof x[key] === "object") walk(x[key], y?.[key], prefix + key + ".");
        else if (JSON.stringify(x?.[key]) !== JSON.stringify(y?.[key])) diff.push(prefix + key);
      }
    };
    walk(a, data, "");
    assert.fail("malformed payloads changed stored settings: " + diff.join(", ") + " via " + writes.join(", "));
  }
  assert.ok(true, "malformed payloads must not change stored settings");
  assert.equal({}.polluted, undefined, "Object.prototype was polluted");
  assert.equal(Object.prototype.polluted, undefined);
  assert.ok(!effects.some(name => /^shell\.openExternal/.test(name)), "malformed payloads open no links: " + effects.join());
  console.log(`PASS: ${checked} malformed payloads from allowed senders throw nothing, write nothing and run nothing`);

  // 3. Targeted rules.
  const reset = () => ((calls.length = 0), (effects.length = 0), (writes.length = 0), (memorySets.length = 0));
  const same = (actual, expected, message) => assert.equal(JSON.stringify(actual), JSON.stringify(expected), message);

  // settings:get never resolves Object.prototype names, and only for the settings window.
  allowed = "settings";
  for (const key of ["__proto__", "toString", "constructor", "hasOwnProperty", "valueOf", "isPrototypeOf", "state", "metadata", "developer", "nope"]) {
    assert.equal(await run("settings:get", "settings", key), undefined, `settings:get ${key}`);
  }
  const connectSection = await run("settings:get", "settings", "connect");
  assert.ok(connectSection && connectSection.hasRefreshToken === true && !("refreshToken" in connectSection));
  assert.ok(!JSON.stringify(await run("settings:get", "settings", "integrations")).includes("secret-"));
  allowed = "main";
  assert.equal(await run("settings:get", "main", "connect"), undefined, "the main window cannot read settings sections");

  reset();
  // settings:set only accepts the individual settings, validated.
  allowed = "settings";
  for (const key of ["__proto__", "toString", "connect.refreshToken", "connect.clientId", "state.lastTrackUri", "integrations.listenBrainzToken"]) {
    await run("settings:set", "settings", key, "value");
  }
  await run("settings:set", "settings", "audio.outputDeviceId", { id: 1 });
  await run("settings:set", "settings", "connect.preferredDeviceId", "bad id with spaces");
  assert.equal(writes.length, 0, "settings:set rejected everything: " + writes.join());
  await run("settings:set", "settings", "connect.preferredDeviceId", "device_1");
  assert.equal(data.connect.preferredDeviceId, "device_1");
  data.connect.preferredDeviceId = null;
  reset();

  // settings:setMany never writes secrets, state or unknown sections.
  const secretsBefore = JSON.stringify([
    data.connect.refreshToken,
    data.integrations.companionServerAuthTokens,
    data.integrations.listenBrainzToken,
    data.state
  ]);
  await run("settings:setMany", "settings", {
    connect: { refreshToken: "stale", clientId: "ABCdef0123" },
    integrations: { companionServerAuthTokens: "stale", listenBrainzToken: "stale", lastFmApiSecret: "stale" },
    state: { lastTrackUri: "stale" },
    developer: { enableDevTools: true },
    __proto__: { polluted: true }
  });
  assert.equal(
    JSON.stringify([data.connect.refreshToken, data.integrations.companionServerAuthTokens, data.integrations.listenBrainzToken, data.state]),
    secretsBefore
  );
  assert.equal(data.developer.enableDevTools, false, "developer settings are not writable from the settings window");
  assert.equal(data.connect.clientId, "ABCdef0123", "plain settings still save");
  data.connect.clientId = "0123456789abcdef0123456789abcdef";
  await run("settings:setMany", "main", { general: { startOnBoot: true } });
  assert.equal(data.general.startOnBoot, false, "the main window cannot write settings");
  reset();

  // memoryStore:set accepts only the pairing flag, a real boolean, from the settings window.
  allowed = "settings";
  for (const value of ["true", 1, 0, null, undefined, {}, [], "false", Symbol.iterator.description])
    await run("memoryStore:set", "settings", "companionServerAuthWindowEnabled", value);
  for (const key of ["safeStorageAvailable", "connectStatus", "engineStatus", "__proto__", "toString", "updateState", 5, null])
    await run("memoryStore:set", "settings", key, true);
  assert.equal(memorySets.length, 0, "non-boolean values and other keys are ignored: " + JSON.stringify(memorySets));
  await run("memoryStore:set", "settings", "companionServerAuthWindowEnabled", true); // companion server is off: still ignored
  assert.equal(memorySets.length, 0, "pairing needs the companion server enabled");
  data.integrations.companionServerEnabled = true;
  await run("memoryStore:set", "settings", "companionServerAuthWindowEnabled", true);
  same(memorySets, [["companionServerAuthWindowEnabled", true]]);
  data.integrations.companionServerEnabled = false;
  allowed = "main";
  await run("memoryStore:set", "main", "companionServerAuthWindowEnabled", false);
  assert.equal(memorySets.length, 1, "the main window cannot change the pairing flag");
  allowed = "engine";
  await run("memoryStore:subscribe", "engine");
  assert.ok(!effects.includes("reply:memoryStore:stateChanged"), "the engine window cannot subscribe to the memory store");
  allowed = "main";
  await run("memoryStore:subscribe", "main");
  assert.ok(effects.includes("reply:memoryStore:stateChanged"));
  reset();

  // Help links: allow-list only.
  allowed = "settings";
  for (const id of ["__proto__", "toString", "constructor", "https://example.com", "spotifyDeveloperDashboard "])
    await run("settings:openHelpLink", "settings", id);
  assert.equal(effects.length, 0, "unknown help ids open nothing: " + effects.join());
  await run("settings:openHelpLink", "settings", "equalizerApo");
  assert.deepEqual([...effects], ["shell.openExternal:https://sourceforge.net/projects/equalizerapo/"]);
  reset();
  allowed = "main";
  await run("settings:openHelpLink", "main", "equalizerApo");
  assert.equal(effects.length, 0, "the main window may open the developer dashboard only");
  await run("settings:openHelpLink", "main", "spotifyDeveloperDashboard");
  assert.equal(effects.length, 1);
  reset();

  // Playback commands are parsed; only the main window runs them.
  allowed = "main";
  for (const bad of [
    null,
    "play",
    { type: "seekTo", positionMs: -1 },
    { type: "setVolume", volume: "loud" },
    { type: "playUri", uri: "https://example.com" },
    { type: "__proto__" },
    hostile,
    [],
    7
  ]) {
    await run("playback:execute", "main", bad);
  }
  assert.equal(calls.length, 0, "malformed commands never reach the provider: " + calls.join());
  await run("playback:execute", "main", { type: "playPause" });
  same(calls, ["playback.execute"]);
  reset();
  for (const kind of ["settings", "engine"]) {
    allowed = kind;
    await run("playback:execute", kind, { type: "playPause" });
  }
  assert.equal(calls.length, 0, "only the main window may run playback commands");
  allowed = "main";
  for (const query of [undefined, null, 5, {}, "", "   ", "x".repeat(201)]) assert.equal(await run("playback:search", "main", query), null);
  for (const page of ["__proto__", "toString", "settings", 1, null, {}]) assert.equal(await run("playback:browse", "main", page), null);
  assert.equal(calls.length, 0, "bad searches and browse pages never reach the provider");
  await run("playback:search", "main", " hello ");
  await run("playback:browse", "main", "home");
  same(calls, ["playback.search", "playback.browse"]);
  reset();

  // Engine channels: only the engine window, validated events.
  allowed = "engine";
  for (const bad of [null, "ready", { type: "__proto__" }, { type: "state" }, hostile, 7, []]) await run("engine:event", "engine", bad);
  assert.equal(calls.length, 0, "invalid engine events are dropped: " + calls.join());
  await run("engine:getToken", "engine");
  await run("engine:getConfig", "engine");
  same(calls, ["engine.getToken", "engine.getConfig"]);
  reset();
  allowed = "main";
  assert.equal(await run("engine:getToken", "main"), null, "the main window never receives the engine token");

  // Connect: only the main window sets the Client ID, and only a valid one.
  allowed = "main";
  for (const id of [undefined, null, 5, {}, "not valid!", "a".repeat(200), "short", ""]) assert.equal(await run("connect:setClientId", "main", id), false);
  assert.equal(data.connect.clientId, "0123456789abcdef0123456789abcdef");
  allowed = "settings";
  assert.equal(await run("connect:setClientId", "settings", "fedcba9876543210fedcba9876543210"), false);
  assert.equal(data.connect.clientId, "0123456789abcdef0123456789abcdef");
  assert.equal(await run("connect:signOut", "main"), false, "only the settings window signs out");
  const setup = await run("connect:getSetup", "settings");
  assert.ok(setup && !JSON.stringify(setup).includes("secret-"), "connect:getSetup never includes tokens");
  reset();

  // Credentials: settings window only, strict value types.
  allowed = "settings";
  for (const token of [undefined, 5, {}, "", "   ", "x".repeat(600)]) assert.equal(await run("listenBrainz:setToken", "settings", token), false);
  for (const [key, secret] of [
    [{}, "a"],
    ["a", 5],
    ["bad key", "bad secret"],
    [undefined, undefined]
  ])
    assert.equal(await run("lastFm:setCredentials", "settings", key, secret), false);
  assert.equal(data.integrations.listenBrainzToken, "secret-lb");
  reset();

  // History / lyrics / playlists.
  allowed = "main";
  for (const range of ["__proto__", "toString", "year", 5, null, {}]) {
    assert.equal(await run("history:getStats", "main", range), null);
    assert.equal(await run("history:fromSpotify", "main", range), null);
  }
  for (const format of ["__proto__", "xml", "csv ", 5, null]) assert.equal(await run("history:export", "main", format), false);
  for (const url of [null, 5, "data:text/html;base64,AAAA", "data:image/png;base64,", "data:image/png;base64,AAAA", "https://example.com/x.png"])
    assert.equal(await run("history:saveRecap", "main", url), false);
  assert.ok(!effects.some(name => name.startsWith("dialog.")), "invalid history requests open no dialogs: " + effects.join());
  allowed = "settings";
  assert.equal(await run("history:saveRecap", "settings", "data:image/png;base64,AAAA"), false, "recap cards are saved from the main window only");
  allowed = "main";
  const before = data.lyrics.enabled;
  allowed = "settings";
  await run("lyrics:enable", "settings");
  assert.equal(data.lyrics.enabled, before, "lyrics stay opt-in: only the main window's explicit action enables them");
  allowed = "main";
  for (const uri of [undefined, null, 5, {}, ""]) {
    const result = await run("playlists:addCurrent", "main", uri);
    assert.equal(result.ok, false);
  }
  reset();

  // Diagnostics reset needs the settings window and asks first (the confirmation mock answers "Cancel").
  allowed = "settings";
  assert.equal(await run("diagnostics:reset", "settings"), false);
  assert.ok(effects.includes("dialog.showMessageBox") && !effects.includes("app.relaunch") && !writes.includes("clear"));
  reset();

  assert.equal({}.polluted, undefined);
  console.log("PASS: targeted sender, payload, prototype-name and non-boolean guards");
}

main()
  .then(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
    process.exit(0);
  })
  .catch(error => {
    console.error(error);
    fs.rmSync(tmp, { recursive: true, force: true });
    process.exit(1);
  });
