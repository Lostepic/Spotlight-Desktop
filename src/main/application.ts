import {
  app,
  autoUpdater,
  BrowserWindow,
  clipboard,
  crashReporter,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  MenuItemConstructorOptions,
  nativeImage,
  nativeTheme,
  safeStorage,
  screen,
  session,
  shell,
  Tray
} from "electron";
import Conf from "conf";
import log from "electron-log";
import path from "path";
import { setMaxListeners } from "events";
import { installedWindowsApp } from "./windows-install";
import { createUpdater } from "./updates";
import { externalPlayerLink, redactDiagnosticURLs, spotifyWebLink } from "./music-access";

import MemoryStore, { expirePairing } from "./memory-store";
import playerStateStore from "./player-state-store";
import { PlaybackManager } from "./playback";
import { configureEngineCommandLine, EngineHost, registerEngineIpc } from "./engine";
import { getSpotifyAccount } from "./spotify-api";
import { ConnectStatus, MemoryStoreSchema, StoreSchema, ThemePreset, TrayIconStyle } from "../shared/store/schema";
import type { EngineStatus } from "../shared/engine";
import { currentProgressMs, isSpotifyUri, PlaybackState, PlayerCommand, PlayerSnapshot, RepeatMode } from "../shared/playback";

import CompanionServer from "./integrations/companion-server";
import CustomCSS from "./integrations/custom-css";
import DiscordPresence from "./integrations/discord-presence";
import NowPlayingNotifications from "./integrations/notifications";
import Enhancements from "./integrations/enhancements";
import MediaKeys from "./integrations/media-keys";
import { SmallDisplayController } from "./small-display";
import { configureRendererIsolation, isolatedRendererPreferences } from "./renderer-isolation";
import {
  isAllowedNavigation,
  isCloseWindowShortcut,
  isPermissionAllowed,
  nowPlayingText,
  settingsWindowPlacement,
  showAuxiliaryWindow,
  visibleWindowBounds,
  windowStateToPersist
} from "./window-behavior";
import { linkRequestsFromArgv, parseLinkRequest, type LinkRequest } from "../shared/small-display";
import { registerDiagnostics } from "./diagnostics";
import type { AppContext, IpcEvent, SenderKind } from "./app-context";
import { registerPlaybackIpc } from "./ipc/playback-ipc";
import { registerSettingsIpc } from "./ipc/settings-ipc";
import { registerIntegrationsIpc } from "./ipc/integrations-ipc";
import { registerConnectIpc } from "./ipc/connect-ipc";
import { registerLyricsIpc } from "./lyrics";
import { getHistoryService, registerHistoryIpc } from "./history";
import { getSleepTimer, registerSleepTimerIpc } from "./sleep-timer";
import { registerPlaylistToolsIpc } from "./playlist-tools";
import { ENGINE_DEFAULT_DEVICE_NAME } from "../shared/engine";

// Set by Forge's Vite plugin during development.
declare const ALL_WINDOWS_VITE_DEV_SERVER_URL: string;

declare const SPOTLIGHT_DISABLE_UPDATES: boolean;
/** Squirrel.Windows feed. Empty until a release host exists, which disables the updater. */
declare const SPOTLIGHT_UPDATE_FEED_URL: string;
declare const SPOTLIGHT_REPOSITORY_URL: string;

const APP_NAME = "Spotlight Desktop";
// Smallest desktop-layout main window (sidebar + content + player bar). Fits a 1366x768 screen at 125% scaling.
// Keep in sync with SIZES.min in tests/ui-shots/scenarios.cjs. Small Display mode allows 320x300.
const MAIN_MIN_WIDTH = 860;
const MAIN_MIN_HEIGHT = 560;
const assetFolder = path.join(process.env.NODE_ENV === "development" ? path.join(app.getAppPath(), "src/assets") : process.resourcesPath);
const isDarwin = process.platform === "darwin";

let applicationExited = false;
let applicationQuitting = false;
const installedOnWindows = installedWindowsApp(app);
const repositoryUrl = SPOTLIGHT_REPOSITORY_URL;
const releasesUrl = `${repositoryUrl}/releases`;

// Match the AppUserModelID on the installed Squirrel shortcut for Windows notifications and SMTC.
if (installedOnWindows) {
  app.setAppUserModelId("com.squirrel.spotlight_desktop.spotlight-desktop");
}

let stateSaverInterval: NodeJS.Timeout | null = null;

//#region   Crash + Error reporting
crashReporter.start({ uploadToServer: false });

log.transports.console.format = "[{processType}][{level}]{text}";
log.transports.file.format = "[{y}-{m}-{d} {h}:{i}:{s}.{ms}][{processType}][{level}]{text}";
log.eventLogger.format = "Electron event {eventSource}#{eventName} observed";

const isSpamLogMessage = (data: unknown): boolean => typeof data === "string" && /third-party cookie will be blocked\./i.test(data);
log.hooks.push((message, transport) => {
  if (transport === log.transports.file && isSpamLogMessage(message.data[0])) return false;
  return {
    ...message,
    data: message.data.map(data => {
      const value = data instanceof Error ? (data.stack ?? data.message) : data;
      return typeof value === "string" ? redactDiagnosticURLs(value) : value;
    })
  };
});

// Logging is main-process only. The renderers never get a logging preload.
log.errorHandler.startCatching({
  showDialog: false,
  onError({ error, processType, versions }) {
    if (applicationExited) return;
    if (processType === "renderer") return;

    if (stateSaverInterval) clearInterval(stateSaverInterval);

    // This just ensures AggregateError sub errors is being unwrapped properly and logged
    if (error instanceof AggregateError) {
      log.error(error);
      for (const subError of error.errors) {
        log.error(subError);
      }
    } else {
      log.error(error);
    }

    let result = 1; // Default to Exit

    const dialogMessage = redactDiagnosticURLs(
      `Environment Details:\n    ${versions.app}\n    ${versions.electron}\n    ${versions.os}\n\n` +
        `Name: ${error.name}\nMessage: ${error.message}\nCause: ${error.cause ?? "Unknown"}\n\n` +
        `${error.stack}`
    );

    if (!app.isReady()) {
      dialog.showErrorBox(`${APP_NAME} Crashed`, `Application crashed before ready\n\n${dialogMessage}`);
    } else {
      const options = ["Copy to Clipboard and Exit", "Exit"];
      if (!app.isPackaged) {
        options.push("Copy to Clipboard and Continue", "Continue");
      }

      result = dialog.showMessageBoxSync({
        title: "Error",
        message: `${APP_NAME} Crashed`,
        detail: dialogMessage,
        type: "error",
        buttons: options
      });

      // Copy to Clipboard
      if (result === 0 || result === 2) {
        clipboard.writeText(`${APP_NAME} Crashed\n\n${dialogMessage}`);
      }
    }

    // Exit
    if (result === 0 || result === 1) {
      applicationExited = true;
      app.exit(1);
    }
  }
});
if (!app.isPackaged) log.eventLogger.startLogging();

