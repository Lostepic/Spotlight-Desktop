const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.join(__dirname, "..");
const manifest = require("../package.json");
assert.equal(path.extname(manifest.main), ".cjs");
const main = fs.readFileSync(path.join(root, manifest.main), "utf8");
new vm.Script(main);
for (const name of ["windows/main", "windows/settings", "windows/authorize-companion", "engine"]) {
  const preload = `../renderer/${name}/preload.cjs`;
  assert.ok(main.includes(preload), `Missing runtime reference to ${preload}`);
  new vm.Script(fs.readFileSync(path.resolve(root, path.dirname(manifest.main), preload), "utf8"));
  assert.ok(fs.existsSync(path.join(root, `.vite/renderer/${name}/index.html`)));
}
// The packaged engine page keeps the strict CSP: Vite's dev-only HMR WebSocket sources must not ship.
const engineHtml = fs.readFileSync(path.join(root, ".vite/renderer/engine/index.html"), "utf8");
assert.ok(engineHtml.includes("Content-Security-Policy"), "the built engine page has its CSP");
assert.ok(!/ws:\/\/(localhost|127\.0\.0\.1)/.test(engineHtml), "the built engine page allows no local WebSockets");
console.log("PASS: Forge main entry, renderer pages and every sandbox preload are emitted as expected");

// Exercise maintenance callbacks in the built bundle, with no real child
// processes, protocol registration or desktop initialization.
const local = "C:\\Local";
const installDir = path.win32.join(local, "spotlight_desktop");
const exe = path.win32.join(installDir, "app-" + manifest.version, manifest.name + ".exe");
const updater = path.win32.join(installDir, "Update.exe");
function maintenance(flag, execPath, { hasUpdater = true, isFile = true, failed = false, ownsProtocol = true } = {}) {
  let quits = 0;
  const calls = [];
  const app = {
    isPackaged: true,
    getVersion: () => manifest.version,
    quit: () => quits++,
    exit: code => { assert.equal(code, 1); calls.push("failed"); quits++; },
    isDefaultProtocolClient: () => ownsProtocol,
    removeAsDefaultProtocolClient: protocol => calls.push(protocol)
  };
  vm.runInNewContext(
    main,
    {
      process: { platform: "win32", argv: [execPath, flag, "--unrelated"], execPath, env: { LOCALAPPDATA: local } },
      require(name) {
        if (name === "electron") return { app };
        if (name === "node:fs") return { lstatSync(file) {
          if (file !== updater || !hasUpdater) throw new Error("Missing updater");
          return { isFile: () => isFile };
        } };
        if (name === "node:child_process")
          return {
            execFile(file, args, options, callback) {
              assert.equal(file, updater);
              assert.ok(!options.shell && options.timeout > 0 && options.timeout < 10000);
              calls.push(...args);
              if (failed === "spawn") throw new Error("Could not start Update.exe");
              callback(failed ? new Error("Update.exe failed") : null);
            }
          };
        if (require("node:module").isBuiltin(name)) return require(name);
        throw new Error("Unexpected application module during installer callback: " + name);
      }
    },
    { filename: "launcher.cjs" }
  );
  assert.equal(quits, 1);
  return calls;
}
for (const flag of ["--squirrel-install", "--squirrel-updated", "--squirrel-uninstall", "--squirrel-obsolete"]) {
  assert.deepEqual(maintenance(flag, "C:\\Preview\\preview.exe"), []);
  assert.deepEqual(maintenance(flag, exe, { hasUpdater: false }), []);
  assert.deepEqual(maintenance(flag, exe, { isFile: false }), []);
}
assert.deepEqual(maintenance("--squirrel-obsolete", exe), []);
assert.deepEqual(maintenance("--squirrel-install", exe), ["--createShortcut=" + manifest.name + ".exe"]);
assert.deepEqual(maintenance("--squirrel-updated", exe), ["--createShortcut=" + manifest.name + ".exe"]);
assert.deepEqual(maintenance("--squirrel-updated", exe, { failed: true }), ["--createShortcut=" + manifest.name + ".exe", "failed"]);
assert.deepEqual(maintenance("--squirrel-updated", exe, { failed: "spawn" }), ["--createShortcut=" + manifest.name + ".exe", "failed"]);
assert.deepEqual(maintenance("--squirrel-uninstall", exe), ["spotlight", "--removeShortcut=" + manifest.name + ".exe"]);
assert.deepEqual(maintenance("--squirrel-uninstall", exe, { ownsProtocol: false }), ["--removeShortcut=" + manifest.name + ".exe"]);
console.log("PASS: only installed builds handle shortcuts; maintenance never starts the desktop");
