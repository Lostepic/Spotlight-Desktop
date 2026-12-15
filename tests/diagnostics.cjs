// Diagnostics: redaction, log tail, report content and the sender-checked IPC handlers. Node only, no Electron.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");

const same = (actual, expected) => assert.equal(JSON.stringify(actual), JSON.stringify(expected));

async function load(electron) {
  const { outputFiles } = await require("esbuild").build({
    entryPoints: [path.join(__dirname, "../src/main/diagnostics.ts")],
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false,
    logLevel: "silent",
    external: ["electron", "electron-log"]
  });
  const module = { exports: {} };
  const logFile = electron.logFile;
  vm.runInNewContext(outputFiles[0].text, {
    module,
    exports: module.exports,
    Buffer,
    process,
    console,
    URL,
    require: name => {
      if (name === "electron") return electron;
      if (name === "electron-log") return { default: log(logFile), ...log(logFile) };
      return require(name);
    }
  });
  return module.exports;
}
function log(file) {
  const lines = [];
  return { __esModule: true, warn: text => lines.push(text), info() {}, transports: { file: { getFile: () => ({ path: file }) } } };
}

(async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "spotlight-diag-"));
  const logFile = path.join(dir, "main.log");
  const clientId = "0123456789abcdef0123456789abcdef";
  const accessToken = "BQD" + "x".repeat(60);
  await fs.writeFile(
    logFile,
    [
      "[2026-01-01 10:00:00][main][info]Application launched",
      `[2026-01-01 10:00:01][main][error]Request failed Authorization: Bearer ${accessToken}`,
      `[2026-01-01 10:00:02][main][warn]refresh_token=AQAAAA1111 sent to https://accounts.spotify.com/api/token?code=private for alex@example.com`,
      `[2026-01-01 10:00:03][main][info]Reading C:\\Users\\Alex\\AppData\\Roaming\\spotlight-desktop\\config.json`,
      `[2026-01-01 10:00:04][main][info]Client ${clientId} and key MyLastFmKey1234`
    ].join("\n") + "\n"
  );

  const handlers = new Map();
  const dialogs = { save: [], box: [] };
  let saveResult = { canceled: false, filePath: path.join(dir, "report.txt") };
  let boxResult = { response: 0 };
  const calls = { opened: [], relaunch: 0, exit: 0, cleared: 0 };
  await fs.mkdir(path.join(dir, "history"));
  await fs.writeFile(path.join(dir, "history", "plays-2026-01.jsonl"), "{}\n");
  const electron = {
    logFile,
    app: {
      getVersion: () => "9.9.9",
      isPackaged: true,
      getPath: name => (name === "documents" ? dir : dir),
      relaunch: () => calls.relaunch++,
      exit: () => calls.exit++
    },
    ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
    shell: { openPath: async folder => (calls.opened.push(folder), "") },
    dialog: {
      showSaveDialog: async (...args) => (dialogs.save.push(args), saveResult),
      showMessageBox: async (...args) => (dialogs.box.push(args), boxResult)
    }
  };
  const { redactText, readLogTail, buildReport, registerDiagnostics, sensitiveSettings } = await load(electron);

  // Redaction.
  const secrets = [clientId, "MyLastFmKey1234", "Alex"];
  const redacted = redactText(
    [
      `Authorization: Bearer ${accessToken}`,
      "access_token=abc123456 refresh_token: AQAAAA1111",
      "mail me at alex@example.com",
      "https://accounts.spotify.com/authorize?code_challenge=private&state=private",
      "C:\\Users\\Alex\\AppData\\Local\\x and /home/alex/.config",
      `${clientId} MyLastFmKey1234`,
      "Request failed with status 429"
    ].join("\n"),
    secrets
  );
  for (const leaked of [accessToken, "abc123456", "AQAAAA1111", "alex@example.com", "private", clientId, "MyLastFmKey1234", "Alex", "/home/alex"]) {
    assert.ok(!redacted.includes(leaked), `redaction left ${leaked}`);
  }
  assert.ok(redacted.includes("Request failed with status 429"), "ordinary diagnostics survive");
  assert.ok(redacted.includes("[email]"));
  assert.equal(redactText("plain line"), "plain line");
  same(sensitiveSettings({ get: key => ({ "connect.clientId": clientId, "integrations.lastFmApiKey": "", "integrations.lastFmUsername": null })[key] }), [
    clientId
  ]);

  // Log tail: bounded, newest last, drops a cut-off first line.
  const all = await readLogTail(logFile);
  assert.equal(all.length, 5);
  assert.equal((await readLogTail(logFile, 2)).length, 2);
  assert.ok((await readLogTail(logFile, 2))[1].includes(clientId), "newest line last");
  const bounded = await readLogTail(logFile, 100, 120);
  assert.ok(bounded.every(line => line.length <= 120) && bounded.length < 5);
  assert.equal((await readLogTail(path.join(dir, "missing.log"))).length, 0);
  console.log("PASS: diagnostic redaction and bounded log tail");

  // Report.
  const input = {
    appVersion: "9.9.9",
    electron: "45.0.0",
    chrome: "140",
    node: "24",
    platform: "win32",
    osRelease: "10.0.26300",
    arch: "x64",
    packaged: true,
    memory: {
      engineStatus: { state: "error", error: "account", message: `failed for ${clientId}`, deviceId: "d".repeat(40) },
      widevineStatus: { state: "ready", version: "4.10.2" },
      connectStatus: { state: "signedIn", displayName: "Alex Private", product: "premium" },
      updateState: "idle",
      safeStorageAvailable: true
    },
    settings: { "engine.enabled": true },
    logLines: all,
    secrets
  };
  const report = buildReport(input);
  for (const needed of [
    "9.9.9",
    "45.0.0",
    "win32",
    "Widevine state: ready",
    "4.10.2",
    "Built-in player state: error",
    "Connect state: signedIn",
    "Application launched"
  ]) {
    assert.ok(report.includes(needed), `report has ${needed}`);
  }
  for (const leaked of [accessToken, clientId, "MyLastFmKey1234", "alex@example.com", "Alex Private", "Users\\Alex", "d".repeat(40)]) {
    assert.ok(!report.includes(leaked), `report leaked ${leaked}`);
  }
  console.log("PASS: the diagnostic report carries versions and status but no secrets or names");

  // IPC.
  const store = {
    values: { "connect.clientId": clientId, "engine.enabled": true },
    get(key) {
      return this.values[key];
    },
    clear() {
      calls.cleared++;
    }
  };
  const settingsWindow = { isDestroyed: () => false };
  registerDiagnostics({
    store,
    memoryStore: { snapshot: () => input.memory },
    getSettingsWindow: () => settingsWindow,
    senderIs: (event, kind) => event.kind === kind
  });
  same([...handlers.keys()].sort(), ["diagnostics:export", "diagnostics:openLogs", "diagnostics:reset"]);
  for (const kind of ["main", "engine", "other"]) {
    for (const channel of handlers.keys()) {
      const result = await handlers.get(channel)({ kind });
      assert.ok(result === false || result?.ok === false, `${channel} refuses ${kind}`);
    }
  }
  same(calls.opened, []);
  assert.equal(calls.cleared + calls.relaunch + calls.exit, 0);
  assert.equal(dialogs.save.length + dialogs.box.length, 0, "no dialog for a wrong sender");

  assert.equal(await handlers.get("diagnostics:openLogs")({ kind: "settings" }), true);
  same(calls.opened, [dir]);

  const exported = await handlers.get("diagnostics:export")({ kind: "settings" });
  same(exported, { ok: true, path: path.join(dir, "report.txt") });
  const written = await fs.readFile(exported.path, "utf8");
  assert.ok(!written.includes(clientId) && !written.includes(accessToken) && written.includes("Application launched"));
  assert.equal(dialogs.save[0][0], settingsWindow, "the save dialog is modal to the settings window");
  saveResult = { canceled: true };
  same(await handlers.get("diagnostics:export")({ kind: "settings" }), { ok: false, reason: "cancelled" });

  assert.equal(await handlers.get("diagnostics:reset")({ kind: "settings" }), false, "cancel keeps everything");
  assert.equal(calls.cleared, 0);
  assert.ok(await fs.stat(path.join(dir, "history")));
  boxResult = { response: 1 };
  assert.equal(await handlers.get("diagnostics:reset")({ kind: "settings" }), true);
  assert.equal(calls.cleared, 1);
  assert.equal(calls.relaunch, 1);
  assert.equal(calls.exit, 1);
  await assert.rejects(fs.stat(path.join(dir, "history")), "history is deleted");
  console.log("PASS: diagnostics IPC is settings-only; export saves a redacted file; reset needs confirmation");

  await fs.rm(dir, { recursive: true, force: true });
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
