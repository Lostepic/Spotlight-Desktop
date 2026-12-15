const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

if (!process.versions.electron) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "app-settings-test-"));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const result = require("node:child_process").spawnSync(require("electron"), [__filename, profile], { env, stdio: "inherit" });
  if (result.error) console.error(result.error);
  process.exit(result.status ?? 1);
} else {
  const { app, BrowserWindow, ipcMain } = require("electron");
  app.setPath("userData", process.argv[2]);
  const values = {
    general: {},
    appearance: { zoom: 80 },
    playback: {},
    engine: { enabled: true, deviceName: "Spotlight Desktop", autoActivate: true, volume: 100 },
    audio: { outputDeviceId: null },
    integrations: {
      companionServerEnabled: true,
      listenBrainzEnabled: true,
      hasListenBrainzToken: true
    },
    connect: { clientId: "", hasRefreshToken: false, preferredDeviceId: null, autoTransfer: true, launchOfficialApp: false },
    shortcuts: {}
  };
  const outputId = "a".repeat(64);
  const redirectUri = "http://127.0.0.1:4381/callback";
  const devices = [{ id: "record-1", appName: "Test Deck", appId: "deck", appVersion: "1.0" }];
  const saved = [];
  ipcMain.on("settings:set", (_event, key, value) => {
    saved.push([key, value]);
  });
  ipcMain.handle("settings:get", (_event, key) => values[key] ?? {});
  const memory = {
    safeStorageAvailable: true,
    updateState: "downloading",
    widevineStatus: { state: "ready", version: "4.10" },
    engineStatus: { state: "ready", deviceName: "Spotlight Desktop" },
    connectStatus: { state: "signedOut" }
  };
  let subscriptions = 0;
  ipcMain.on("memoryStore:subscribe", event => {
    subscriptions++;
    event.reply("memoryStore:stateChanged", memory);
  });
  const actions = [];
  for (const channel of ["app:openReleases", "app:checkForUpdates", "app:restartApplicationForUpdate"]) {
    ipcMain.on(channel, () => actions.push(channel));
  }
  const preloadSource = fs.readFileSync(path.join(__dirname, "../src/renderer/windows/settings/preload.ts"), "utf8");
  for (const [, channel] of preloadSource.matchAll(/ipcRenderer\.invoke\("([^"]+)"/g)) {
    ipcMain.handle(channel, (event, value) => {
      if (channel === "companions:list") return devices;
      if (channel === "companions:revoke") {
        saved.push([channel, value]);
        devices.length = 0;
        event.sender.send("companions:changed");
        return true;
      }
      if (channel === "audioOutput:list") return { available: true, devices: [{ deviceId: outputId, label: "Desk speakers" }] };
      if (channel === "settings:getRedirectUri") return redirectUri;
      if (channel === "playback:listDevices")
        return [
          { id: "device1", name: "Living room", type: "Speaker" },
          { id: "engine1", name: "Spotlight Desktop", type: "Computer", isEngine: true }
        ];
      if (channel === "settings:transferPlayback" || channel === "connect:signIn" || channel === "settings:copyRedirectUri") {
        saved.push([channel, value]);
        return true;
      }
      if (channel === "listenBrainz:setToken") {
        saved.push([channel, value]);
        return true;
      }
      return channel === "app:getVersion" ? require("../package.json").version : channel.includes("list") ? [] : false;
    });
  }
  app
    .whenReady()
    .then(async () => {
      const timeout = setTimeout(() => {
        console.error("Built Settings timed out");
        app.exit(1);
      }, 20000);
      try {
        const window = new BrowserWindow({
          show: false,
          webPreferences: {
            sandbox: true,
            contextIsolation: true,
            preload: path.join(__dirname, "../.vite/renderer/windows/settings/preload.cjs")
          }
        });
        let preloadError = null;
        window.webContents.on("preload-error", (_event, _file, error) => {
          preloadError = error;
        });
        window.webContents.setZoomFactor(0.8);
        await window.loadFile(path.join(__dirname, "../.vite/renderer/windows/settings/index.html"));
        const text = () => window.webContents.executeJavaScript("document.body.innerText");
        for (let i = 0; i < 100 && (await text()).includes("Loading settings"); i++) await new Promise(resolve => setTimeout(resolve, 50));
        assert.equal(preloadError, null);
        assert.ok(!(await text()).includes("Settings could not be loaded"));
        assert.ok((await text()).includes("Startup, tray, resume and desktop behaviour."));
        await window.webContents.executeJavaScript("[...document.querySelectorAll('button')].find(b => b.textContent.trim().endsWith('Appearance')).click()");
        assert.ok((await text()).includes("Interface scale"));
        await window.webContents.executeJavaScript("[...document.querySelectorAll('button')].find(b => b.textContent.trim().endsWith('Playback')).click()");
        assert.ok((await text()).includes("Built-in player"));
        const run = js => window.webContents.executeJavaScript(js);
        const waitFor = async condition => {
          for (let n = 0; n < 100; n++) {
            if (await run(condition)) return;
            await new Promise(resolve => setTimeout(resolve, 30));
          }
          assert.fail("Settings did not reach " + condition);
        };
        const playbackText = await text();
        assert.ok(playbackText.includes("Ready as") && playbackText.includes("Spotlight Desktop"));
        assert.ok(!playbackText.includes("Playback mode"), "there is no web player mode any more");
        const clickTab = label =>
          run(`[...document.querySelectorAll('.sidebar button')].find(b => b.textContent.trim().endsWith(${JSON.stringify(label)})).click()`);

        // Audio: lists the built-in engine's outputs and saves the choice; no EQ controls exist.
        await clickTab("Audio");
        await waitFor("document.body.innerText.includes('Desk speakers')");
        const audioText = await text();
        assert.ok(audioText.includes("no built-in equalizer") && audioText.includes("Equalizer APO") === (process.platform === "win32"));
        assert.equal(await run("document.querySelectorAll('input[type=range]').length"), 0);
        await run(`(() => {
          const select = document.querySelector('select[aria-label="Output device"]');
          select.value = ${JSON.stringify(outputId)};
          select.dispatchEvent(new Event('change', {bubbles: true}));
        })()`);
        await new Promise(resolve => setTimeout(resolve, 100));
        assert.ok(saved.some(([key, value]) => key === "audio.outputDeviceId" && value === outputId));
        console.log("PASS: Audio lists the built-in player's outputs, saves the device and offers no in-app EQ");

        // Audio: honest quality note (built-in player ~256 kbps AAC, lossless through the official app).
        assert.ok(audioText.includes("256 kbps AAC") && audioText.includes("Lossless"));

        // Spotify account: setup steps with the exact redirect URI and sign-in.
        await clickTab("Spotify account");
        await waitFor(`document.body.innerText.includes(${JSON.stringify(redirectUri)})`);
        assert.ok((await text()).includes("Web Playback SDK"), "the setup asks for the Web Playback SDK as well");
        assert.ok(await run("document.querySelector('.primary-button').disabled"), "sign-in needs a Client ID");
        await run(`(() => {
          const input = document.querySelector('input[aria-label="Spotify Client ID"]');
          input.value = '0123456789abcdef0123456789abcdef';
          input.dispatchEvent(new Event('input', {bubbles: true}));
        })()`);
        await waitFor("!document.querySelector('.primary-button').disabled");
        await run("document.querySelector('.primary-button').click()");
        await new Promise(resolve => setTimeout(resolve, 150));
        assert.ok(saved.some(([key]) => key === "connect:signIn"));
        const connected = { ...values, connect: { ...values.connect, clientId: "0123456789abcdef0123456789abcdef", hasRefreshToken: true } };
        memory.connectStatus = { state: "signedIn", displayName: "Tester", product: "premium", needsConsent: true };
        window.webContents.send("memoryStore:stateChanged", memory);
        window.webContents.send("settings:stateChanged", connected, values);
        await waitFor(
          "document.body.innerText.includes('Connected as Tester') && document.body.innerText.includes('Sign in again to enable the built-in player')"
        );
        const signIns = saved.filter(([key]) => key === "connect:signIn").length;
        await run("[...document.querySelectorAll('.connect-tab button')].find(b => b.textContent.includes('Sign in again')).click()");
        await new Promise(resolve => setTimeout(resolve, 100));
        assert.equal(saved.filter(([key]) => key === "connect:signIn").length, signIns + 1, "re-consent signs in again");
        memory.connectStatus = { state: "signedIn", displayName: "Tester", product: "premium" };
        window.webContents.send("memoryStore:stateChanged", memory);

        // Playback: the built-in player first, then other devices; play on one and make it the default.
        await clickTab("Playback");
        await waitFor("document.body.innerText.includes('Living room') && document.body.innerText.includes('Spotlight Desktop (this app)')");
        assert.ok((await text()).includes("Default device"));
        assert.ok(
          await run("document.querySelector('.device-list li').textContent.includes('Spotlight Desktop (this app)')"),
          "the built-in player is listed first"
        );
        await run(
          "[...document.querySelectorAll('.device-list li')].find(li => li.textContent.includes('Living room')).querySelector('button:last-child').click()"
        );
        await new Promise(resolve => setTimeout(resolve, 100));
        assert.ok(saved.some(([key, value]) => key === "settings:transferPlayback" && value === "device1"));
        await run(
          "[...document.querySelectorAll('.device-list li')].find(li => li.textContent.includes('Living room')).querySelector('button[title=\"Make default\"]').click()"
        );
        await new Promise(resolve => setTimeout(resolve, 100));
        assert.ok(saved.some(([key, value]) => key === "connect.preferredDeviceId" && value === "device1"));
        await clickTab("Audio");
        await waitFor("!!document.querySelector('select[aria-label=\"Output device\"]')");
        window.webContents.send("settings:stateChanged", values, connected);
        console.log(
          "PASS: Spotify account shows the redirect URI, signs in and re-consents; Playback lists the built-in player first, transfers and saves a default device"
        );

        await run("[...document.querySelectorAll('button')].find(b => b.textContent.trim().endsWith('General')).click()");
        assert.equal(await run("typeof window.spotlight.safeStorage"), "undefined");
        await run("[...document.querySelectorAll('.sidebar button')].find(b => b.textContent.trim().endsWith('Integrations')).click()");
        await waitFor("document.body.innerText.includes('Test Deck')");
        await run("document.querySelector('.authorized-companions-table button').click()");
        await waitFor("document.body.innerText.includes('No authorized companions')");
        assert.ok(saved.some(([key, value]) => key === "companions:revoke" && value === "record-1"));
        assert.equal(await run("document.querySelector('.token-controls input').value"), "");
        await run(`(() => {
          const input = document.querySelector('.token-controls input');
          input.value = 'test-only';
          input.dispatchEvent(new Event('input', {bubbles: true}));
        })()`);
        await run("document.querySelector('.token-controls button[type=submit]').click()");
        await waitFor("!document.querySelector('.token-controls input').value");
        assert.ok(saved.some(([key, value]) => key === "listenBrainz:setToken" && value === "test-only"));
        await run("document.querySelector('.token-controls button[type=button]').click()");
        await waitFor("!document.querySelector('.token-controls button[type=button]')");
        assert.ok(saved.some(([key, value]) => key === "listenBrainz:setToken" && value === null));
        console.log("PASS: no generic storage bridge; revoke by pairing ID and replace or clear a write-only token");
        await run("[...document.querySelectorAll('button')].find(b => b.textContent.trim().endsWith('About')).click()");
        assert.ok((await text()).includes(require("../package.json").version));
        assert.equal(subscriptions, 1);
        assert.ok((await text()).includes("Downloading update"));
        assert.ok(await run("document.querySelector('.update-check-button').disabled"));
        const showUpdate = async (state, label) => {
          memory.updateState = state;
          window.webContents.send("memoryStore:stateChanged", memory);
          await waitFor("document.body.innerText.includes(" + JSON.stringify(label) + ")");
        };
        await showUpdate("error", "Try again");
        await run("document.querySelector('.update-check-button').click()");
        await showUpdate("checking", "Checking for updates");
        await showUpdate("current", "up to date");
        assert.ok(!(await text()).includes("Update failed"));
        await showUpdate("ready", "Restart to update");
        await run("document.querySelector('.update-button').click()");
        await showUpdate("disabled", "View latest release");
        await run("[...document.querySelectorAll('.repository-button')].find(b => b.textContent.includes('View latest release')).click()");
        await waitFor("!document.querySelector('.update-check-button')");
        assert.deepEqual(actions, ["app:checkForUpdates", "app:restartApplicationForUpdate", "app:openReleases"]);
        console.log("PASS: Settings restores update progress, retries, restarts and links to manual releases");
        window.webContents.setZoomFactor(1);
        for (const [width, height] of [
          [800, 436],
          [520, 320]
        ]) {
          window.setContentSize(width, height);
          await new Promise(resolve => setTimeout(resolve, 120));
          const result = await window.webContents.executeJavaScript(`(() => {
            const title = document.querySelector('.titlebar').getBoundingClientRect();
            const search = document.querySelector('[aria-label="Search settings"]').getBoundingClientRect();
            const content = document.querySelector('.content');
            const viewport = content.getBoundingClientRect();
            return {title: title.top, below: search.top >= title.bottom, inside:search.bottom <= viewport.bottom && viewport.bottom <= innerHeight + 1};
          })()`);
          assert.ok(result.title >= 0 && result.below && result.inside, `Settings fit at ${width} × ${height}: ${JSON.stringify(result)}`);
        }
        console.log("PASS: Vite-built Settings navigation and layout at 80% scale with the sandbox preload");
        clearTimeout(timeout);
        app.exit(0);
      } catch (error) {
        console.error(error);
        clearTimeout(timeout);
        app.exit(1);
      }
    })
    .catch(error => {
      console.error(error);
      app.exit(1);
    });
}