Object.assign(console, log.functions);
//#endregion  Crash + Error reporting

log.info("Application launched");

// Enforce sandbox and context isolation on all app renderers.
configureRendererIsolation(app);
// The hidden engine window must start Connect playback without a user gesture.
configureEngineCommandLine(app);

// appMenu allows for some basic windows management, editMenu allow for copy and paste shortcuts on MacOS
const template: MenuItemConstructorOptions[] = [{ role: "appMenu", label: APP_NAME }, { role: "editMenu" }];
const builtMenu = isDarwin ? Menu.buildFromTemplate(template) : null; // null for performance https://www.electronjs.org/docs/latest/tutorial/performance#8-call-menusetapplicationmenunull-when-you-do-not-need-a-default-menu
Menu.setApplicationMenu(builtMenu);

const companionServer = new CompanionServer();
const customCss = new CustomCSS();
const discordPresence = new DiscordPresence();
const enhancements = new Enhancements();
const nowPlayingNotifications = new NowPlayingNotifications();
const mediaKeys = new MediaKeys();

let mainWindow: BrowserWindow = null;
let preCompactBounds: Electron.Rectangle | null = null;
let preCompactMaximized = false;
let settingsWindow: BrowserWindow = null;
let desktopRendererReported = false;
let tray: Tray = null;
let trayUpdateTimer: NodeJS.Timeout | null = null;
let trayKey = "";

enum CloseAction {
  MinimizeToTray,
  Quit,
  Cancel
}

// Single Instances Lock
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.exit(0);
} else {
  app.on("second-instance", (_, commandLine) => {
    const requests = linkRequestsFromArgv(commandLine);
    // Jump list tasks (spotlight://control/...) control playback in the background; only other launches show the window.
    const backgroundOnly = requests.length > 0 && requests.every(request => request.type === "control");
    if (mainWindow && !backgroundOnly) {
      mainWindow.show();
      if (mainWindow.isMinimized()) {
        mainWindow.restore();
      }
      mainWindow.focus();
    }

    queueLinks(requests);
  });
}

//#region   Links: spotlight:// deep links, Spotify URIs and open.spotify.com links on the command line
// spotlight://play/<uri|kind/id> plays, spotlight://open/<uri|kind/id> opens the album or playlist page,
// spotlight://control/<playPause|next|previous> is what the jump list sends. A Spotify URI or open.spotify.com link
// as an argument plays too. Spotlight never registers the spotify: protocol. Everything is validated by
// parseLinkRequest (isSpotifyUri-shaped ids only); playback requests wait until playback can take them.
const pendingLinks: LinkRequest[] = [];
const MAX_PENDING_LINKS = 5;
const LINK_PATIENCE_MS = 90_000;
let pendingLinksSince = 0;
let pendingOpenUri: string | null = null;
let rendererLinksReady = false;

function playbackAcceptsLinks(): boolean {
  const connect = memoryStore.get("connectStatus") as ConnectStatus | undefined;
  const engineStatus = memoryStore.get("engineStatus") as EngineStatus | undefined;
  if (connect?.state !== "signedIn") return false;
  return engineStatus?.state === "ready" || !!playerStateStore.getState().device;
}

function deliverOpenLink(uri: string): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  if (rendererLinksReady && !mainWindow.webContents.isDestroyed()) mainWindow.webContents.send("mainWindow:openLink", uri);
  else pendingOpenUri = uri;
}

function runLink(request: LinkRequest): void {
  if (request.type === "control") runCommand({ type: request.command });
  else if (request.type === "open") deliverOpenLink(request.uri);
  else runCommand({ type: "playUri", uri: request.uri });
}

function flushLinks(): void {
  if (!pendingLinks.length) return;
  if (Date.now() - pendingLinksSince > LINK_PATIENCE_MS) {
    log.warn("Dropped link requests that waited too long for playback");
    pendingLinks.length = 0;
    return;
  }
  // Opening a page needs only the window; playing and controlling need a device or a ready engine.
  const ready = playbackAcceptsLinks();
  for (let index = 0; index < pendingLinks.length;) {
    const request = pendingLinks[index];
    if (request.type === "open" || ready) {
      pendingLinks.splice(index, 1);
      runLink(request);
    } else index++;
  }
}

function queueLinks(requests: LinkRequest[]): void {
  if (!requests.length) return;
  log.info("Handling link request");
  if (!pendingLinks.length) pendingLinksSince = Date.now();
  for (const request of requests) if (pendingLinks.length < MAX_PENDING_LINKS) pendingLinks.push(request);
  flushLinks();
}

// Protocol handler (macOS open-url and the Windows protocol launch).
function handleProtocol(url: string) {
  const request = parseLinkRequest(url);
  if (request) queueLinks([request]);
  else if (typeof url === "string" && url.startsWith("spotlight://")) log.warn("Ignored malformed spotlight protocol request");
}
//#endregion

// Development and portable builds must never take over an installed protocol handler.
if (app.isPackaged && (process.platform !== "win32" || installedOnWindows) && !app.isDefaultProtocolClient("spotlight")) {
  app.setAsDefaultProtocolClient("spotlight", process.execPath);
}

// Create the in-memory store for state within the UI
const memoryStore = new MemoryStore<MemoryStoreSchema>();
expirePairing(memoryStore);
memoryStore.onStateChanged(state => {
  for (const window of [mainWindow, settingsWindow]) {
    if (window && !window.webContents.isDestroyed()) window.webContents.send("memoryStore:stateChanged", state);
  }
});
log.info("Created memory store");

const updates =
  !SPOTLIGHT_DISABLE_UPDATES && SPOTLIGHT_UPDATE_FEED_URL && installedOnWindows
    ? createUpdater(
        autoUpdater,
        SPOTLIGHT_UPDATE_FEED_URL,
        () => installedWindowsApp(app),
        process.argv.includes("--squirrel-firstrun"),
        (state, error) => {
          if (state === "error") log.warn("Application update failed", error);
          memoryStore.set("updateState", state);
        }
      )
    : null;
memoryStore.set("updateState", updates ? "idle" : "disabled");
if (updates) {
  autoUpdater.on("before-quit-for-update", () => {
    applicationQuitting = true;
  });
  setInterval(() => updates.check(), 15 * 60_000);
}

function getIconPath(icon: string) {
  return path.join(assetFolder, `${process.env.NODE_ENV === "development" ? "icons/" : ""}${icon}`);
}
function getControlsIconPath(icon: string) {
  return getIconPath(`${process.env.NODE_ENV === "development" ? "controls/" : ""}${icon}`);
}

function getMainWindowCloseAction(): CloseAction {
  if (store.get("general.hideToTrayOnClose") || isDarwin) return CloseAction.MinimizeToTray;

  const choice = dialog.showMessageBoxSync(mainWindow, {
    type: "question",
    buttons: ["Minimize to tray", "Quit", "Cancel"],
    title: `Close ${APP_NAME}?`,
    message: "Keep music and integrations running in the background?",
    defaultId: 0,
    cancelId: 2,
    noLink: true
  });
  return choice === 0 ? CloseAction.MinimizeToTray : choice === 1 ? CloseAction.Quit : CloseAction.Cancel;
}

