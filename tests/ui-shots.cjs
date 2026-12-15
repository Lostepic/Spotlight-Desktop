// UI screenshot harness. Renders the real renderer bundles (main window and Settings) in a separate Electron
// process with the real sandboxed preloads and a mocked main process (ipcMain handlers fed by
// tests/ui-shots/mock-data.cjs), captures named screens x sizes x themes, and audits each shot for layout problems.
//
//   node tests/ui-shots.cjs [--filter <substring|regex>] [--theme <name|all>] [--size <key,...>]
//                           [--no-build] [--concurrency <n>] [--reduced-motion] [--no-check] [--list] [--out <dir>]
//
// Output: .ui-shots/<screen>__<size>__<theme>.png, .ui-shots/report.json and .ui-shots/report.md (git-ignored).
// Default themes: every screen in Midnight at all of its sizes, plus Graphite, Aurora and Daylight at the
// screen's second size (720p / 1024x600 / mini / 800x600). --theme all shoots every theme at every size.
// Nothing here talks to Spotify or touches the running app: the bundles are built into .ui-shots/_build.

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
// --out <dir> gives a run its own output and build folder, so several runs can go side by side.
const outIndex = process.argv.indexOf("--out");
const OUT = outIndex > 0 && process.argv[outIndex + 1] ? path.resolve(ROOT, process.argv[outIndex + 1]) : path.join(ROOT, ".ui-shots");
const BUILD = path.join(OUT, "_build");

function parseArgs(argv) {
  const args = { filter: null, theme: null, size: null, build: true, concurrency: 4, reducedMotion: false, check: true, list: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => argv[++i];
    if (arg === "--filter") args.filter = value();
    else if (arg === "--theme") args.theme = value();
    else if (arg === "--size") args.size = value();
    else if (arg === "--no-build") args.build = false;
    else if (arg === "--concurrency") args.concurrency = Math.max(1, Number(value()) || 4);
    else if (arg === "--reduced-motion") args.reducedMotion = true;
    else if (arg === "--no-check") args.check = false;
    else if (arg === "--list") args.list = true;
    else if (arg === "--out") value();
    else if (arg === "--help" || arg === "-h") args.help = true;
  }
  return args;
}

/** Expands screens x sizes x themes into shots, honouring the CLI filters. */
function planShots(args) {
  const { SCREENS, SIZES, THEMES } = require("./ui-shots/scenarios.cjs");
  const filter = args.filter ? new RegExp(args.filter, "i") : null;
  const sizeFilter = args.size ? new Set(args.size.split(",")) : null;
  const themeNames = Object.keys(THEMES);
  const shots = [];
  for (const screen of SCREENS) {
    if (filter && !filter.test(screen.name)) continue;
    screen.sizes.forEach((size, index) => {
      if (sizeFilter && !sizeFilter.has(size)) return;
      let themes;
      if (args.theme === "all") themes = themeNames;
      else if (args.theme) themes = args.theme.split(",").filter(name => name in THEMES);
      else themes = index === Math.min(1, screen.sizes.length - 1) ? themeNames : ["midnight"];
      for (const theme of themes)
        shots.push({ screen, sizeKey: size, size: SIZES[size], theme, themeId: THEMES[theme], file: `${screen.name}__${size}__${theme}.png` });
    });
  }
  return shots;
}

