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
  const redirectUri = "http://127.0.0.1:4381/callback";
  const devices = [{ id: "record-1", appName: "Test Deck", appId: "deck", appVersion: "1.0" }];
  const saved = [];
  const savedMany = [];
  ipcMain.on("settings:set", (_event, key, value) => {
    saved.push([key, value]);
  });
  ipcMain.on("settings:setMany", (_event, value) => {
    savedMany.push(value);
  });
  ipcMain.handle("settings:get", (_event, key) => values[key] ?? {});
  ipcMain.handle("history:getSummary", () => ({ enabled: true, plays: 42, firstPlayedAt: Date.now() - 86_400_000, lastPlayedAt: Date.now(), bytes: 4096 }));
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
      if (channel === "settings:getRedirectUri") return redirectUri;
      if (channel === "diagnostics:openLogs" || channel === "diagnostics:export" || channel === "diagnostics:reset") {
        saved.push([channel]);
        return true;
      }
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
      }, 60000);
      try {
        const window = new BrowserWindow({
          show: false,
          webPreferences: {
            sandbox: true,
            contextIsolation: true,
            // The window stays hidden; keep animation frames running so page transitions complete.
            backgroundThrottling: false,
            preload: process.env.SETTINGS_PRELOAD || path.join(__dirname, "../.vite/renderer/windows/settings/preload.cjs")
          }
        });
        let preloadError = null;
        window.webContents.on("preload-error", (_event, _file, error) => {
          preloadError = error;
        });
        window.webContents.setZoomFactor(0.8);
        // SETTINGS_HTML / SETTINGS_PRELOAD point at another build (e.g. the UI screenshot harness's .ui-shots/_build).
        await window.loadFile(process.env.SETTINGS_HTML || path.join(__dirname, "../.vite/renderer/windows/settings/index.html"));
        const run = js => window.webContents.executeJavaScript(js);
        const text = () => run("document.body.innerText");
        const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
        const waitFor = async condition => {
          for (let n = 0; n < 400; n++) {
            if (await run(condition)) return;
            await sleep(30);
          }
          assert.fail("Settings did not reach " + condition);
        };
        for (let i = 0; i < 100 && (await text()).includes("Loading settings"); i++) await sleep(50);
        assert.equal(preloadError, null);
        assert.ok(!(await text()).includes("Settings could not be loaded"));
        const clickTab = async label => {
          await run(
            `[...document.querySelectorAll('.sidebar nav button')].find(b => b.querySelector('.nav-text').textContent.trim() === ${JSON.stringify(label)}).click()`
          );
          await waitFor(
            `document.querySelector('.page-header h1')?.textContent && document.querySelector('[aria-current=page] .nav-text')?.textContent.trim() === ${JSON.stringify(label)}`
          );
          await sleep(60);
          await waitFor("!document.querySelector('.page-enter-active, .page-leave-active')");
        };

        // Shell: Playback first, every section in the sidebar, theme applied, no generic storage bridge.
        assert.ok((await text()).includes("Where your music plays and how Spotlight picks up."));
        const sections = await run("[...document.querySelectorAll('.sidebar nav .nav-text')].map(b => b.textContent.trim())");
        assert.deepEqual(sections, [
          "Playback",
          "Appearance",
          "Audio",
          "Shortcuts",
          "Small Display",
          "Discord & scrobbling",
          "Stream Deck & OBS",
          "Lyrics & stats",
          "Spotify account",
          "General",
          "About"
        ]);
        assert.equal(await run("document.documentElement.dataset.theme"), "0");
        assert.equal(await run("typeof window.spotlight.safeStorage"), "undefined");
        assert.equal(await run("typeof window.spotlight.listAudioOutputs"), "undefined", "no in-app output device selection");
        console.log("PASS: Settings opens on Playback with every section in the sidebar and the theme applied");

        // Appearance: theme tiles save through setMany.
        await clickTab("Appearance");
        assert.ok((await text()).includes("Interface scale"));
        await run("[...document.querySelectorAll('.theme-tile')].find(b => b.textContent.includes('Daylight')).click()");
        await waitFor("document.documentElement.dataset.theme === '3'");
        await sleep(50);
        assert.ok(
          savedMany.some(values => values.appearance?.themePreset === 3),
          "the theme is saved"
        );
        console.log("PASS: Appearance switches the theme from the preview tiles");

        // Audio: honest quality note, Volume mixer note instead of an output picker, no in-app EQ.
        await clickTab("Audio");
        const audioText = await text();
        assert.ok(audioText.includes("256 kbps AAC") && audioText.includes("Lossless"));
        assert.ok(audioText.includes("no built-in equalizer") && audioText.includes("Equalizer APO") === (process.platform === "win32"));
        if (process.platform === "win32") assert.ok(audioText.includes("System → Sound → Volume mixer"));
        assert.equal(await run("document.querySelectorAll('select, input[type=range]').length"), 0);
        console.log("PASS: Audio explains quality and the Volume mixer, with no output picker and no in-app EQ");

        // Spotify account: setup steps with the exact redirect URI and sign-in.
        await clickTab("Spotify account");
        await waitFor(`document.body.innerText.includes(${JSON.stringify(redirectUri)})`);
        assert.ok((await text()).includes("Web Playback SDK"), "the setup asks for the Web Playback SDK as well");
        assert.ok(await run("document.querySelector('.sign-in').disabled"), "sign-in needs a Client ID");
        await run(`(() => {
          const input = document.querySelector('input[aria-label="Spotify Client ID"]');
          input.value = 'not valid!';
          input.dispatchEvent(new Event('input', {bubbles: true}));
        })()`);
        await waitFor("document.body.innerText.includes('A Client ID contains only letters and numbers.')");
        await run(`(() => {
          const input = document.querySelector('input[aria-label="Spotify Client ID"]');
          input.value = '0123456789abcdef0123456789abcdef';
          input.dispatchEvent(new Event('input', {bubbles: true}));
        })()`);
        await waitFor("!document.querySelector('.sign-in').disabled");
        await run("document.querySelector('.sign-in').click()");
        await sleep(150);
        assert.ok(saved.some(([key]) => key === "connect:signIn"));
        const connected = { ...values, connect: { ...values.connect, clientId: "0123456789abcdef0123456789abcdef", hasRefreshToken: true } };
        memory.connectStatus = { state: "signedIn", displayName: "Tester", product: "premium", needsConsent: true };
        window.webContents.send("memoryStore:stateChanged", memory);
        window.webContents.send("settings:stateChanged", connected, values);
        await waitFor(
          "document.body.innerText.includes('Signed in as Tester') && document.body.innerText.includes('Sign in again to enable the built-in player')"
        );
        assert.ok((await run("document.querySelector('.sidebar .account').textContent")).includes("Tester"), "the account card shows the signed-in user");
        const signIns = saved.filter(([key]) => key === "connect:signIn").length;
        await run("[...document.querySelectorAll('.connect-tab button')].find(b => b.textContent.includes('Sign in again')).click()");
        await sleep(100);
        assert.equal(saved.filter(([key]) => key === "connect:signIn").length, signIns + 1, "re-consent signs in again");
        memory.connectStatus = { state: "signedIn", displayName: "Tester", product: "premium" };
        window.webContents.send("memoryStore:stateChanged", memory);

        // Playback: the built-in player first, then other devices; play on one and make it the default.
        await clickTab("Playback");
        await waitFor("document.body.innerText.includes('Living room') && document.body.innerText.includes('Spotlight Desktop (this app)')");
        assert.ok((await text()).includes("Built-in player is ready"));
        assert.ok(
          await run("document.querySelector('.device-list li').textContent.includes('Spotlight Desktop (this app)')"),
          "the built-in player is listed first"
        );
        await run("[...document.querySelectorAll('.device-list li')].find(li => li.textContent.includes('Living room')).querySelector('.play-here').click()");
        await sleep(100);
        assert.ok(saved.some(([key, value]) => key === "settings:transferPlayback" && value === "device1"));
        await run(
          "[...document.querySelectorAll('.device-list li')].find(li => li.textContent.includes('Living room')).querySelector('button[title=\"Make default\"]').click()"
        );
        await sleep(100);
        assert.ok(saved.some(([key, value]) => key === "connect.preferredDeviceId" && value === "device1"));
        // The Play on menu lists the same devices, on top of the page and inside the window.
        await run("[...document.querySelectorAll('.status-banner button')].find(b => b.textContent.includes('Play on')).click()");
        await waitFor("!!document.querySelector('[role=menu]')");
        const menu = await run(`(() => {
          const rect = document.querySelector('[role=menu]').getBoundingClientRect();
          return { text: document.querySelector('[role=menu]').textContent, inside: rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight };
        })()`);
        assert.ok(menu.text.includes("Living room") && menu.inside, JSON.stringify(menu));
        await run(
          "document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))"
        );
        await waitFor("!document.querySelector('[role=menu]')");
        window.webContents.send("settings:stateChanged", values, connected);
        console.log(
          "PASS: Spotify account shows the redirect URI, validates the Client ID, signs in and re-consents; Playback lists the built-in player first, transfers and saves a default device"
        );

        // Stream Deck & OBS: revoke a pairing by its ID.
        await clickTab("Stream Deck & OBS");
        await waitFor("document.body.innerText.includes('Test Deck')");
        await run("document.querySelector('[aria-label=\"Remove Test Deck\"]').click()");
        await waitFor("document.body.innerText.includes('No paired companions')");
        assert.ok(saved.some(([key, value]) => key === "companions:revoke" && value === "record-1"));

        // Discord & scrobbling: replace or clear the write-only ListenBrainz token.
        await clickTab("Discord & scrobbling");
        await waitFor("!!document.querySelector('.token-controls input')");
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
        console.log("PASS: revoke by pairing ID and replace or clear a write-only token");

        // Search: grouped results, Enter opens the page and highlights the row.
        await run(`(() => {
          const input = document.querySelector('[aria-label="Search settings"]');
          input.focus();
          input.value = 'lyrics';
          input.dispatchEvent(new Event('input', {bubbles: true}));
        })()`);
        await waitFor("document.querySelectorAll('[role=option]').length > 0");
        assert.ok((await text()).includes("Synced lyrics"));
        await run("document.querySelector('[aria-label=\"Search settings\"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))");
        await waitFor(
          "document.querySelector('[aria-current=page] .nav-text')?.textContent.trim() === 'Lyrics & stats' && !!document.querySelector('[data-setting=lyricsEnabled].is-highlighted')"
        );
        console.log("PASS: search finds settings by keyword and jumps to the highlighted row");

        // About: version and update states.
        await clickTab("About");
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
        assert.ok((await text()).includes("Updates are managed manually"));
        await run("[...document.querySelectorAll('.repository-button')].find(b => b.textContent.includes('View latest release')).click()");
        await waitFor("!document.querySelector('.update-check-button')");
        assert.deepEqual(actions, ["app:checkForUpdates", "app:restartApplicationForUpdate", "app:openReleases"]);
        console.log("PASS: Settings restores update progress, retries, restarts and links to manual releases");

        // About > Support: logs folder, redacted diagnostics and reset (confirmation happens in the main process).
        await run("document.querySelector('.logs-button').click()");
        await run("document.querySelector('.diagnostics-button').click()");
        await waitFor("document.body.innerText.includes('Diagnostics saved')");
        await run("document.querySelector('.reset-button').click()");
        for (let n = 0; n < 100 && !saved.some(entry => entry[0] === "diagnostics:reset"); n++) await sleep(30);
        for (const channel of ["diagnostics:openLogs", "diagnostics:export", "diagnostics:reset"]) {
          assert.ok(saved.some(entry => entry[0] === channel && entry.length === 1), channel + " was invoked without arguments");
        }
        console.log("PASS: Settings About opens the logs folder, exports diagnostics and requests a reset");

        // Layout: the title bar, search and content fit at the minimum size and larger; nothing scrolls sideways.
        window.webContents.setZoomFactor(1);
        for (const [width, height] of [
          [640, 480],
          [800, 600],
          [1280, 800]
        ]) {
          window.setContentSize(width, height);
          await sleep(200);
          const result = await run(`(() => {
            const title = document.querySelector('.titlebar').getBoundingClientRect();
            const search = document.querySelector('[aria-label="Search settings"]').getBoundingClientRect();
            const content = document.querySelector('.content');
            const viewport = content.getBoundingClientRect();
            const nav = [...document.querySelectorAll('.sidebar nav button')].map(b => b.getBoundingClientRect());
            return {
              title: title.top,
              below: search.top >= title.bottom,
              inside: search.right <= innerWidth && search.bottom <= viewport.bottom && viewport.bottom <= innerHeight + 1,
              noSideways: content.scrollWidth <= content.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth,
              navVisible: nav.every(r => r.bottom <= innerHeight + 1 && r.right <= innerWidth)
            };
          })()`);
          assert.ok(
            result.title >= 0 && result.below && result.inside && result.noSideways && result.navVisible,
            `Settings fit at ${width} × ${height}: ${JSON.stringify(result)}`
          );
        }
        console.log("PASS: Vite-built Settings navigation and layout from 640 × 480 up, with the sandbox preload");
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