function anyShortcutChanged(newState: Readonly<StoreSchema>, oldState: Readonly<StoreSchema>) {
  const current = newState.shortcuts;
  const previous = oldState.shortcuts;
  return (Object.keys(current) as Array<keyof StoreSchema["shortcuts"]>).some(key => current[key] !== previous[key]);
}

const defaultSettings: StoreSchema = {
  metadata: {
    version: 1
  },
  general: {
    disableHardwareAcceleration: false,
    hideToTrayOnClose: false,
    showNotificationOnSongChange: false,
    startOnBoot: false,
    startMinimized: false
  },
  appearance: {
    customCSSEnabled: false,
    customCSSPath: null,
    zoom: 100,
    trayIconStyle: TrayIconStyle.Auto,
    themePreset: ThemePreset.Midnight,
    compactMode: false,
    smallDisplayMode: false,
    artworkTint: true
  },
  playback: {
    continueWhereYouLeftOff: true,
    continueWhereYouLeftOffPaused: true,
    enableSpeakerFill: false,
    progressInTaskbar: false
  },
  engine: {
    enabled: true,
    deviceName: ENGINE_DEFAULT_DEVICE_NAME,
    autoActivate: true,
    volume: 100
  },
  audio: {
    outputDeviceId: null
  },
  connect: {
    clientId: "",
    refreshToken: null,
    preferredDeviceId: null,
    autoTransfer: true,
    launchOfficialApp: false
  },
  integrations: {
    companionServerEnabled: false,
    companionServerAuthTokens: null,
    companionServerCORSWildcardEnabled: false,
    discordPresenceEnabled: false,
    discordShowPlaybackButton: true,
    discordActivityDisplay: 1,
    discordClientId: "",
    discordShowPaused: false,
    nowPlayingExportEnabled: false,
    listenBrainzEnabled: false,
    listenBrainzToken: null,
    lastFmEnabled: false,
    lastFmSessionKey: null,
    lastFmUsername: null,
    lastFmApiKey: "",
    lastFmApiSecret: null,
    connectMediaKeysEnabled: false,
    pluginManagerEnabled: false,
    pluginPermissionGrants: {},
    localTelemetryEnabled: false
  },
  lyrics: {
    // Opt-in: lookups send the song's title, artist, album and length to lrclib.net.
    enabled: false
  },
  history: {
    enabled: true
  },
  sleepTimer: {
    fadeSeconds: 30
  },
  ambient: {
    idleMinutes: 10
  },
  shortcuts: {
    playPause: "",
    next: "",
    previous: "",
    toggleLike: "",
    volumeUp: "",
    volumeDown: "",
    volumeDelta: 10,
    shuffle: "",
    repeat: "",
    navigateBack: "",
    navigateForward: ""
  },
  state: {
    lastTrackUri: "",
    lastContextUri: "",
    lastProgressMs: 0,
    windowBounds: null,
    windowMaximized: false
  },
  developer: {
    enableDevTools: false
  }
};

// Create the persistent config store. This is a new application: there is no migration from
// another app's data (Spotlight uses its own profile folder). Add Conf migrations here once a released schema has to change.
// Conf merges defaults per top-level section, so the engine/audio sections reach existing profiles; leftovers from
// the removed web player (playback.mode, playback.audioOutputDeviceId, state.lastUrl) are ignored.
const store = new Conf<StoreSchema>({
  configName: "config",
  cwd: app.getPath("userData"),
  projectVersion: app.getVersion(),
  watch: true,
  // Without the cache every store.get() re-reads and re-parses config.json from disk, and several
  // run for each player state event. Cached values are frozen: copy before changing one.
  cache: true,
  defaults: defaultSettings,
  beforeEachMigration: (store, context) => {
    log.info(`Performing store migration from ${context.fromVersion} to ${context.toVersion}`);
  }
});
// Every feature area subscribes with store.onDidChange (one EventTarget "change" listener each); more than
// Node's default of 10 is expected, not a leak.
const storeEvents = (store as unknown as { events?: EventTarget }).events;
if (storeEvents) setMaxListeners(32, storeEvents);

//#region   Application context + playback
function senderIs(event: IpcEvent, kind: SenderKind): boolean {
  if (kind === "engine") return engine.isEngineSender(event);
  const owner = kind === "main" ? mainWindow : kind === "settings" ? settingsWindow : null;
  if (!owner || owner.webContents.isDestroyed() || event.sender !== owner.webContents) return false;
  const frame = event.senderFrame;
  return !!frame && frame === event.sender.mainFrame;
}

// Spotlight's built-in engine: the official Web Playback SDK in a hidden window (src/main/engine).
const engine = new EngineHost({
  store,
  memoryStore,
  account: getSpotifyAccount({ store, memoryStore }),
  preload: path.join(__dirname, `../renderer/engine/preload.cjs`),
  page: ALL_WINDOWS_VITE_DEV_SERVER_URL
    ? { url: ALL_WINDOWS_VITE_DEV_SERVER_URL + "/engine/index.html" }
    : { file: path.join(__dirname, `../renderer/engine/index.html`) },
  packaged: app.isPackaged,
  devTools: () => store.get("developer.enableDevTools") === true,
  isQuitting: () => applicationQuitting
});

const playback: PlaybackManager = new PlaybackManager({ store, memoryStore, engine });

const appContext: AppContext = {
  store,
  memoryStore,
  playback,
  engine,
  defaultSettings,
  getMainWindow: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),
  getSettingsWindow: () => (settingsWindow && !settingsWindow.isDestroyed() ? settingsWindow : null),
  senderIs
};

const smallDisplay = new SmallDisplayController(appContext);
//#endregion