if (!process.versions.electron) {
  // ---------------------------------------------------------------- Node: build, then run Electron.
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(fs.readFileSync(__filename, "utf8").split("\n").slice(0, 12).join("\n"));
    process.exit(0);
  }
  if (args.list) {
    for (const shot of planShots(args)) console.log(shot.file);
    process.exit(0);
  }
  process.env.VITE_CONFIG_NATIVE_IGNORE_WARNING = "true";
  (async () => {
    fs.mkdirSync(OUT, { recursive: true });
    if (args.build || !fs.existsSync(path.join(BUILD, "stamp"))) await build();
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const result = require("node:child_process").spawnSync(require("electron"), [__filename, ...process.argv.slice(2)], { env, stdio: "inherit", cwd: ROOT });
    if (result.error) console.error(result.error);
    process.exit(result.status ?? 1);
  })().catch(error => {
    console.error(error);
    process.exit(1);
  });

  async function build() {
    const started = Date.now();
    process.chdir(ROOT);
    fs.rmSync(BUILD, { recursive: true, force: true });
    const vite = await import("vite");
    await vite.build({
      configFile: path.join(ROOT, "config/vite/renderer.ts"),
      base: "./",
      logLevel: "warn",
      build: { outDir: path.join(BUILD, "renderer"), emptyOutDir: true, reportCompressedSize: false }
    });
    // The UI kit page (tests/ui-shots/kit) shows the shared primitives on their own.
    const vue = (await import("@vitejs/plugin-vue")).default;
    await vite.build({
      configFile: false,
      root: path.join(__dirname, "ui-shots/kit"),
      base: "./",
      logLevel: "warn",
      plugins: [vue({ features: { optionsAPI: false } })],
      resolve: { alias: { "~shared": path.join(ROOT, "src/shared"), "~assets": path.join(ROOT, "src/assets") } },
      build: { outDir: path.join(BUILD, "kit"), emptyOutDir: true, reportCompressedSize: false }
    });
    const esbuild = require("esbuild");
    await esbuild.build({
      entryPoints: {
        main: path.join(ROOT, "src/renderer/windows/main/preload.ts"),
        settings: path.join(ROOT, "src/renderer/windows/settings/preload.ts")
      },
      bundle: true,
      platform: "node",
      format: "cjs",
      external: ["electron"],
      outdir: path.join(BUILD, "preload"),
      outExtension: { ".js": ".cjs" },
      tsconfig: path.join(ROOT, "tsconfig.json"),
      logLevel: "warning"
    });
    await esbuild.build({
      stdin: {
        contents: 'export { smallDisplaySnapshot, smallDisplayQueue, EMPTY_SMALL_DISPLAY_PLAYER } from "./src/shared/small-display";',
        resolveDir: ROOT,
        loader: "ts"
      },
      bundle: true,
      platform: "node",
      format: "cjs",
      outfile: path.join(BUILD, "shared.cjs"),
      tsconfig: path.join(ROOT, "tsconfig.json"),
      logLevel: "warning"
    });
    fs.writeFileSync(path.join(BUILD, "stamp"), new Date().toISOString());
    console.log(`Built renderer bundles in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  }
} else {
  // ---------------------------------------------------------------- Electron: mock main process + capture.
  const { app, BrowserWindow, ipcMain, session } = require("electron");
  const mock = require("./ui-shots/mock-data.cjs");
  const { layoutCheck } = require("./ui-shots/layout-check.cjs");
  const shared = require(path.join(BUILD, "shared.cjs"));
  const args = parseArgs(process.argv.slice(2));
  const shots = planShots(args);
  app.setPath("userData", path.join(BUILD, "profile"));
  app.commandLine.appendSwitch("force-color-profile", "srgb");
  // 1 CSS px = 1 image px whatever this PC's display scaling is; size.zoom simulates Windows scaling (page zoom).
  app.commandLine.appendSwitch("force-device-scale-factor", "1");
  app.disableHardwareAcceleration();

  const REDIRECT_URI = "http://127.0.0.1:4381/callback";

  /** Per-window mock backend state. */
  function makeState(options, themeId) {
    const o = { signedIn: true, track: true, playing: true, long: false, smallDisplay: false, compact: false, ...options };
    const snapshot =
      o.track === false && !o.signedIn
        ? null
        : mock.snapshot({ long: o.long, playing: o.playing, track: o.track, device: o.device === null ? null : undefined });
    if (snapshot && o.device === null) snapshot.device = null;
    const sleep = o.sleepActive ? { active: true, kind: "minutes", endsAt: Date.now() + 23 * 60_000, fading: false, fadeSeconds: 30 } : mock.SLEEP_IDLE;
    const settings = mock.settings();
    settings.appearance.themePreset = themeId;
    settings.appearance.compactMode = o.compact;
    settings.appearance.smallDisplayMode = o.smallDisplay;
    if (!o.signedIn) settings.connect = { ...settings.connect, clientId: "", hasRefreshToken: false };
    return {
      o,
      snapshot,
      sleep,
      settings,
      memory: mock.memory({ signedIn: o.signedIn, issue: o.issue, needsConsent: o.needsConsent, engine: o.needsConsent ? "needsConsent" : "ready" }),
      presentation: {
        enabled: o.smallDisplay,
        browsing: false,
        theme: themeId,
        compact: o.compact,
        artworkTint: true,
        ...(o.idleMinutes ? { ambientIdleMinutes: o.idleMinutes } : {})
      }
    };
  }
  const states = new Map(); // webContents.id -> state
  const stateOf = event => states.get(event.sender.id);
  const player = state => (state.snapshot?.track ? shared.smallDisplaySnapshot(state.snapshot) : { ...shared.EMPTY_SMALL_DISPLAY_PLAYER });
  const browse = (state, page) =>
    state.o.emptyResults
      ? { title: "", sections: [] }
      : page === "library"
        ? mock.libraryResult({ long: state.o.long })
        : mock.homeResult({ long: state.o.long });

  const invoke = {
    "playback:getState": s => s.snapshot,
    "playback:search": (s, query) => (s.o.emptyResults ? { title: `Results for “${query}”`, sections: [] } : mock.searchResult(query, { long: s.o.long })),
    "playback:browse": (s, page) => browse(s, page),
    "playback:listDevices": () => mock.DEVICES,
    "lyrics:get": s => (s.snapshot?.track ? mock.lyrics({ long: s.o.long }) : null),
    "history:getStats": (s, range) => (s.o.statsEmpty ? mock.emptyHistoryStats(range) : mock.historyStats(range)),
    "history:getSummary": s =>
      s.o.statsEmpty
        ? { enabled: true, plays: 0, firstPlayedAt: null, lastPlayedAt: null, bytes: 0 }
        : { enabled: true, plays: 1843, firstPlayedAt: Date.now() - 90 * 86_400_000, lastPlayedAt: Date.now() - 60_000, bytes: 1_240_000 },
    "history:fromSpotify": () => mock.spotifyTop(),
    "history:clear": () => false,
    "history:export": () => false,
    "history:saveRecap": () => false,
    "sleepTimer:getStatus": s => s.sleep,
    "playlists:listWritable": () => ({ ok: true, value: mock.homeResult().sections[0].items }),
    "playlists:addCurrent": () => ({ ok: true, value: { title: "Late Night Drive" } }),
    "connect:getSetup": () => ({ clientId: "", redirectUri: REDIRECT_URI }),
    "connect:setClientId": () => true,
    "connect:signIn": () => new Promise(() => {}),
    "connect:cancelSignIn": () => true,
    "connect:signOut": () => true,
    "connect:getStatus": s => s.memory.connectStatus,
    "settings:copyRedirectUri": () => true,
    "settings:getRedirectUri": () => REDIRECT_URI,
    "settings:transferPlayback": () => true,
    "settings:openSpotifyApp": () => true,
    "settings:get": (s, key) => s.settings[key] ?? {},
    "smallDisplay:getPresentation": s => s.presentation,
    "smallDisplay:getState": s => player(s),
    "app:getVersion": () => require("../package.json").version,
    "companions:list": () => [
      { id: "companion-1", appName: "Stream Deck", appId: "streamdeck", appVersion: "6.8", lastUsedAt: Date.now() - 3_600_000 },
      { id: "companion-2", appName: "Home Assistant dashboard with a long name", appId: "home-assistant", appVersion: "2026.12" }
    ],
    "companions:revoke": () => true,
    "discord:getStatus": () => "connected",
    "discord:testPresence": () => ({ ok: true }),
    "listenBrainz:setToken": () => true,
    "lastFm:setCredentials": () => true,
    "lastFm:signIn": () => ({ ok: false, error: "cancelled" }),
    "lastFm:signOut": () => true,
    "plugins:list": () => [
      { id: "visualizer", name: "Visualizer", permissions: ["playback.read"] },
      { id: "scrobbler", name: "Scrobble helper", permissions: ["playback.read", "network"] }
    ]
  };
  // Every other invoke channel either preload declares resolves to null, so a new API never hangs the page.
  const declared = new Set();
  for (const file of ["src/renderer/windows/main/preload.ts", "src/renderer/windows/settings/preload.ts", "src/shared/history.ts"]) {
    const source = fs.readFileSync(path.join(ROOT, file), "utf8");
    for (const [, channel] of source.matchAll(/\.invoke\("([^"]+)"/g)) declared.add(channel);
  }
  for (const channel of new Set([...declared, ...Object.keys(invoke)]))
    ipcMain.handle(channel, (event, ...values) => {
      const state = stateOf(event);
      const handler = invoke[channel];
      return state && handler ? handler(state, ...values) : null;
    });

  const send = (event, channel, value) => {
    if (!event.sender.isDestroyed()) event.sender.send(channel, value);
  };
  ipcMain.on("memoryStore:subscribe", event => {
    const state = stateOf(event);
    if (state) event.reply("memoryStore:stateChanged", state.memory);
  });
  ipcMain.on("mainWindow:requestWindowState", event => send(event, "mainWindow:stateChanged", { fullscreen: false, maximized: false, minimized: false }));
  ipcMain.on("settingsWindow:requestWindowState", event =>
    send(event, "settingsWindow:stateChanged", { fullscreen: false, maximized: false, minimized: false })
  );
  const presentation = (event, change) => {
    const state = stateOf(event);
    if (!state) return;
    state.presentation = { ...state.presentation, ...change };
    send(event, "smallDisplay:presentation", state.presentation);
  };
  ipcMain.on("smallDisplay:browse", (event, browsing) => presentation(event, { browsing }));
  ipcMain.on("smallDisplay:setMode", (event, enabled) => presentation(event, { enabled }));
  ipcMain.on("appearance:setCompact", (event, compact) => presentation(event, { compact }));
  ipcMain.on("appearance:setTheme", (event, theme) => presentation(event, { theme }));
  ipcMain.on("smallDisplay:browsePage", (event, page) => {
    const state = stateOf(event);
    if (state) setTimeout(() => send(event, "smallDisplay:browseResult", browse(state, page)), 30);
  });
  ipcMain.on("smallDisplay:search", (event, query) => {
    const state = stateOf(event);
    if (state) setTimeout(() => send(event, "smallDisplay:browseResult", invoke["playback:search"](state, query)), 30);
  });
  ipcMain.on("smallDisplay:watchQueue", (event, open, start) => {
    const state = stateOf(event);
    if (state && open && state.snapshot) send(event, "smallDisplay:queue", shared.smallDisplayQueue(state.snapshot, start));
  });

  // Helpers injected into every page (window.__ui). Kept as a string: it runs in the renderer.
  const PAGE_HELPERS = `(() => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const find = selector => { for (const s of selector.split(/,(?![^\\[]*\\])/)) { const el = document.querySelector(s.trim()); if (el) return el; } return null; };
    const visible = el => el && el.checkVisibility && el.checkVisibility();
    const ui = {
      sleep,
      find,
      async waitFor(fn, timeout = 4000) {
        const end = Date.now() + timeout;
        while (Date.now() < end) { try { const v = fn(); if (v) return v; } catch {} await sleep(50); }
        throw new Error('waitFor timed out: ' + fn);
      },
      async click(selector) {
        const el = await ui.waitFor(() => { const e = find(selector); return e && visible(e) ? e : null; }).catch(() => null);
        if (!el) throw new Error('click: nothing matches ' + selector);
        el.click();
        await sleep(60);
      },
      async clickText(selector, text) {
        const pick = () => [...document.querySelectorAll(selector)].find(e => visible(e) && e.textContent.replace(/\\s+/g, ' ').trim().includes(text));
        const el = await ui.waitFor(pick).catch(() => null);
        if (!el) throw new Error('clickText: no ' + selector + ' containing ' + text);
        el.click();
        await sleep(60);
      },
      async nav(label) {
        const pick = () => [...document.querySelectorAll('.sidebar button, nav button, aside button, [role=tab]')].find(e => visible(e) && (e.getAttribute('aria-label') === label || e.textContent.replace(/\\s+/g, ' ').trim() === label || e.textContent.includes(label)));
        const el = await ui.waitFor(pick).catch(() => null);
        if (!el) throw new Error('nav: no navigation item ' + label);
        el.click();
        await sleep(250);
      },
      async type(selector, value) {
        const el = await ui.waitFor(() => find(selector)).catch(() => null);
        if (!el) throw new Error('type: nothing matches ' + selector);
        el.focus();
        el.value = value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        await sleep(60);
      },
      key(key, init = {}) {
        const target = document.activeElement || document.body;
        target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
      },
      shiftClock(ms) {
        const now = Date.now.bind(Date);
        Date.now = () => now() + ms;
      },
      async settle() {
        await document.fonts.ready;
        const images = [...document.images].filter(img => !img.complete);
        await Promise.race([Promise.all(images.map(img => new Promise(r => { img.onload = img.onerror = r; }))), sleep(1500)]);
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      }
    };
    window.__ui = ui;
  })()`;

  async function shoot(shot) {
    const { screen, size, themeId } = shot;
    const zoom = size.zoom ?? 1;
    const window = new BrowserWindow({
      width: size.width,
      height: size.height,
      useContentSize: true,
      show: false,
      frame: false,
      backgroundColor: "#000000",
      webPreferences: {
        offscreen: true,
        // Chromium keeps page zoom per origin and session: zoomed shots get their own session so they do not
        // zoom every other window showing the same file:// page.
        partition: zoom === 1 ? undefined : `ui-shots-zoom-${zoom}`,
        zoomFactor: zoom,
        sandbox: true,
        contextIsolation: true,
        preload: screen.window === "kit" ? undefined : path.join(BUILD, "preload", screen.window === "settings" ? "settings.cjs" : "main.cjs")
      }
    });
    const contents = window.webContents;
    states.set(contents.id, makeState(screen.state ?? {}, themeId));
    const result = { file: shot.file, screen: screen.name, size: shot.sizeKey, theme: shot.theme, errors: [] };
    contents.on("console-message", details => {
      if (details.level === "error") result.errors.push(`console: ${details.message}`.slice(0, 300));
    });
    contents.on("preload-error", (_event, _path, error) => result.errors.push(`preload: ${error.message}`));
    const watchdog = setTimeout(
      () => {
        result.errors.push("timeout: shot took over 60 s");
        if (!window.isDestroyed()) window.destroy();
      },
      60_000 + (screen.setup?.includes("16_000") ? 20_000 : 0)
    );
    try {
      window.setContentSize(size.width, size.height);
      if (args.reducedMotion) {
        contents.debugger.attach("1.3");
        await contents.debugger.sendCommand("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
      }
      const html = screen.window === "kit" ? path.join(BUILD, "kit", "index.html") : path.join(BUILD, "renderer", "windows", screen.window, "index.html");
      await contents.loadFile(html);
      contents.setZoomFactor(zoom);
      // The Settings window does not apply themes itself (yet): set the attribute so themed tokens resolve.
      if (screen.window !== "main") await contents.executeJavaScript(`document.documentElement.dataset.theme = "${themeId}"`);
      await contents.executeJavaScript(PAGE_HELPERS);
      await contents.executeJavaScript(
        `window.__ui.waitFor(() => document.querySelector('#app') && document.querySelector('#app').children.length, 6000).catch(() => {})`
      );
      await new Promise(r => setTimeout(r, 400));
      if (screen.setup) {
        try {
          await contents.executeJavaScript(`(async () => { const u = window.__ui; ${screen.setup} })()`);
        } catch (error) {
          result.errors.push(`setup: ${String(error.message || error).replace(/^Error invoking remote method.*?: /, "")}`);
        }
      }
      await contents.executeJavaScript("window.__ui.settle()");
      await new Promise(r => setTimeout(r, 450));
      if (args.check) result.layout = await contents.executeJavaScript(`(${layoutCheck.toString()})(${JSON.stringify(screen.check ?? {})})`);
      const image = await contents.capturePage();
      fs.writeFileSync(path.join(OUT, shot.file), image.toPNG());
    } catch (error) {
      result.errors.push(`capture: ${error.message}`);
    } finally {
      clearTimeout(watchdog);
      states.delete(contents.id);
      // close(), not destroy(): windows share a renderer process and destroy() can kill a sibling's page load.
      await new Promise(resolve => {
        if (window.isDestroyed()) return resolve();
        window.once("closed", resolve);
        window.close();
      });
    }
    return result;
  }

  function summarise(results) {
    const totals = {};
    const lines = ["# UI shots report", "", `${results.length} shots, ${new Date().toISOString()}`, ""];
    for (const result of results) {
      const counts = result.layout?.counts ?? {};
      for (const [type, count] of Object.entries(counts)) totals[type] = (totals[type] || 0) + count;
      if (!Object.keys(counts).length && !result.errors.length) continue;
      lines.push(`## ${result.file}`);
      for (const error of result.errors) lines.push(`- ERROR ${error}`);
      for (const issue of result.layout?.issues ?? [])
        lines.push(`- ${issue.type}: \`${issue.element}\`${issue.text ? ` "${issue.text}"` : ""} — ${issue.detail}`);
      lines.push("");
    }
    lines.splice(
      3,
      0,
      "Totals: " +
        (Object.entries(totals)
          .map(([type, count]) => `${type} ${count}`)
          .join(", ") || "no layout issues"),
      ""
    );
    return { totals, markdown: lines.join("\n") };
  }

  app.whenReady().then(async () => {
    const started = Date.now();
    const artwork = request => {
      const url = new URL(request.url);
      if (url.host === new URL(mock.ART_HOST).host) {
        const seed = decodeURIComponent(url.pathname.slice(1).replace(/\.svg$/, ""));
        return new Response(mock.coverSvg(seed), { headers: { "content-type": "image/svg+xml" } });
      }
      return new Response("offline", { status: 404 });
    };
    const { SIZES } = require("./ui-shots/scenarios.cjs");
    session.defaultSession.protocol.handle("https", artwork);
    for (const zoom of new Set(Object.values(SIZES).map(size => size.zoom ?? 1)))
      if (zoom !== 1) session.fromPartition(`ui-shots-zoom-${zoom}`).protocol.handle("https", artwork);
    console.log(`Shooting ${shots.length} screens into ${OUT}`);
    const results = [];
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(args.concurrency, shots.length) }, async () => {
        while (next < shots.length) {
          const shot = shots[next++];
          const result = await shoot(shot);
          results.push(result);
          const counts = Object.entries(result.layout?.counts ?? {})
            .map(([type, count]) => `${type}:${count}`)
            .join(" ");
          console.log(
            `${result.errors.length ? "!" : counts ? "~" : " "} ${shot.file.padEnd(52)} ${counts}${result.errors.length ? "  " + result.errors[0] : ""}`
          );
        }
      })
    );
    results.sort((a, b) => a.file.localeCompare(b.file));
    const { totals, markdown } = summarise(results);
    // Merge with an earlier report so filtered runs keep the other screens' results.
    const reportFile = path.join(OUT, "report.json");
    let previous = [];
    try {
      previous = JSON.parse(fs.readFileSync(reportFile, "utf8")).results ?? [];
    } catch {
      previous = [];
    }
    const merged = [...previous.filter(old => !results.some(result => result.file === old.file)), ...results].sort((a, b) => a.file.localeCompare(b.file));
    fs.writeFileSync(reportFile, JSON.stringify({ generatedAt: new Date().toISOString(), results: merged }, null, 2));
    fs.writeFileSync(path.join(OUT, "report.md"), summarise(merged).markdown);
    void markdown;
    console.log("");
    console.log(`Summary (${results.length} shots, ${((Date.now() - started) / 1000).toFixed(0)} s):`);
    console.log(
      "  " +
        (Object.entries(totals)
          .map(([type, count]) => `${type}: ${count}`)
          .join(", ") || "no layout issues")
    );
    console.log(`  shots with errors: ${results.filter(result => result.errors.length).length}`);
    console.log(`  details: ${path.join(OUT, "report.md")}`);
    app.exit(0);
  });
}
