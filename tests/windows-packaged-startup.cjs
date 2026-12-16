const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// Validate the actual Forge binary (including its fuses), not the development
// Electron executable. Never allow this probe to use the installed profile.
const executable = path.resolve(process.argv[2] ?? "out/Spotlight Desktop-win32-x64/spotlight-desktop.exe");
assert.equal(process.platform, "win32", "This probe is for Windows packages");
assert.ok(fs.statSync(executable).isFile(), "Build the packaged Windows app first");
assert.ok(fs.existsSync(path.join(path.dirname(executable), "resources", "app.asar")), "Point the probe at a packaged app");
assert.ok(!fs.existsSync(path.resolve(path.dirname(executable), "../Update.exe")), "Use a portable build so the probe cannot trigger the installed updater");

const profile = fs.mkdtempSync(path.join(os.tmpdir(), "spotlight-packaged-startup-"));
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.NODE_ENV;
const child = spawn(executable, [`--user-data-dir=${profile}`, "--enable-logging=stderr"], { cwd: path.dirname(executable), env, windowsHide: true });
let desktopReady = false;
let widevineReady = false;
let settleTimer;
let finished = false;
const diagnostic = [];
const deadline = setTimeout(() => finish(false, "Timed out waiting for the desktop interface and Widevine to be ready"), 60_000);

function finish(ok, message) {
  if (finished) return;
  finished = true;
  clearTimeout(deadline);
  clearTimeout(settleTimer);
  if (child.exitCode === null) child.kill();
  if (ok) {
    console.log(`PASS: ${message}`);
    child.once("close", () => {
      // Only this probe's own new profile. Windows may hold locks until child renderers exit.
      fs.rm(profile, { recursive: true, maxRetries: 5, retryDelay: 200 }, error => {
        if (error) console.warn("Could not clean up test profile:", error.message);
      });
    });
  } else {
    console.error(`FAIL: ${message}`);
    if (diagnostic.length) console.error(diagnostic.join("\n"));
    console.error(`Diagnostic profile: ${profile}`);
    process.exitCode = 1;
  }
}

function observe(stream) {
  let pending = "";
  stream.setEncoding("utf8");
  stream.on("data", chunk => {
    const lines = (pending + chunk).split(/\r?\n/);
    pending = lines.pop();
    for (const line of lines) {
      if (line.trim()) {
        if (diagnostic.length === 30) diagnostic.shift();
        diagnostic.push(line);
      }
      if (/Desktop interface failed|Engine renderer (crashed|gone|stopped)|Render frame was disposed/.test(line)) {
        finish(false, "The packaged app lost a renderer before startup completed");
      }
      if (line.includes("Desktop interface ready")) desktopReady = true;
      // A clean profile is signed out, so the built-in player (engine) stays off; Widevine readiness is what it needs.
      if (line.includes("Widevine: ready")) widevineReady = true;
    }
    if (!finished && desktopReady && widevineReady && !settleTimer) {
      settleTimer = setTimeout(() => finish(true, "Packaged desktop interface started and Widevine was ready with a clean test profile"), 2000);
    }
  });
}
observe(child.stdout);
observe(child.stderr);
child.once("error", error => finish(false, error.message));
child.once("exit", code => finish(false, `App exited before startup was verified (${code})`));