store.onDidAnyChange(async (newState, oldState) => {
  // Setting start on boot in development tends to cause a blank electron executable to start on boot so let's never set that
  if (app.isPackaged && (process.platform !== "win32" || installedWindowsApp(app)) && newState.general.startOnBoot !== oldState.general.startOnBoot) {
    app.setLoginItemSettings({
      openAtLogin: newState.general.startOnBoot
    });
  }

  // General
  if (newState.general.showNotificationOnSongChange && !oldState.general.showNotificationOnSongChange) {
    nowPlayingNotifications.enable();
    log.info("Integration enabled: Now playing notifications");
  } else if (!newState.general.showNotificationOnSongChange && oldState.general.showNotificationOnSongChange) {
    nowPlayingNotifications.disable();
    log.info("Integration disabled: Now playing notifications");
  }

  if (newState.appearance.zoom !== oldState.appearance.zoom && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.setZoomFactor(newState.appearance.zoom / 100);
  }

  // Appearance
  if (newState.appearance.customCSSEnabled) {
    customCss.provide(store, mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null);
  }
  if (newState.appearance.customCSSEnabled && !oldState.appearance.customCSSEnabled) {
    customCss.enable();
    log.info("Integration enabled: Custom CSS");
  } else if (!newState.appearance.customCSSEnabled && oldState.appearance.customCSSEnabled) {
    customCss.disable();
    log.info("Integration disabled: Custom CSS");
  }
  if (oldState.appearance.trayIconStyle !== newState.appearance.trayIconStyle) setTrayIcon();
  if (
    mainWindow &&
    (newState.appearance.compactMode !== oldState.appearance.compactMode || newState.appearance.smallDisplayMode !== oldState.appearance.smallDisplayMode)
  ) {
    const small = newState.appearance.smallDisplayMode;
    const wasCompact = oldState.appearance.compactMode && !oldState.appearance.smallDisplayMode;
    if (newState.appearance.compactMode && !small) {
      preCompactBounds = mainWindow.getNormalBounds();
      preCompactMaximized = mainWindow.isMaximized();
      if (preCompactMaximized) mainWindow.unmaximize();
      mainWindow.setAlwaysOnTop(true, "floating");
      mainWindow.setMinimumSize(390, 145);
      mainWindow.setSize(430, 165, true);
    } else {
      mainWindow.setAlwaysOnTop(false);
      const area = screen.getDisplayMatching(mainWindow.getBounds()).workArea;
      mainWindow.setMinimumSize(Math.min(small ? 320 : MAIN_MIN_WIDTH, area.width), Math.min(small ? 300 : MAIN_MIN_HEIGHT, area.height));
      if (wasCompact && preCompactBounds) {
        mainWindow.setBounds(getVisibleWindowBounds(preCompactBounds), true);
        if (preCompactMaximized) mainWindow.maximize();
      }
      if (wasCompact) {
        preCompactBounds = null;
        preCompactMaximized = false;
      }
    }
  }

  // Integrations
  if (newState.integrations.companionServerEnabled) {
    companionServer.provide(store, memoryStore, playback);
  }
  if (newState.integrations.companionServerEnabled && !oldState.integrations.companionServerEnabled) {
    companionServer.enable();
    log.info("Integration enabled: Companion server");
  } else if (!newState.integrations.companionServerEnabled && oldState.integrations.companionServerEnabled) {
    companionServer.disable();
    log.info("Integration disabled: Companion server");

    memoryStore.set("companionServerAuthWindowEnabled", false);
  }

  if (
    newState.integrations.companionServerEnabled &&
    oldState.integrations.companionServerEnabled &&
    newState.integrations.companionServerCORSWildcardEnabled !== oldState.integrations.companionServerCORSWildcardEnabled
  ) {
    await companionServer.disable();
    if (store.get("integrations.companionServerEnabled")) await companionServer.enable();
  }

  if (newState.integrations.discordPresenceEnabled) {
    discordPresence.provide(
      memoryStore,
      newState.integrations.discordShowPlaybackButton ?? true,
      newState.integrations.discordActivityDisplay ?? 1,
      newState.integrations.discordClientId ?? "",
      newState.integrations.discordShowPaused ?? false
    );
  }
  if (newState.integrations.discordPresenceEnabled && !oldState.integrations.discordPresenceEnabled) {
    discordPresence.enable();
    log.info("Integration enabled: Discord presence");
  } else if (!newState.integrations.discordPresenceEnabled && oldState.integrations.discordPresenceEnabled) {
    discordPresence.disable();
    log.info("Integration disabled: Discord presence");
  }

  if (anyShortcutChanged(newState, oldState)) registerShortcuts();
});
log.info("Created electron store");
enhancements.provide(store);

if (store.get("general").disableHardwareAcceleration) {
  app.disableHardwareAcceleration();
}

if (store.get("playback").enableSpeakerFill) {
  app.commandLine.appendSwitch("try-supported-channel-layouts");
}

function saveState() {
  const currentState = store.get("state");
  const snapshot = playerStateStore.getState();
  const nextState = {
    ...currentState,
    lastTrackUri: snapshot.track?.uri ?? currentState.lastTrackUri,
    lastContextUri: snapshot.context?.uri ?? (snapshot.track ? "" : currentState.lastContextUri),
    lastProgressMs: snapshot.track ? Math.floor(currentProgressMs(snapshot)) : currentState.lastProgressMs
  };
  if (
    currentState.lastTrackUri === nextState.lastTrackUri &&
    currentState.lastContextUri === nextState.lastContextUri &&
    currentState.lastProgressMs === nextState.lastProgressMs
  )
    return;

  store.set("state", nextState);
}

// Automatic background state saving every 5 minutes
stateSaverInterval = setInterval(
  () => {
    saveState();
  },
  5 * 60 * 1000
);

function runCommand(command: PlayerCommand): void {
  void playback.execute(command);
}

function setupTaskbarFeatures() {
  const taskbarIcons =
    process.platform === "win32"
      ? {
          previous: nativeImage.createFromPath(getControlsIconPath("play-previous-button.png")),
          play: nativeImage.createFromPath(getControlsIconPath("play-button.png")),
          pause: nativeImage.createFromPath(getControlsIconPath("pause-button.png")),
          next: nativeImage.createFromPath(getControlsIconPath("play-next-button.png"))
        }
      : null;
  let lastThumbarState = "";

  const setThumbar = (flags: Electron.ThumbarButton["flags"], playing: boolean) => {
    mainWindow.setThumbarButtons([
      { tooltip: "Previous", icon: taskbarIcons.previous, flags, click: () => runCommand({ type: "previous" }) },
      { tooltip: "Play/Pause", icon: playing ? taskbarIcons.pause : taskbarIcons.play, flags, click: () => runCommand({ type: "playPause" }) },
      { tooltip: "Next", icon: taskbarIcons.next, flags, click: () => runCommand({ type: "next" }) }
    ]);
  };

  // Setup Taskbar Icons
  if (mainWindow && mainWindow.isVisible() && taskbarIcons) setThumbar(["disabled"], false);

  playerStateStore.addEventListener((state: PlayerSnapshot) => {
    const hasTrack = !!state.track;
    const isPlaying = state.state === PlaybackState.Playing;

    if (taskbarIcons) {
      const thumbarState = `${hasTrack}:${isPlaying}`;
      if (mainWindow && mainWindow.isVisible() && thumbarState !== lastThumbarState) {
        lastThumbarState = thumbarState;
        setThumbar(hasTrack ? [] : ["disabled"], isPlaying);
      }
    }

    if (mainWindow && store.get("playback.progressInTaskbar")) {
      const duration = state.track?.durationMs ?? 0;
      mainWindow.setProgressBar(hasTrack && duration > 0 ? currentProgressMs(state) / duration : -1, {
        mode: isPlaying ? "normal" : "paused"
      });
    }
  });

  store.onDidChange("playback", (newValue, oldValue) => {
    if (mainWindow && newValue.progressInTaskbar !== oldValue.progressInTaskbar && !newValue.progressInTaskbar) {
      mainWindow.setProgressBar(-1);
    }
  });
}

