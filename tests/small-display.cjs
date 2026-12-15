const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

if (!process.versions.electron) {
  (async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "spotlight-small-display-"));
    const bundle = await require("esbuild").build({
      entryPoints: [path.join(__dirname, "../src/shared/small-display.ts")],
      bundle: true,
      platform: "node",
      format: "cjs",
      write: false
    });
    const module = { exports: {} };
    require("node:vm").runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports, URL });
    const valid = module.exports.validSmallDisplayCommand;
    assert.equal(module.exports.smallDisplayBrowsePage("library"), "library");
    assert.equal(module.exports.smallDisplayBrowsePage("https://example.org/"), undefined);
    const search = module.exports.smallDisplaySearchQuery;
    assert.equal(search(null), undefined);
    assert.equal(search("   "), undefined);
    assert.equal(search("a".repeat(181)), undefined);
    assert.equal(search("  drum & bass  "), "drum & bass");
    for (const command of ["playPause", "next", "previous", "toggleLike", "shuffle", "mute", "unmute"]) assert.equal(valid(command, undefined, 200), true);
    for (const [command, value] of [
      ["navigate", {}],
      ["setVolume", 101],
      ["setVolume", NaN],
      ["seekTo", 201],
      ["seekTo", -1],
      ["repeatMode", 7],
      ["repeatMode", "all"],
      ["next", "arbitrary"]
    ])
      assert.equal(valid(command, value, 200), false);
    assert.equal(valid("seekTo", 100, 200), true);
    assert.equal(valid("seekTo", 100, 0), false);
    assert.equal(valid("setVolume", 65, 0), true);
    assert.equal(valid("repeatMode", "context", 0), true);
    // Links: Spotify URIs, open.spotify.com links and spotlight:// links (command line, drops, palette).
    const id = "4uLU6hMCjMI75M1A2tKUQC";
    const link = module.exports.parseSpotifyLink;
    assert.equal(link(`spotify:track:${id}`), `spotify:track:${id}`);
    assert.equal(link(`https://open.spotify.com/track/${id}?si=abc`), `spotify:track:${id}`);
    assert.equal(link(`https://open.spotify.com/intl-de/album/${id}`), `spotify:album:${id}`);
    assert.equal(link(`spotify:user:alex:playlist:${id}`), `spotify:playlist:${id}`);
    assert.equal(link(`spotlight://play/track/${id}`), `spotify:track:${id}`);
    for (const bad of [
      `http://open.spotify.com/track/${id}`,
      `https://open.spotify.com.example.org/track/${id}`,
      `https://user@open.spotify.com/track/${id}`,
      `https://open.spotify.com:8443/track/${id}`,
      `https://example.org/track/${id}`,
      "javascript:alert(1)",
      "spotify:track:short",
      "spotify:track:" + id + " extra",
      "a".repeat(400),
      null,
      42
    ])
      assert.equal(link(bad), null, String(bad));
    const request = module.exports.parseLinkRequest;
    assert.equal(JSON.stringify(request(`spotlight://open/spotify:album:${id}`)), JSON.stringify({ type: "open", uri: `spotify:album:${id}` }));
    assert.equal(JSON.stringify(request(`spotify:track:${id}`)), JSON.stringify({ type: "play", uri: `spotify:track:${id}` }));
    assert.equal(JSON.stringify(request("spotlight://control/next")), JSON.stringify({ type: "control", command: "next" }));
    assert.equal(request("spotlight://control/quit"), null);
    assert.equal(JSON.stringify(module.exports.linkRequestsFromArgv(["app.exe", "--flag", `spotify:track:${id}`, "x"]).map(item => item.type)), '["play"]');
    assert.equal(module.exports.opensDetailPage(`spotify:album:${id}`), true);
    assert.equal(module.exports.opensDetailPage(`spotify:track:${id}`), false);

    // Offline and "starting" notices come from the connection status and the engine state.
    const notice = module.exports.playbackNotice;
    assert.equal(notice({ state: "signedIn", issue: "offline" }, { state: "ready" }).kind, "offline");
    assert.equal(notice({ state: "signedIn" }, { state: "starting" }).kind, "startingPlayer");
    assert.equal(notice({ state: "signedIn", issue: "startingPlayer" }, null).kind, "startingPlayer");
    assert.equal(notice({ state: "signedIn" }, { state: "notReady" }).kind, "reconnecting");
    assert.equal(notice({ state: "signedOut", issue: "offline" }, null), null);
    assert.equal(notice({ state: "signedIn", issue: "noActiveDevice" }, { state: "ready" }), null);

    // Window behaviour: navigation guard, permissions, what is saved while the mini-player is open, tray text.
    const bundleOf = async entry => {
      const built = await require("esbuild").build({
        entryPoints: [path.join(__dirname, entry)],
        bundle: true,
        platform: "node",
        format: "cjs",
        write: false,
        external: ["electron", "vue"]
      });
      const bundled = { exports: {} };
      require("node:vm").runInNewContext(built.outputFiles[0].text, { module: bundled, exports: bundled.exports, URL, require });
      return bundled.exports;
    };
    const behavior = await bundleOf("../src/main/window-behavior.ts");
    assert.equal(behavior.isAllowedNavigation("file:///C:/a.mp3", undefined, true), false);
    assert.equal(behavior.isAllowedNavigation("http://localhost:5173/x", "http://localhost:5173", true), false, "a packaged app never navigates");
    assert.equal(behavior.isAllowedNavigation("http://localhost:5173/x", "http://localhost:5173", false), true);
    assert.equal(behavior.isAllowedNavigation("https://example.org/", "http://localhost:5173", false), false);
    assert.equal(behavior.isPermissionAllowed("media"), false);
    assert.equal(behavior.isPermissionAllowed("geolocation"), false);
    assert.equal(behavior.isPermissionAllowed("clipboard-sanitized-write"), true);
    const normal = { x: 10, y: 20, width: 1280, height: 720 };
    const mini = { x: 500, y: 500, width: 430, height: 165 };
    assert.equal(
      JSON.stringify(
        behavior.windowStateToPersist({ compact: true, preCompactBounds: normal, preCompactMaximized: true, normalBounds: mini, maximized: false })
      ),
      JSON.stringify({ bounds: normal, maximized: true }),
      "the mini-player never becomes the saved window"
    );
    assert.equal(
      JSON.stringify(
        behavior.windowStateToPersist({ compact: false, preCompactBounds: null, preCompactMaximized: false, normalBounds: normal, maximized: false })
      ),
      JSON.stringify({ bounds: normal, maximized: false })
    );
    assert.equal(behavior.nowPlayingText({ title: "Song", artists: ["A", "B"] }, "App"), "Song - A, B");
    assert.equal(behavior.nowPlayingText(null, "App"), "App");
    assert.ok(behavior.nowPlayingText({ title: "x".repeat(300), artists: ["y"] }, "App").length <= 120);

    // Keyboard seeking: 5 s arrows, 30 s page keys, Home/End.
    const seek = await bundleOf("../src/renderer/components/seek-input.ts");
    assert.equal(seek.seekKeyDelta("ArrowRight"), 5);
    assert.equal(seek.seekKeyDelta("ArrowLeft"), -5);
    assert.equal(seek.seekKeyDelta("PageUp"), 30);
    assert.equal(seek.seekKeyDelta("PageDown"), -30);
    assert.equal(seek.seekKeyDelta("Home"), "start");
    assert.equal(seek.seekKeyDelta("a"), null);

    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const result = require("node:child_process").spawnSync(require("electron"), [__filename, directory], { env, stdio: "inherit" });
    process.exit(result.status ?? 1);
  })().catch(error => {
    console.error(error);
    process.exit(1);
  });
} else {
  const { app, BrowserWindow, ipcMain, session } = require("electron");
  const directory = process.argv[2];
  app.setPath("userData", path.join(directory, "profile"));
  let presentation = { enabled: true, browsing: false, theme: 0 };
  const player = {
    title: "A very long song title that still needs room to breathe (Extended Mix)",
    artist: "Artist & guest artist",
    album: "A favourite album",
    artwork: "https://small-display.test/cover.svg",
    ready: true,
    playing: true,
    buffering: false,
    liked: false,
    shuffle: false,
    repeatMode: "off",
    provider: "connect",
    engine: true,
    device: null,
    duration: 240,
    progress: 65,
    volume: 55,
    muted: false
  };
  const commands = [];
  const browsePages = [];
  const searches = [];
  let backRequests = 0;
  const selected = [];
  const subscriptions = [];
  let window;
  ipcMain.handle("smallDisplay:getPresentation", () => presentation);
  ipcMain.handle("smallDisplay:getState", () => player);
  ipcMain.handle("playback:getState", () => null);
  ipcMain.handle("link:takePending", () => null);
  ipcMain.handle("sleepTimer:getStatus", () => null);
  const memory = { updateState: "disabled" };
  ipcMain.on("memoryStore:subscribe", event => event.reply("memoryStore:stateChanged", memory));
  const setMemory = values => {
    Object.assign(memory, values);
    window.webContents.send("memoryStore:stateChanged", memory);
  };
  // Play on picker and first-run onboarding (main window).
  const executed = [];
  const account = [];
  ipcMain.on("playback:execute", (_event, command) => executed.push(command));
  ipcMain.handle("playback:listDevices", () => [
    { id: "speaker-1", name: "Kitchen speaker", type: "Speaker" },
    { id: "pc-1", name: "Desk PC", type: "Computer", active: true },
    { id: "engine-1", name: "Spotlight Desktop", type: "Computer", isEngine: true }
  ]);
  ipcMain.handle("playback:browse", () => ({ title: "", sections: [] }));
  ipcMain.handle("connect:getSetup", () => ({ clientId: "", redirectUri: "http://127.0.0.1:4381/callback" }));
  ipcMain.handle("connect:setClientId", (_event, value) => {
    account.push(["setClientId", value]);
    return typeof value === "string" && /^[A-Za-z0-9]{16,64}$/.test(value);
  });
  ipcMain.handle("connect:signIn", () => {
    account.push(["signIn"]);
    return true;
  });
  ipcMain.handle("connect:cancelSignIn", () => true);
  ipcMain.handle("settings:copyRedirectUri", () => {
    account.push(["copyRedirectUri"]);
    return true;
  });
  ipcMain.on("settings:openHelpLink", (_event, id) => account.push(["openHelpLink", id]));
  ipcMain.on("smallDisplay:command", (_event, ...args) => commands.push(args));
  ipcMain.on("smallDisplay:browsePage", (_event, page) => browsePages.push(page));
  ipcMain.on("smallDisplay:search", (_event, query) => searches.push(query));
  ipcMain.on("smallDisplay:playQueueItem", (_event, ...args) => selected.push(args));
  ipcMain.on("smallDisplay:watchQueue", (event, open, start = 0) => {
    subscriptions.push(open);
    if (open)
      event.sender.send("smallDisplay:queue", {
        start,
        hasMore: start === 0,
        items: Array.from({ length: start ? 5 : 60 }, (_v, i) => i + start).map(index => ({
          index,
          id: `track-${index}`,
          title: `Long track title ${index} — a radio mix`,
          artist: "Featured artist",
          artwork: player.artwork,
          duration: "4:00",
          current: index === 3
        }))
      });
  });
  ipcMain.on("smallDisplay:browse", (_event, browsing) => {
    // Back in Browse with no earlier result closes Browse (results are data; there is no web view history).
    if (!browsing && presentation.browsing) backRequests++;
    presentation = { ...presentation, browsing };
    window.webContents.send("smallDisplay:presentation", presentation);
  });
  ipcMain.on("smallDisplay:setMode", (_event, enabled) => {
    presentation = { ...presentation, enabled };
    window.webContents.send("smallDisplay:presentation", presentation);
  });
  ipcMain.on("mainWindow:requestWindowState", () =>
    window.webContents.send("mainWindow:stateChanged", { fullscreen: false, maximized: false, minimized: false })
  );
  app.whenReady().then(async () => {
    // Every wait below has its own 5 s limit and says what it was waiting for; this is only the backstop.
    const timeout = setTimeout(() => {
      console.error("Small display tests timed out");
      app.exit(1);
    }, 90000);
    try {
      session.defaultSession.protocol.handle(
        "https",
        () =>
          new Response(
            '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="480"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="#cd7f78"/><stop offset="1" stop-color="#29263b"/></linearGradient></defs><rect width="480" height="480" fill="url(#g)"/><circle cx="240" cy="240" r="130" fill="#1b1a27"/><circle cx="240" cy="240" r="42" fill="#eab39b"/><circle cx="240" cy="240" r="9" fill="#222"/></svg>',
            { headers: { "content-type": "image/svg+xml" } }
          )
      );
      window = new BrowserWindow({
        width: 869,
        height: 435,
        frame: false,
        show: false,
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          preload: process.env.MAIN_PRELOAD || path.join(__dirname, "../.vite/renderer/windows/main/preload.cjs")
        }
      });
      const errors = [];
      window.webContents.on("console-message", (event, ...rest) => {
        if (process.env.SD_DEBUG) console.log("[page]", event.message ?? rest[1]);
      });
      window.webContents.on("preload-error", (_e, _f, error) => errors.push(error.message));
      // MAIN_HTML / MAIN_PRELOAD point at another build (e.g. the UI screenshot harness's .ui-shots/_build).
      await window.loadFile(process.env.MAIN_HTML || path.join(__dirname, "../.vite/renderer/windows/main/index.html"));
      const evaluate = code => window.webContents.executeJavaScript(code);
      /** Polls predicate() until it returns a truthy value; throws a clear message after `timeout` ms (5 s per step). */
      const waitFor = async (predicate, label, timeout = 5000) => {
        const started = Date.now();
        let last;
        for (;;) {
          try {
            last = await predicate();
            if (last) return last;
          } catch (error) {
            last = error.message;
          }
          if (Date.now() - started > timeout) throw new Error(`Timed out after ${timeout} ms waiting for ${label} (last: ${JSON.stringify(last)})`);
          await new Promise(r => setTimeout(r, 40));
        }
      };
      const waitEval = (code, label, timeout) => waitFor(() => evaluate(code), label, timeout);
      /** Resizes the content area and waits until the page really has that viewport (media queries re-run after it). */
      const resize = async (width, height) => {
        window.setContentSize(width, height);
        await waitFor(async () => {
          const [w, h] = await evaluate("[innerWidth, innerHeight]");
          return Math.abs(w - width) <= 2 && Math.abs(h - height) <= 2;
        }, `a ${width}x${height} viewport`);
      };
      await waitEval("!!document.querySelector('.small-player')", "the .small-player to render");
      assert.deepEqual(errors, []);
      assert.equal(await evaluate("window.spotlight.smallDisplay.sandboxed && typeof window.require === 'undefined'"), true);
      for (const [width, height] of [
        [869, 435],
        [960, 480],
        [800, 480],
        [480, 360],
        [320, 360],
        [390, 700],
        [600, 800]
      ]) {
        await resize(width, height);
        // Resizing crosses media-query breakpoints: the layout may need a moment before it is judged.
        await waitFor(async () => {
          const layout = await evaluate(
            `(()=>{const root=document.querySelector('.small-player'); const nodes=[...root.querySelectorAll('button,input')].filter(n=>n.getClientRects().length); const r=root.getBoundingClientRect(); return {horizontal:root.scrollWidth<=root.clientWidth+1,vertical:root.scrollHeight<=root.clientHeight+1,touch:nodes.every(n=>{const b=n.getBoundingClientRect();return b.width>=43&&b.height>=43&&b.left>=r.left-1&&b.right<=r.right+1}),width:innerWidth,height:innerHeight};})()`
          );
          return layout.horizontal && layout.vertical && layout.touch ? layout : false;
        }, `the Small Display layout to fit at ${width}x${height}`);
      }
      await resize(390, 700);
      const portrait = await evaluate(`(() => {
        const art = document.querySelector('.artwork').getBoundingClientRect();
        const title = document.querySelector('.track-panel').getBoundingClientRect();
        return { artHeight: art.height, artBottom: art.bottom, titleTop: title.top, width: innerWidth, height: innerHeight };
      })()`);
      assert.ok(portrait.artHeight >= 140 && portrait.artBottom <= portrait.titleTop + 1, `Phone portrait stacks artwork: ${JSON.stringify(portrait)}`);
      await resize(869, 435);
      await evaluate("document.querySelector('[aria-label=Pause]').click()");
      await waitFor(() => commands.at(-1)?.[0] === "playPause", "the Pause button to send playPause");
      await evaluate(
        "(()=>{const v=document.querySelector('[aria-label=Volume]');v.value='72';v.dispatchEvent(new Event('input',{bubbles:true}));v.dispatchEvent(new Event('change',{bubbles:true}));})()"
      );
      await waitFor(() => commands.at(-1)?.[0] === "setVolume", "the volume change");
      assert.deepEqual(commands.at(-1), ["setVolume", 72]);
      player.volume = 72;
      await evaluate(
        "(()=>{const v=document.querySelector('[aria-label=\"Playback position\"]');v.value='100';v.dispatchEvent(new Event('input',{bubbles:true}));v.dispatchEvent(new Event('change',{bubbles:true}));})()"
      );
      await waitFor(() => commands.at(-1)?.[0] === "seekTo", "the seek command");
      assert.deepEqual(commands.at(-1), ["seekTo", 100]);
      // Keyboard seeking: three arrow presses move the draft by 5 s each and are committed once, after the key settles.
      const seeksBefore = commands.filter(command => command[0] === "seekTo").length;
      await evaluate(
        "(() => { const s = document.querySelector('[aria-label=\"Playback position\"]'); s.focus(); for (let i = 0; i < 3; i++) s.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })); })()"
      );
      await waitFor(() => commands.filter(command => command[0] === "seekTo").length === seeksBefore + 1, "one debounced seek after three arrow presses", 3000);
      assert.ok(commands.at(-1)[1] >= 80, `arrow seeking steps by 5 s: ${JSON.stringify(commands.at(-1))}`);
      window.webContents.send("smallDisplay:state", player);
      await evaluate("document.querySelector('[aria-label=\"Up Next\"]').click()");
      await waitFor(() => subscriptions.at(-1) === true, "the queue subscription");
      await waitEval("document.querySelectorAll('.track').length === 60", "60 queue rows");
      const scrollTop = () => evaluate("document.querySelector('.queue-scroll').scrollTop");
      const initial = await scrollTop();
      assert.ok(initial > 0, "queue opens at the current track");
      await evaluate("document.querySelector('[aria-label=\"Scroll queue down\"]').click()");
      await waitFor(async () => (await scrollTop()) > initial, "page down to move the list");
      const paged = await scrollTop();
      await evaluate(`(() => {
        const row = document.querySelector('.track');
        const pointer = (type, y, buttons) => new PointerEvent(type,{bubbles:true,composed:true,pointerType:'mouse',isPrimary:true,pointerId:1,button:0,buttons,clientX:80,clientY:y});
        row.dispatchEvent(pointer('pointerdown', 200, 1));
        row.dispatchEvent(pointer('pointermove', 100, 1));
        row.dispatchEvent(pointer('pointerup', 100, 0));
        row.dispatchEvent(new MouseEvent('click',{bubbles:true,detail:1}));
      })()`);
      await waitFor(async () => (await scrollTop()) > paged, "the mouse drag to scroll the list (spacedesk swipe)");
      assert.deepEqual(selected, [], "drag release must not start a track");
      await evaluate("document.querySelectorAll('.track')[7].click()");
      await waitFor(() => selected.length === 1, "the tapped track to be selected");
      assert.deepEqual(selected, [[7, "track-7"]]);
      await evaluate("document.querySelector('.queue-page').click()");
      await waitEval("document.querySelectorAll('.track').length === 5", "the second queue page (5 rows)");
      assert.equal(await scrollTop(), 0);
      await evaluate("document.querySelector('.track').click()");
      await waitFor(() => selected.at(-1)?.[0] === 60, "the first row of page two to be selected");
      assert.deepEqual(selected.at(-1), [60, "track-60"]);
      await evaluate("document.querySelector('.queue-page').click()");
      await waitEval("document.querySelectorAll('.track').length === 60", "the first queue page again");
      await waitFor(async () => (await scrollTop()) > initial, "returning to earlier tracks to land near the page boundary");
      await fs.promises.writeFile(path.join(directory, "small-display-queue.png"), (await window.webContents.capturePage()).toPNG());
      console.log("Queue preview:", path.join(directory, "small-display-queue.png"));
      await evaluate("document.querySelector('[aria-label=\"Back to now playing\"]').click()");
      await waitFor(() => subscriptions.at(-1) === false, "the queue to stop being watched");
      await evaluate("document.querySelector('.browse').click()");
      await waitEval("!!document.querySelector('.browse-toolbar')", "the Browse toolbar");
      await evaluate("document.querySelector('.browse-toolbar [aria-label=Library]').click()");
      await evaluate("document.querySelector('.browse-toolbar [aria-label=Pause]').click()");
      await waitFor(() => browsePages.length >= 2 && commands.at(-1)?.[0] === "playPause", "Home and Library to load and Pause to be sent");
      assert.deepEqual(browsePages, ["home", "library"], "opening Browse loads Home as data");
      await evaluate(`(() => {
        const input = document.querySelector('[aria-label="Search music"]');
        input.focus();
        window.dispatchEvent(new Event('focus'));
        input.value = '  drum & bass  ';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        return document.activeElement === input;
      })()`).then(focused => assert.equal(focused, true, "Search retains keyboard focus"));
      await evaluate("document.querySelector('form[role=search]').requestSubmit()");
      await evaluate("document.querySelector('[aria-label=\"Back in Browse\"]').click()");
      await waitFor(() => backRequests === 1, "Back in Browse to close Browse");
      assert.deepEqual(searches, ["drum & bass"]);
      await waitEval("!document.querySelector('.browse-toolbar')", "Back with no earlier result to close Browse");
      await evaluate("document.querySelector('.browse').click()");
      await waitEval("!!document.querySelector('.browse-toolbar')", "the Browse toolbar again");
      await resize(320, 360);
      const browseFit = await evaluate(`(() => {
        const bar = document.querySelector('.browse-toolbar');
        const search = document.querySelector('.search-bar').getBoundingClientRect();
        const tabs = bar.getBoundingClientRect();
        return { scroll: bar.scrollWidth, width: bar.clientWidth, viewport: innerWidth, searchHeight: search.height, tabsHeight: tabs.height, bottom: tabs.bottom, height: innerHeight };
      })()`);
      assert.ok(browseFit.scroll <= browseFit.width + 1, `Tablet toolbar should not overflow: ${JSON.stringify(browseFit)}`);
      assert.ok(Math.abs(browseFit.bottom - browseFit.height) <= 1, "Navigation is anchored to the bottom");
      assert.ok(Math.abs(browseFit.searchHeight - 56) <= 1);
      assert.ok(Math.abs(browseFit.tabsHeight - 60) <= 1);
      await resize(869, 435);
      await evaluate("document.querySelector('.browse-toolbar [aria-label=\"Now playing\"]').click()");
      await waitEval("!!document.querySelector('.small-player')", "the player after leaving Browse");
      await fs.promises.writeFile(path.join(directory, "small-display-preview.png"), (await window.webContents.capturePage()).toPNG());
      console.log("Preview:", path.join(directory, "small-display-preview.png"));
      // Play on: the built-in player first with its badge, the official app marked for lossless, one-click transfer.
      setMemory({ connectStatus: { state: "signedIn", displayName: "Tester" }, engineStatus: { state: "ready", deviceName: "Spotlight Desktop" } });
      await evaluate("document.querySelector('.small-player [aria-label=\"Play on\"]').click()");
      await waitEval("document.querySelectorAll('.device-panel button.device').length === 3", "the three devices in the Play on picker");
      const rows = await evaluate("[...document.querySelectorAll('.device-panel button.device')].map(b => b.innerText.replace(/\\s+/g, ' '))");
      assert.ok(rows[0].includes("Spotlight Desktop (this app)") && rows[0].includes("Built-in"), JSON.stringify(rows));
      assert.ok(rows[1].includes("Desk PC") && rows[1].includes("Lossless with Premium in the Spotify app"), JSON.stringify(rows));
      assert.ok(rows[2].includes("Kitchen speaker"), JSON.stringify(rows));
      await evaluate("document.querySelectorAll('.device-panel button.device')[0].click()");
      await waitFor(() => executed.at(-1)?.type === "transferToDevice", "the transfer command");
      assert.deepEqual(executed.at(-1), { type: "transferToDevice", deviceId: "engine-1", play: true });
      await waitEval("!document.querySelector('.device-panel')", "the picker to close after choosing");
      await evaluate("document.querySelector('[aria-label=\"Return to desktop layout\"]').click()");
      await waitEval("!document.querySelector('.small-player') && !!document.querySelector('.connect-home .sidebar')", "the native desktop layout (signed in)");
      assert.ok(await evaluate("document.querySelector('.player-bar [aria-label^=\"Play on\"]') !== null"), "the player bar shows the current device");

      // Re-consent: one click signs in again.
      setMemory({ connectStatus: { state: "signedIn", displayName: "Tester", needsConsent: true }, engineStatus: { state: "needsConsent" } });
      await waitEval("document.body.innerText.includes('Sign in again to enable the built-in player')", "the re-consent banner");
      await evaluate("[...document.querySelectorAll('.device-banner button')].find(b => b.textContent.includes('Sign in again')).click()");
      await waitFor(() => account.at(-1)?.[0] === "signIn", "the sign-in request");
      assert.deepEqual(account.at(-1), ["signIn"]);

      // Offline and starting banners (U5): the connection status and the engine say why playback is not ready.
      setMemory({
        connectStatus: { state: "signedIn", displayName: "Tester", issue: "offline", message: "No internet connection." },
        engineStatus: { state: "ready" }
      });
      await waitEval("document.body.innerText.includes('No internet connection.')", "the offline banner");
      setMemory({ connectStatus: { state: "signedIn", displayName: "Tester" }, engineStatus: { state: "starting" } });
      await waitEval("document.body.innerText.includes('Starting the built-in player')", "the starting-player banner");
      setMemory({ connectStatus: { state: "signedIn", displayName: "Tester" }, engineStatus: { state: "ready" } });
      await waitEval("!document.body.innerText.includes('Starting the built-in player')", "the starting banner to clear");

      // First run: three steps inside the main window, no Settings needed.
      setMemory({ connectStatus: { state: "signedOut" }, engineStatus: { state: "signedOut" } });
      await waitEval("!!document.querySelector('.onboarding [data-step=\"1\"]')", "the onboarding welcome (signed out)");
      assert.ok((await evaluate("document.body.innerText")).includes("Premium"));
      await fs.promises.writeFile(path.join(directory, "onboarding-welcome.png"), (await window.webContents.capturePage()).toPNG());
      await evaluate("[...document.querySelectorAll('.onboarding button')].find(b => b.textContent.includes('Get started')).click()");
      await waitEval("document.querySelector('.onboarding code')?.textContent.includes('http://127.0.0.1:4381/callback')", "the redirect URI step");
      await evaluate("document.querySelector('.onboarding [aria-label=\"Copy redirect URI\"]').click()");
      await evaluate("[...document.querySelectorAll('.onboarding button')].find(b => b.textContent.includes('Open dashboard')).click()");
      await waitFor(() => account.some(([name, id]) => name === "openHelpLink" && id === "spotifyDeveloperDashboard"), "the dashboard link request");
      assert.ok(account.some(([name]) => name === "copyRedirectUri"));
      assert.ok(account.some(([name, id]) => name === "openHelpLink" && id === "spotifyDeveloperDashboard"));
      await fs.promises.writeFile(path.join(directory, "onboarding-app.png"), (await window.webContents.capturePage()).toPNG());
      await evaluate("[...document.querySelectorAll('.onboarding button')].find(b => b.textContent.includes('I have my app')).click()");
      await waitEval("!!document.querySelector('#onboarding-client-id')", "the Client ID field");
      await evaluate(`(() => {
        const input = document.querySelector('#onboarding-client-id');
        input.value = ' 0123456789abcdef0123456789abcdef ';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      await evaluate("document.querySelector('.onboarding form').requestSubmit()");
      await waitFor(() => account.at(-1)?.[0] === "signIn" && account.at(-2)?.[0] === "setClientId", "the Client ID to be saved and sign-in to start");
      assert.deepEqual(account.slice(-2), [["setClientId", "0123456789abcdef0123456789abcdef"], ["signIn"]]);
      await fs.promises.writeFile(path.join(directory, "onboarding-sign-in.png"), (await window.webContents.capturePage()).toPNG());
      console.log("Onboarding previews:", directory);
      console.log(
        "PASS: sandboxed small display, touch layouts, Up Next, drag scrolling, intentional selections, reversible browsing, Play on, re-consent and onboarding"
      );
      clearTimeout(timeout);
      app.exit(0);
    } catch (error) {
      console.error(error);
      clearTimeout(timeout);
      app.exit(1);
    }
  });
}