function trayIconFileName(style: TrayIconStyle) {
  if (process.platform === "win32") return "spotlight.ico";
  if (process.platform === "darwin") return "trayTemplate.png";

  let color: "white" | "black";
  if (style === TrayIconStyle.White) {
    color = "white";
  } else if (style === TrayIconStyle.Black) {
    color = "black";
  } else {
    color = nativeTheme.shouldUseDarkColors ? "white" : "black";
  }
  return `spotlight_${color}.png`;
}

function getTrayIconPath() {
  const style = store.get("appearance").trayIconStyle;
  const iconsDir = process.env.NODE_ENV === "development" ? path.join(app.getAppPath(), "src/assets/icons") : process.resourcesPath;
  return path.join(iconsDir, trayIconFileName(style));
}

function setTrayIcon() {
  tray.setImage(getTrayIconPath());
}

// Shortcut registration
function registerShortcuts() {
  const shortcuts = store.get("shortcuts");
  // Preserve registration order: the first successful binding owns a shared key.
  const bindings: ReadonlyArray<readonly [keyof StoreSchema["shortcuts"], keyof MemoryStoreSchema, PlayerCommand | "navigateBack" | "navigateForward"]> = [
    ["playPause", "shortcutsPlayPauseRegisterFailed", { type: "playPause" }],
    ["next", "shortcutsNextRegisterFailed", { type: "next" }],
    ["previous", "shortcutsPreviousRegisterFailed", { type: "previous" }],
    ["toggleLike", "shortcutsToggleLikeRegisterFailed", { type: "toggleLike" }],
    ["volumeUp", "shortcutsVolumeUpRegisterFailed", { type: "volumeUp" }],
    ["volumeDown", "shortcutsVolumeDownRegisterFailed", { type: "volumeDown" }],
    ["shuffle", "shortcutsShuffleRegisterFailed", { type: "toggleShuffle" }],
    ["repeat", "shortcutsRepeatRegisterFailed", { type: "cycleRepeat" }],
    ["navigateBack", "shortcutsNavigateBackRegisterFailed", "navigateBack"],
    ["navigateForward", "shortcutsNavigateForwardRegisterFailed", "navigateForward"]
  ];

  globalShortcut.unregisterAll();
  const claimed = new Set<string>();
  for (const [name, failureKey, command] of bindings) {
    const accelerator = shortcuts[name];
    let registered = false;
    if (typeof accelerator === "string" && accelerator && !claimed.has(accelerator)) {
      try {
        registered = globalShortcut.register(accelerator, () => {
          if (command === "navigateBack" || command === "navigateForward") {
            // Spotlight's own screens handle back/forward (main window preload onNavigate).
            sendMainWindowNavigation(command === "navigateBack" ? "back" : "forward");
          } else {
            runCommand(command);
          }
        });
        if (registered) claimed.add(accelerator);
      } catch {
        // Electron throws for malformed accelerators and returns false for unavailable ones.
      }
    }
    memoryStore.set(failureKey, Boolean(accelerator) && !registered);
    if (accelerator) log.info(`${registered ? "Registered" : "Failed to register"} shortcut: ${name}`);
  }
  // unregisterAll() above also removed the media keys for other Connect devices.
  mediaKeys.sync();
}

// Functions which call to mainWindow renderer
function sendMainWindowStateIpc() {
  if (mainWindow !== null) {
    mainWindow.webContents.send("mainWindow:stateChanged", {
      minimized: mainWindow.isMinimized(),
      maximized: mainWindow.isMaximized(),
      fullscreen: mainWindow.isFullScreen()
    });
  }
}

function sendMainWindowNavigation(direction: "back" | "forward") {
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) mainWindow.webContents.send("mainWindow:navigate", direction);
}

// Functions which call to settingsWindow renderer
function sendSettingsWindowStateIpc() {
  if (settingsWindow !== null) {
    settingsWindow.webContents.send("settingsWindow:stateChanged", {
      minimized: settingsWindow.isMinimized(),
      maximized: settingsWindow.isMaximized()
    });
  }
}

function openSpotifyLink(input: string) {
  const url = externalPlayerLink(input);
  if (url) void shell.openExternal(url).catch(() => log.warn("Could not open external link"));
}

const createOrShowSettingsWindow = (): void => {
  if (mainWindow === null) {
    return;
  }

  if (settingsWindow !== null) {
    showAuxiliaryWindow(settingsWindow);
    return;
  }

  const mainWindowBounds = mainWindow.getBounds();
  const { workArea } = screen.getDisplayMatching(mainWindowBounds);

  // Create the browser window.
  settingsWindow = new BrowserWindow({
    ...settingsWindowPlacement(mainWindowBounds, workArea),
    minimizable: true,
    maximizable: true,
    resizable: true,
    frame: false,
    show: false,
    icon: getIconPath("spotlight.png"),
    parent: mainWindow,
    modal: !isDarwin,
    titleBarStyle: "hidden",
    titleBarOverlay: {
      color: "#000000",
      symbolColor: "#BBBBBB",
      height: 36
    },
    webPreferences: {
      ...isolatedRendererPreferences,
      preload: path.join(__dirname, `../renderer/windows/settings/preload.cjs`),
      devTools: store.get("developer.enableDevTools")
    }
  });

  // Attach events to settings window
  settingsWindow.on("maximize", sendSettingsWindowStateIpc);
  settingsWindow.on("unmaximize", sendSettingsWindowStateIpc);
  settingsWindow.on("minimize", sendSettingsWindowStateIpc);
  settingsWindow.on("restore", sendSettingsWindowStateIpc);

  settingsWindow.once("closed", () => {
    settingsWindow = null;
  });

  settingsWindow.webContents.setWindowOpenHandler(() => {
    return {
      action: "deny"
    };
  });

  denyNavigation(settingsWindow.webContents);

  settingsWindow.on("ready-to-show", () => {
    settingsWindow.show();
    // Open the DevTools.
    if (store.get("developer.enableDevTools")) {
      settingsWindow.webContents.openDevTools({
        mode: "detach"
      });
    }
  });
  // X11 can finish loading without emitting a first-paint ready-to-show event.
  const window = settingsWindow;
  window.webContents.once("did-finish-load", () => {
    if (!window.isDestroyed() && !window.isVisible()) showAuxiliaryWindow(window);
  });

  // and load the index.html of the app.
  if (ALL_WINDOWS_VITE_DEV_SERVER_URL) settingsWindow.loadURL(ALL_WINDOWS_VITE_DEV_SERVER_URL + "/windows/settings/index.html");
  else settingsWindow.loadFile(path.join(__dirname, `../renderer/windows/settings/index.html`));
};

/** No window navigates away from its page (a dropped file, a link, a redirect): the dev server's own origin is the only exception. */
function denyNavigation(contents: Electron.WebContents): void {
  const guard = (event: Electron.Event & { url: string }) => {
    if (!isAllowedNavigation(event.url, ALL_WINDOWS_VITE_DEV_SERVER_URL, app.isPackaged)) event.preventDefault();
  };
  contents.on("will-navigate", guard);
  contents.on("will-redirect", guard);
  contents.on("will-attach-webview", event => event.preventDefault());
}

function saveWindowState(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const compact = store.get("appearance.compactMode") === true && store.get("appearance.smallDisplayMode") !== true;
  const { bounds, maximized } = windowStateToPersist({
    compact,
    preCompactBounds,
    preCompactMaximized,
    normalBounds: mainWindow.getNormalBounds(),
    maximized: mainWindow.isMaximized()
  });
  if (bounds) store.set("state.windowBounds", bounds);
  store.set("state.windowMaximized", maximized);
}

let windowStateTimer: NodeJS.Timeout | null = null;
/** Resizing and moving fire many events: save the bounds once the window settles, so a crash does not lose the layout. */
function scheduleWindowStateSave(): void {
  if (windowStateTimer) clearTimeout(windowStateTimer);
  windowStateTimer = setTimeout(() => {
    windowStateTimer = null;
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMinimized() || mainWindow.isFullScreen()) return;
    saveWindowState();
  }, 800);
}

/** Live progress only matters while the window can be seen: tell the provider so it can poll less when hidden or minimized. */
function updatePollingVisibility(): void {
  playback.setPollingVisibility(!!mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized());
}

function getVisibleWindowBounds(bounds: Electron.Rectangle | null): Electron.Rectangle {
  return visibleWindowBounds(
    bounds,
    [screen.getPrimaryDisplay().workArea, ...screen.getAllDisplays().map(display => display.workArea)],
    store.get("appearance.smallDisplayMode") ? { width: 320, height: 300 } : undefined
  );
}

function handleMainWindowInput(event: Electron.Event, input: Electron.Input): void {
  if (!mainWindow || mainWindow.isDestroyed() || input.type !== "keyDown" || input.isAutoRepeat) return;
  if (isCloseWindowShortcut(input, isDarwin)) {
    event.preventDefault();
    mainWindow.close();
  } else if (input.key === "F11") {
    event.preventDefault();
    mainWindow.setFullScreen(!mainWindow.isFullScreen());
  } else if (input.key === "Escape" && store.get("appearance.smallDisplayMode") && mainWindow.isFullScreen()) {
    event.preventDefault();
    mainWindow.setFullScreen(false);
  }
}

const createMainWindow = (): void => {
  desktopRendererReported = false;
  smallDisplay.resetWindow();
  rendererLinksReady = false;
  // Create the browser window.
  const windowBounds = getVisibleWindowBounds(store.get("state").windowBounds);
  mainWindow = new BrowserWindow({
    ...windowBounds,
    minWidth: Math.min(store.get("appearance.smallDisplayMode") ? 320 : MAIN_MIN_WIDTH, windowBounds.width),
    minHeight: Math.min(store.get("appearance.smallDisplayMode") ? 300 : MAIN_MIN_HEIGHT, windowBounds.height),
    frame: false,
    backgroundColor: "#0b0b10",
    show: false,
    icon: getIconPath("spotlight.png"),
    title: APP_NAME,
    titleBarStyle: "hidden",
    titleBarOverlay: {
      color: "#000000",
      symbolColor: "#BBBBBB",
      height: 36
    },
    webPreferences: {
      ...isolatedRendererPreferences,
      preload: path.join(__dirname, `../renderer/windows/main/preload.cjs`),
      devTools: store.get("developer.enableDevTools")
    }
  });
  const windowMaximized = store.get("state").windowMaximized;
  // Even though bounds are set when creating the main window we set the bounds again to fix scaling issues. This is classified as an upstream chromium bug.
  if (windowBounds) {
    mainWindow.setBounds(windowBounds);
  }
  if (windowMaximized) {
    mainWindow.maximize();
  }

  // Attach events to main window
  mainWindow.on("enter-full-screen", sendMainWindowStateIpc);
  mainWindow.on("leave-full-screen", sendMainWindowStateIpc);
  mainWindow.on("maximize", sendMainWindowStateIpc);
  mainWindow.on("unmaximize", sendMainWindowStateIpc);
  mainWindow.on("minimize", sendMainWindowStateIpc);
  mainWindow.on("restore", sendMainWindowStateIpc);
  mainWindow.on("close", event => {
    if (!applicationQuitting) {
      const action = getMainWindowCloseAction();
      if (action !== CloseAction.Quit) event.preventDefault();
      if (action === CloseAction.MinimizeToTray) mainWindow.hide();
      if (action === CloseAction.Quit) {
        event.preventDefault();
        app.quit();
      }
    }

    saveWindowState();
  });
  mainWindow.on("resize", scheduleWindowStateSave);
  mainWindow.on("move", scheduleWindowStateSave);
  mainWindow.on("show", updatePollingVisibility);
  mainWindow.on("hide", updatePollingVisibility);
  mainWindow.on("minimize", updatePollingVisibility);
  mainWindow.on("restore", updatePollingVisibility);

  mainWindow.once("closed", () => {
    mainWindow = null;
    customCss.provide(store, null);
  });

  mainWindow.webContents.setWindowOpenHandler(() => {
    return {
      action: "deny"
    };
  });

  denyNavigation(mainWindow.webContents);

  mainWindow.webContents.on("before-input-event", handleMainWindowInput);
  const startupWindow = mainWindow;
  let startupErrorShown = false;
  let startupPresented = false;
  const startupTimeout = setTimeout(() => showStartupFailure("Desktop page did not finish loading"), 15_000);
  startupWindow.once("closed", () => clearTimeout(startupTimeout));
  function showStartupFailure(reason: string): void {
    if (applicationQuitting || startupErrorShown || startupWindow.isDestroyed()) return;
    startupErrorShown = true;
    clearTimeout(startupTimeout);
    log.error("Desktop interface failed", reason);
    void dialog
      .showMessageBox(startupWindow, {
        type: "error",
        title: `${APP_NAME} couldn’t open`,
        message: "The desktop interface stopped responding.",
        detail: `Try restarting ${APP_NAME}. Your account and settings have not been reset.`,
        buttons: ["Restart", "Quit"],
        defaultId: 0,
        cancelId: 1
      })
      .then(({ response }) => {
        if (applicationQuitting) return;
        if (response === 0) app.relaunch();
        app.quit();
      });
  }
  mainWindow.webContents.on("render-process-gone", (_event, details) => showStartupFailure(`${details.reason} (${details.exitCode})`));
  function presentMainWindow(): void {
    if (startupPresented || startupErrorShown || startupWindow.isDestroyed()) return;
    startupPresented = true;
    if (store.get("appearance.compactMode") && !store.get("appearance.smallDisplayMode")) {
      preCompactBounds = mainWindow.getNormalBounds();
      preCompactMaximized = mainWindow.isMaximized();
      if (preCompactMaximized) mainWindow.unmaximize();
      mainWindow.setAlwaysOnTop(true, "floating");
      mainWindow.setMinimumSize(390, 145);
      mainWindow.setSize(430, 165);
    }
    if (store.get("general.startMinimized")) {
      mainWindow.minimize();
    } else {
      mainWindow.show();
    }
    // Open the DevTools.
    if (store.get("developer.enableDevTools")) {
      mainWindow.webContents.openDevTools({
        mode: "detach"
      });
    }
  }
  mainWindow.once("ready-to-show", presentMainWindow);
  const zoom = store.get("appearance.zoom");
  if (zoom && zoom !== 100) mainWindow.webContents.setZoomFactor(zoom / 100);
  customCss.provide(store, mainWindow.webContents);
  mainWindow.webContents.on("did-finish-load", () => {
    clearTimeout(startupTimeout);
    // Inserted CSS does not survive a reload.
    if (store.get("appearance.customCSSEnabled")) customCss.updateCSS();
    smallDisplay.sendPresentation();
    smallDisplay.publishState(true);
    presentMainWindow();
  });

  // and load the index.html of the app.
  const load = ALL_WINDOWS_VITE_DEV_SERVER_URL
    ? mainWindow.loadURL(ALL_WINDOWS_VITE_DEV_SERVER_URL + "/windows/main/index.html")
    : mainWindow.loadFile(path.join(__dirname, `../renderer/windows/main/index.html`));
  void load.catch(error => showStartupFailure(String(error)));
};

//#region   Foundation-owned IPC: windows, app
function registerWindowIpc(): void {
  ipcMain.on("mainWindow:minimize", event => {
    if (mainWindow !== null && senderIs(event, "main")) mainWindow.minimize();
  });

  ipcMain.on("mainWindow:maximize", event => {
    if (mainWindow !== null && senderIs(event, "main")) mainWindow.maximize();
  });

  ipcMain.on("mainWindow:restore", event => {
    if (mainWindow !== null && senderIs(event, "main")) mainWindow.restore();
  });

  ipcMain.on("mainWindow:close", event => {
    if (mainWindow === null || !senderIs(event, "main")) return;
    const action = getMainWindowCloseAction();
    if (action === CloseAction.MinimizeToTray) mainWindow.hide();
    if (action === CloseAction.Quit) app.quit();
  });

  ipcMain.on("mainWindow:requestWindowState", event => {
    if (!senderIs(event, "main")) return;
    if (!desktopRendererReported) {
      desktopRendererReported = true;
      log.info("Desktop interface ready");
    }
    sendMainWindowStateIpc();
  });

  ipcMain.on("settingsWindow:open", event => {
    if (!senderIs(event, "main")) return;
    createOrShowSettingsWindow();
  });

  ipcMain.on("settingsWindow:minimize", event => {
    if (settingsWindow !== null && senderIs(event, "settings")) settingsWindow.minimize();
  });

  ipcMain.on("settingsWindow:maximize", event => {
    if (settingsWindow !== null && senderIs(event, "settings")) settingsWindow.maximize();
  });

  ipcMain.on("settingsWindow:restore", event => {
    if (settingsWindow !== null && senderIs(event, "settings")) settingsWindow.restore();
  });

  ipcMain.on("settingsWindow:close", event => {
    if (settingsWindow !== null && senderIs(event, "settings")) settingsWindow.close();
  });

  ipcMain.on("settingsWindow:restartapplication", event => {
    if (!senderIs(event, "settings")) return;
    app.relaunch();
    app.quit();
  });
}

function registerAppIpc(): void {
  // Links (copy link, open on open.spotify.com, links handed to Spotlight). Only the main window, only Spotify URIs.
  ipcMain.handle("link:copy", (event, uri: unknown) => {
    if (!senderIs(event, "main") || !isSpotifyUri(uri)) return false;
    const link = spotifyWebLink(uri);
    if (!link) return false;
    clipboard.writeText(link);
    return true;
  });

  ipcMain.handle("link:openInSpotify", (event, uri: unknown) => {
    if (!senderIs(event, "main") || !isSpotifyUri(uri)) return false;
    const link = spotifyWebLink(uri);
    if (!link) return false;
    openSpotifyLink(link);
    return true;
  });

  // The renderer calls this once when it can show a page; a link that arrived earlier (cold start) is returned here.
  ipcMain.handle("link:takePending", event => {
    if (!senderIs(event, "main")) return null;
    rendererLinksReady = true;
    const uri = pendingOpenUri;
    pendingOpenUri = null;
    return uri;
  });

  ipcMain.on("mainWindow:openCurrentSongInBrowser", event => {
    if (!senderIs(event, "main")) return;
    const uri = playerStateStore.getState().track?.uri;
    const link = uri ? spotifyWebLink(uri) : null;
    if (link) openSpotifyLink(link);
  });

  ipcMain.handle("app:getVersion", event => {
    if (!senderIs(event, "settings")) return;
    return app.getVersion();
  });

  ipcMain.on("app:openRepository", event => {
    if (!senderIs(event, "settings")) return;
    void shell.openExternal(repositoryUrl).catch(() => log.warn("Could not open repository"));
  });

  ipcMain.on("app:openReleases", event => {
    if (!senderIs(event, "settings")) return;
    void shell.openExternal(releasesUrl).catch(() => log.warn("Could not open releases"));
  });

  ipcMain.on("app:checkForUpdates", event => {
    if (!senderIs(event, "settings")) return;
    updates?.check();
  });

  ipcMain.on("app:restartApplicationForUpdate", event => {
    if (!senderIs(event, "main") && !senderIs(event, "settings")) return;
    updates?.restart();
  });
}
//#endregion

function trayMenu(state: PlayerSnapshot): Electron.Menu {
  const hasTrack = !!state.track;
  const playing = state.state === PlaybackState.Playing;
  const liked = state.track?.liked === true;
  return Menu.buildFromTemplate([
    { label: nowPlayingText(state.track, APP_NAME), type: "normal", enabled: false },
    { type: "separator" },
    {
      label: "Show/Hide Window",
      type: "normal",
      click: () => {
        if (mainWindow) {
          if (mainWindow.isVisible()) {
            mainWindow.hide();
          } else {
            mainWindow.show();
          }
        }
      }
    },
    { label: playing ? "Pause" : "Play", type: "normal", click: () => runCommand({ type: "playPause" }) },
    { label: "Previous", type: "normal", click: () => runCommand({ type: "previous" }) },
    { label: "Next", type: "normal", click: () => runCommand({ type: "next" }) },
    { type: "separator" },
    {
      label: liked ? "Remove from Liked Songs" : "Save to Liked Songs",
      type: "normal",
      enabled: hasTrack,
      click: () => runCommand({ type: "toggleLike" })
    },
    { label: "Shuffle", type: "checkbox", checked: state.shuffle === true, click: () => runCommand({ type: "toggleShuffle" }) },
    { label: "Repeat", type: "checkbox", checked: state.repeat !== RepeatMode.Off, click: () => runCommand({ type: "cycleRepeat" }) },
    { type: "separator" },
    {
      label: "Quit",
      type: "normal",
      click: () => {
        app.quit();
      }
    }
  ]);
}

/** Rebuilds the tray menu and tooltip when something they show changed (not on every progress tick). */
function updateTray(state: PlayerSnapshot = playerStateStore.getState()): void {
  if (!tray || tray.isDestroyed()) return;
  const key = [state.track?.uri, state.track?.title, state.track?.liked, state.state === PlaybackState.Playing, state.shuffle, state.repeat].join("|");
  if (key === trayKey) return;
  trayKey = key;
  tray.setToolTip(nowPlayingText(state.track, APP_NAME, 120));
  tray.setContextMenu(trayMenu(state));
}

function scheduleTrayUpdate(state: PlayerSnapshot): void {
  if (trayUpdateTimer) return;
  trayUpdateTimer = setTimeout(() => {
    trayUpdateTimer = null;
    updateTray(playerStateStore.getState() ?? state);
  }, 250);
}

function createTray(): void {
  tray = new Tray(getTrayIconPath());
  updateTray();
  playerStateStore.addEventListener(state => scheduleTrayUpdate(playerStateStore.getState() ?? state));
  tray.on("click", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) {
        mainWindow.restore();
      } else {
        mainWindow.show();
      }
    }
  });
}

/** Windows jump list: Play/Pause, Next and Previous from the taskbar icon, sent to the running instance as spotlight://control links. */
function setupJumpList(): void {
  if (process.platform !== "win32" || !app.isPackaged) return;
  const task = (command: string, title: string, description: string): Electron.Task => ({
    program: process.execPath,
    arguments: `spotlight://control/${command}`,
    iconPath: process.execPath,
    iconIndex: 0,
    title,
    description
  });
  try {
    app.setUserTasks([
      task("playPause", "Play/Pause", "Play or pause the music"),
      task("next", "Next", "Skip to the next song"),
      task("previous", "Previous", "Go back to the previous song")
    ]);
  } catch {
    log.warn("Could not set the jump list");
  }
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.on("ready", async () => {
  log.info("Application ready");

  memoryStore.set("safeStorageAvailable", safeStorage.isEncryptionAvailable());

  // IPC. Each register* function lives in a file owned by one feature area (see docs/ARCHITECTURE.md).
  registerWindowIpc();
  registerAppIpc();
  registerEngineIpc(appContext);
  registerSettingsIpc(appContext);
  registerPlaybackIpc(appContext);
  registerConnectIpc(appContext);
  registerIntegrationsIpc(appContext);
  registerLyricsIpc(appContext);
  registerHistoryIpc(appContext);
  registerSleepTimerIpc(appContext);
  registerPlaylistToolsIpc(appContext);
  registerDiagnostics(appContext);
  smallDisplay.register();
  log.info("Setup IPC handlers");

  // Windows load only Spotlight's own pages: nothing asks for camera, microphone, location, notifications and so on.
  // (The engine window has its own session with its own list, see src/main/engine/session.ts.)
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback) => callback(isPermissionAllowed(permission)));
  session.defaultSession.setPermissionCheckHandler((_contents, permission) => isPermissionAllowed(permission));

  // Register global shortcuts
  registerShortcuts();

  createTray();
  log.info("Created tray icon");

  createMainWindow();
  log.info("Created main window");

  // Update checks are independent of the player. Never hold the player behind network or release-feed latency.
  updates?.check();

  // Playback: the built-in engine registers itself as a Connect device once Widevine is ready and the account
  // has the engine scopes; the provider controls whichever device is active (the engine by default).
  engine.start();
  await playback.start();

  // Setup taskbar features
  setupTaskbarFeatures();
  setupJumpList();
  log.info("Setup taskbar features");

  // Links on the command line (cold start) wait until playback can take them.
  queueLinks(linkRequestsFromArgv(process.argv));
  playerStateStore.addEventListener(() => flushLinks());
  memoryStore.onStateChanged(() => flushLinks());
  updatePollingVisibility();

  // Integrations setup
  log.info("Starting enabled integrations");

  mediaKeys.provide(store, playback);
  mediaKeys.enable();

  if (store.get("general").showNotificationOnSongChange) {
    nowPlayingNotifications.enable();
    log.info("Integration enabled: Now playing notifications");
  }

  if (store.get("appearance").customCSSEnabled) {
    customCss.provide(store, mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null);
    customCss.enable();
    log.info("Integration enabled: Custom CSS");
  }

  if (store.get("integrations").companionServerEnabled) {
    companionServer.provide(store, memoryStore, playback);
    companionServer.enable();
    log.info("Integration enabled: Companion server");
  }

  if (store.get("integrations").discordPresenceEnabled) {
    discordPresence.provide(
      memoryStore,
      store.get("integrations.discordShowPlaybackButton") ?? true,
      store.get("integrations.discordActivityDisplay") ?? 1,
      store.get("integrations.discordClientId") ?? "",
      store.get("integrations.discordShowPaused") ?? false
    );
    discordPresence.enable();
    log.info("Integration enabled: Discord presence");
  }

  nativeTheme.on("updated", setTrayIcon);
});

let quitVolumeRestored = false;
app.on("before-quit", event => {
  // A sleep timer fade (or its pending restore) lowered the volume: put it back before exiting,
  // otherwise the Web API request is dropped when the process ends.
  if (!quitVolumeRestored) {
    quitVolumeRestored = true;
    const provider = playback.provider;
    const restore = provider ? getSleepTimer()?.releaseProvider(provider.id, command => provider.execute(command)) : null;
    if (restore) {
      event.preventDefault();
      log.info("Restoring the volume lowered by the sleep timer before quitting");
      const timeout = new Promise<void>(resolve => setTimeout(resolve, 2500));
      void Promise.race([restore, timeout]).finally(() => app.quit());
      return;
    }
  }
  log.info("Application quitting\n\n");
  applicationQuitting = true;
  saveState();
  // Write the play in progress to the listening history and stop a running sleep timer (restores the volume).
  try {
    getHistoryService()?.flushSync();
  } catch (error) {
    log.warn("Listening history could not be saved", error);
  }
  getSleepTimer()?.dispose();
  void playback.stop().catch(error => log.warn("Playback provider failed to stop", error));
  void engine.stop().catch(error => log.warn("Engine failed to stop", error));
});

app.on("open-url", (_, url) => {
  handleProtocol(url);
});

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on("window-all-closed", () => {
  if (!isDarwin) {
    app.quit();
  }
});

app.on("activate", () => {
  // On OS X it's common to re-create a window in the app when the
  // dock icon is clicked and there are no other windows open.
  // The hidden engine window counts as a window, so check for the main window itself.
  if (!mainWindow) createMainWindow();
});
