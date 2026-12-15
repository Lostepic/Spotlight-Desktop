import {
  app,
  autoUpdater,
  BrowserWindow,
  clipboard,
  components,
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
  Tray,
  WebContentsView
} from "electron";
import Conf from "conf";
import log from "electron-log";
import path from "path";
import { setMaxListeners } from "events";
import { installedWindowsApp } from "./windows-install";
import { createUpdater } from "./updates";
import { externalPlayerLink, isPlayerPage, PLAYER_HOME_URL, playerNavigation, playerViewSettings, redactDiagnosticURLs, spotifyWebLink } from "./music-access";

import MemoryStore, { expirePairing } from "./memory-store";
import playerStateStore from "./player-state-store";
import { PlaybackManager } from "./playback";
import { configurePlayerSession, playerPartition } from "./playback/web-session";
import { MemoryStoreSchema, StoreSchema, ThemePreset, TrayIconStyle } from "../shared/store/schema";
import { currentProgressMs, isSpotifyUri, PlaybackState, PlayerCommand, PlayerSnapshot } from "../shared/playback";

import CompanionServer from "./integrations/companion-server";
import CustomCSS from "./integrations/custom-css";
import DiscordPresence from "./integrations/discord-presence";
import NowPlayingNotifications from "./integrations/notifications";
import Enhancements from "./integrations/enhancements";
import MediaKeys from "./integrations/media-keys";
import { SMALL_DISPLAY_SEARCH_HEIGHT, SMALL_DISPLAY_TABS_HEIGHT } from "../shared/small-display";
import { SmallDisplayController } from "./small-display";
import { configureRendererIsolation, isolatedRendererPreferences } from "./renderer-isolation";
import { isCloseWindowShortcut, settingsWindowPlacement, showAuxiliaryWindow, visibleWindowBounds } from "./window-behavior";
import type { AppContext, IpcEvent, SenderKind } from "./app-context";
import { registerPlaybackIpc } from "./ipc/playback-ipc";
import { registerSettingsIpc } from "./ipc/settings-ipc";
import { registerIntegrationsIpc } from "./ipc/integrations-ipc";
import { registerConnectIpc } from "./ipc/connect-ipc";
import { registerLyricsIpc } from "./lyrics";
import { getHistoryService, registerHistoryIpc } from "./history";
import { getSleepTimer, registerSleepTimerIpc } from "./sleep-timer";
import { registerPlaylistToolsIpc } from "./playlist-tools";
import { isPaletteShortcut } from "../shared/palette";

// Set by Forge's Vite plugin during development.
declare const ALL_WINDOWS_VITE_DEV_SERVER_URL: string;

declare const SPOTLIGHT_DISABLE_UPDATES: boolean;
/** Squirrel.Windows feed. Empty until a release host exists, which disables the updater. */
declare const SPOTLIGHT_UPDATE_FEED_URL: string;
declare const SPOTLIGHT_REPOSITORY_URL: string;

const APP_NAME = "Spotlight Desktop";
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

// Logging is main-process only. Do not install a logging preload in remote sessions.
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
let settingsWindow: BrowserWindow = null;
let playerView: WebContentsView = null;
let desktopRendererReported = false;
let playerRecoveryTimer: ReturnType<typeof setTimeout> | null = null;
let playerRecentCrashes: number[] = [];
let widevineReady: Promise<void> | null = null;
let tray: Tray = null;
let trayContextMenu = null;

enum CloseAction {
  MinimizeToTray,
  Quit,
  Cancel
}

// These variables tend to be changed often so we store it in memory and write on close (less disk usage)
let lastUrl = "";

let playerViewLoadTimeout: NodeJS.Timeout | null = null;
let playerViewBoundsUpdateScheduled = false;
let playerViewAttached = false;
/** Full-window overlays (command palette, ambient mode) open in the main window; the player view is hidden while > 0. */
let mainOverlayCount = 0;
/**
 * Web desktop layout reported by the main window: the left navigation rail and an optional right-hand panel
 * (lyrics) are drawn by the main renderer, so the player view is inset by them. `hidden` while a Spotlight
 * panel (Stats, Lyrics full view) replaces the web player.
 */
let webLayout = { left: 0, right: 0, hidden: false };

// Single Instances Lock
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.exit(0);
} else {
  app.on("second-instance", (_, commandLine) => {
    if (mainWindow) {
      mainWindow.show();
      if (mainWindow.isMinimized()) {
        mainWindow.restore();
      }
      mainWindow.focus();
    }

    handleProtocol(commandLine[commandLine.length - 1]);
  });
}

// Protocol handler: spotlight://play/spotify:track:<id> or spotlight://play/track/<id>
function handleProtocol(url: string) {
  if (typeof url !== "string" || !url.startsWith("spotlight://")) return;

  try {
    const protocolUrl = new URL(url);
    if (protocolUrl.protocol !== "spotlight:" || protocolUrl.hostname !== "play") return;
    const parts = protocolUrl.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    const uri = parts.length === 1 ? parts[0] : parts.length === 2 ? `spotify:${parts[0]}:${parts[1]}` : "";
    if (!isSpotifyUri(uri)) return;

    log.info("Handling play protocol request");
    void playback.execute({ type: "playUri", uri });
  } catch {
    log.warn("Ignored malformed spotlight protocol request");
  }
}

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
    mode: "web",
    continueWhereYouLeftOff: true,
    continueWhereYouLeftOffPaused: true,
    enableSpeakerFill: false,
    progressInTaskbar: false,
    audioOutputDeviceId: null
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
    lastUrl: PLAYER_HOME_URL,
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
// YTMDesktop data (it uses its own profile folder). Add Conf migrations here once a released schema has to change.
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
lastUrl = store.get("state").lastUrl;

//#region   Application context + playback
function senderIs(event: IpcEvent, kind: SenderKind): boolean {
  const owner = kind === "main" ? mainWindow : kind === "settings" ? settingsWindow : playerView;
  if (!owner || owner.webContents.isDestroyed() || event.sender !== owner.webContents) return false;
  const frame = event.senderFrame;
  if (!frame || frame !== event.sender.mainFrame) return false;
  return kind !== "playerView" || isPlayerPage(frame.url);
}

const playback: PlaybackManager = new PlaybackManager({
  store,
  memoryStore,
  getPlayerView: () => (playerView && !playerView.webContents.isDestroyed() ? playerView : null),
  isPlayerViewSender: event => senderIs(event, "playerView")
});

const appContext: AppContext = {
  store,
  memoryStore,
  playback,
  defaultSettings,
  getMainWindow: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),
  getSettingsWindow: () => (settingsWindow && !settingsWindow.isDestroyed() ? settingsWindow : null),
  getPlayerView: () => (playerView && !playerView.webContents.isDestroyed() ? playerView : null),
  senderIs,
  scheduleLayout: () => schedulePlayerViewBoundsUpdate()
};

const smallDisplay = new SmallDisplayController(appContext);
//#endregion

store.onDidAnyChange(async (newState, oldState) => {
  if (playerView && !playerView.webContents.isDestroyed() && isPlayerPage(playerView.webContents.getURL())) {
    playerView.webContents.send("settings:stateChanged", playerViewSettings(newState), playerViewSettings(oldState));
  }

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

  if (newState.appearance.zoom !== oldState.appearance.zoom) {
    if (playerView) {
      playerView.webContents.setZoomFactor(newState.appearance.zoom / 100);
      log.info("Integration update: Zoom Factor");
    }
  }

  // Appearance
  if (newState.appearance.customCSSEnabled) {
    customCss.provide(store, playerView);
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
      mainWindow.setAlwaysOnTop(true, "floating");
      mainWindow.setMinimumSize(390, 145);
      mainWindow.setSize(430, 165, true);
    } else {
      mainWindow.setAlwaysOnTop(false);
      const area = screen.getDisplayMatching(mainWindow.getBounds()).workArea;
      mainWindow.setMinimumSize(Math.min(small ? 320 : 720, area.width), Math.min(small ? 300 : 500, area.height));
      if (wasCompact && preCompactBounds) mainWindow.setBounds(getVisibleWindowBounds(preCompactBounds), true);
    }
    schedulePlayerViewBoundsUpdate();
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
    lastUrl,
    lastTrackUri: snapshot.track?.uri ?? currentState.lastTrackUri,
    lastContextUri: snapshot.context?.uri ?? (snapshot.track ? "" : currentState.lastContextUri),
    lastProgressMs: snapshot.track ? Math.floor(currentProgressMs(snapshot)) : currentState.lastProgressMs
  };
  if (
    currentState.lastUrl === nextState.lastUrl &&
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
            // The renderer can be replaced or redirected to a sign-in page between keystrokes.
            const contents = playerView?.webContents;
            if (!contents || contents.isDestroyed() || !isPlayerPage(contents.getURL())) return;
            const history = contents.navigationHistory;
            if (command === "navigateBack" && history.canGoBack()) history.goBack();
            if (command === "navigateForward" && history.canGoForward()) history.goForward();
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
  // unregisterAll() above also removed the Connect mode media keys.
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

// Functions with call to the player view
function playerViewNavigated() {
  if (playerView !== null) {
    const url = playerView.webContents.getURL();
    if (isPlayerPage(url)) lastUrl = url;
  }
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

function openExternalFromPlayerView(input: string) {
  const url = externalPlayerLink(input);
  if (url) void shell.openExternal(url).catch(() => log.warn("Could not open external link"));
}

function loadPlayerPage(input: string): void {
  const contents = playerView?.webContents;
  const target = playerNavigation(input, contents?.getURL());
  if (!contents || contents.isDestroyed() || !target) return;
  // did-fail-load reports the failure to the UI. A rejected navigation can also
  // include the full URL, so never propagate the raw error to the crash handler.
  void contents.loadURL(target.href).catch(error => {
    if (contents === playerView?.webContents && error?.errno !== -3) log.warn("Could not load the Spotify web player");
  });
}

function clearPlayerLoadTimeout(): void {
  if (playerViewLoadTimeout) clearTimeout(playerViewLoadTimeout);
  playerViewLoadTimeout = null;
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

  settingsWindow.webContents.on("will-navigate", event => {
    if (
      !app.isPackaged &&
      ALL_WINDOWS_VITE_DEV_SERVER_URL &&
      URL.canParse(event.url) &&
      new URL(event.url).origin === new URL(ALL_WINDOWS_VITE_DEV_SERVER_URL).origin
    )
      return;

    event.preventDefault();
  });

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

//#region   Widevine (castlabs ECS)
/**
 * Waits for the Widevine CDM component (castlabs ECS `components` API). The web player cannot play
 * protected audio before this resolves. Stock Electron has no `components`, which is reported as unsupported.
 */
function waitForWidevine(): Promise<void> {
  if (widevineReady) return widevineReady;
  widevineReady = (async () => {
    if (!components || typeof components.whenReady !== "function") {
      log.warn("Widevine: this Electron build has no components API (not castlabs ECS). Protected playback will fail.");
      memoryStore.set("widevineStatus", { state: "unsupported", message: "This build does not include Widevine support." });
      return;
    }
    memoryStore.set("widevineStatus", { state: "pending" });
    try {
      const started = Date.now();
      await components.whenReady([components.WIDEVINE_CDM_ID]);
      const status = components.status();
      for (const [id, component] of Object.entries(status)) {
        log.info(`Widevine: component ${component.title ?? id} status=${component.status} version=${component.version ?? "none"}`);
      }
      const widevine = status[components.WIDEVINE_CDM_ID];
      log.info(`Widevine: ready after ${Date.now() - started} ms`);
      memoryStore.set("widevineStatus", { state: "ready", version: widevine?.version ?? undefined });
    } catch (error) {
      const details = (error as Electron.ComponentsError)?.errors?.map(item => `${item.detail?.id ?? "component"}: ${item.message}`).join("; ");
      log.error("Widevine: component installation failed", details || (error instanceof Error ? error.message : error));
      memoryStore.set("widevineStatus", { state: "error", message: "Widevine could not be installed. Protected playback is unavailable." });
    }
  })();
  return widevineReady;
}
//#endregion

//#region   Player view (open.spotify.com)
const createPlayerView = (): void => {
  playerViewAttached = false;
  memoryStore.set("playerViewUnresponsive", false);
  memoryStore.set("playerViewLoadTimedout", false);
  memoryStore.set("playerViewLoadingError", false);
  memoryStore.set("playerViewLoading", true);
  memoryStore.set("playerViewLoadingStatus", "Initializing...");

  const view = new WebContentsView({
    webPreferences: {
      ...isolatedRendererPreferences,
      // Keep the media pipeline at full scheduling priority when the window is
      // minimized or hidden so background playback does not underrun.
      backgroundThrottling: false,
      partition: playerPartition(app.isPackaged),
      preload: path.join(__dirname, `../renderer/windows/spotifyview/preload.cjs`),
      autoplayPolicy: store.get("playback.continueWhereYouLeftOffPaused") ? "document-user-activation-required" : "no-user-gesture-required"
    }
  });
  playerView = view;
  playerView.setBackgroundColor("#0b0b10");
  const zoom = store.get("appearance.zoom");
  if (zoom) playerView.webContents.setZoomFactor(zoom / 100);
  customCss.provide(store, playerView);

  // Attach events to the player view
  playerView.webContents.on("will-navigate", event => {
    if (!playerNavigation(event.url, view.webContents.getURL())) {
      event.preventDefault();
      openExternalFromPlayerView(event.url);
    }
  });
  playerView.webContents.on("will-redirect", event => {
    // Main frame only, like will-navigate. Subframes stay contained by the session permission handlers and
    // the deny-all window-open handler; filtering their redirects would act as an ad/content filter.
    if (!event.isMainFrame) return;
    if (!playerNavigation(event.url, view.webContents.getURL())) event.preventDefault();
  });
  playerView.webContents.on("did-navigate", () => {
    if (view !== playerView) return;
    playerViewNavigated();
  });
  playerView.webContents.on("did-navigate-in-page", playerViewNavigated);
  playerView.webContents.on("enter-html-full-screen", () => {
    if (mainWindow) {
      mainWindow.setFullScreen(true);
    }
  });
  playerView.webContents.on("leave-html-full-screen", () => {
    if (mainWindow) {
      mainWindow.setFullScreen(false);
    }
  });
  playerView.webContents.on("before-input-event", handleMainWindowInput);
  // Ctrl/Cmd+K opens Spotlight's command palette instead of the web player's own search shortcut
  // (the palette offers "Search for …", which runs that search in the player).
  playerView.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown" || input.isAutoRepeat) return;
    if (!isPaletteShortcut({ key: input.key, ctrlKey: input.control, metaKey: input.meta, shiftKey: input.shift, altKey: input.alt }, isDarwin)) return;
    if (!mainWindow || mainWindow.isDestroyed()) return;
    event.preventDefault();
    mainWindow.webContents.focus();
    mainWindow.webContents.send("palette:open");
  });
  playerView.webContents.on("render-process-gone", (_event, details) => {
    if (view !== playerView || applicationQuitting || !mainWindow || mainWindow.isDestroyed()) return;
    log.warn("Player renderer stopped", details.reason, details.exitCode);
    const now = Date.now();
    playerRecentCrashes = [...playerRecentCrashes.filter(time => now - time < 60_000), now];
    saveState();
    disposePlayerView();
    if (playerRecentCrashes.length > 2) {
      memoryStore.set("playerViewLoadingError", true);
      memoryStore.set("playerViewLoadingStatus", "The player stopped repeatedly. Try reloading the player. Your sign-in and settings are kept.");
      return;
    }
    playerRecoveryTimer = setTimeout(() => {
      playerRecoveryTimer = null;
      if (!applicationQuitting && mainWindow && !mainWindow.isDestroyed() && !playerView && playback.usesPlayerView) createPlayerView();
    }, 750);
  });
  playerView.webContents.on("page-title-updated", (_event, title) => {
    if (mainWindow) {
      mainWindow.setTitle(`${title} | ${APP_NAME}`);
    }
  });
  playerView.webContents.on("context-menu", (_event, params) => {
    if (store.get("developer.enableDevTools")) {
      Menu.buildFromTemplate([
        {
          label: APP_NAME,
          type: "normal",
          enabled: false
        },
        {
          type: "separator"
        },
        {
          label: "Open Developer Tools",
          type: "normal",
          click: () => {
            if (playerView) {
              playerView.webContents.openDevTools({
                mode: "detach"
              });
            }
          }
        }
      ]).popup({
        window: mainWindow,
        x: params.x,
        y: params.y,
        sourceType: params.menuSourceType
      });
    }
  });
  playerView.webContents.on("will-prevent-unload", event => {
    if (mainWindow) {
      if (!applicationQuitting) {
        if (view === playerView && isPlayerPage(view.webContents.getURL())) {
          const choice = dialog.showMessageBoxSync(mainWindow, {
            type: "question",
            buttons: ["Leave", "Stay"],
            title: "Navigation",
            message: "Spotify is preventing navigation. Do you want to leave or stay?",
            defaultId: 0,
            cancelId: 1
          });

          if (choice !== 0) {
            return;
          }
        }
      }
    }

    event.preventDefault();
  });
  playerView.webContents.on("unresponsive", () => {
    memoryStore.set("playerViewUnresponsive", true);
  });
  playerView.webContents.on("responsive", () => {
    memoryStore.set("playerViewUnresponsive", false);
  });

  playerView.webContents.setWindowOpenHandler(details => {
    openExternalFromPlayerView(details.url);

    return {
      action: "deny"
    };
  });

  // Loading status event handlers
  playerView.webContents.on("dom-ready", () => {
    if (view === playerView) showPlayerView();
  });
  playerView.webContents.once("dom-ready", () => log.info("Player renderer loaded"));

  playerView.webContents.on("did-start-loading", () => {
    memoryStore.set("playerViewLoadingStatus", "Loading Spotify...");
  });

  playerView.webContents.on("did-stop-loading", () => {
    if (!memoryStore.get("playerViewLoadingError")) {
      memoryStore.set("playerViewLoadingStatus", "Loaded Spotify");
    }
  });

  playerView.webContents.on("did-fail-load", (_event, errorCode, errorDescription, _validatedURL, isMainFrame) => {
    // ERR_ABORTED is normal when a newer navigation replaces a pending one.
    if (view !== playerView || !isMainFrame || errorCode === -3) return;
    clearPlayerLoadTimeout();
    memoryStore.set("playerViewLoadingError", true);
    memoryStore.set("playerViewLoadingStatus", `Failed to load Spotify: ${errorDescription} (${errorCode})`);
  });

  memoryStore.set("playerViewLoadingStatus", "Initialized");

  playerViewLoadTimeout = setTimeout(() => {
    if (view !== playerView) return;
    playerViewLoadTimeout = null;
    memoryStore.set("playerViewLoadTimedout", true);
  }, 30 * 1000);

  playback.playerViewChanged();

  const savedUrl = store.get("state.lastUrl");
  if (store.get("playback.continueWhereYouLeftOff") && isPlayerPage(savedUrl)) {
    loadPlayerPage(savedUrl);
  } else {
    lastUrl = PLAYER_HOME_URL;
    store.set("state.lastUrl", lastUrl);
    loadPlayerPage(lastUrl);
  }
};

function updatePlayerViewBounds(): void {
  if (!mainWindow || !playerView || mainWindow.isDestroyed()) return;

  const { width, height } = mainWindow.getContentBounds();
  const small = store.get("appearance.smallDisplayMode") === true;
  // The compact mini-player is drawn by the main window renderer; the web player keeps playing hidden.
  const compact = !small && store.get("appearance.compactMode") === true;
  const desktop = !compact && !small;
  playerView.setVisible(!compact && (!small || smallDisplay.isBrowsing) && mainOverlayCount === 0 && !(desktop && webLayout.hidden));
  const browsing = small && smallDisplay.isBrowsing;
  const titleBarHeight = (mainWindow.isFullScreen() ? 0 : 36) + (browsing ? SMALL_DISPLAY_SEARCH_HEIGHT : 0);
  const left = desktop ? Math.min(webLayout.left, Math.floor(width / 3)) : 0;
  const right = desktop ? Math.min(webLayout.right, Math.floor(width / 2)) : 0;
  playerView.setBounds({
    x: left,
    y: titleBarHeight,
    width: Math.max(0, width - left - right),
    height: Math.max(0, height - titleBarHeight - (browsing ? SMALL_DISPLAY_TABS_HEIGHT : 0))
  });
}

function showPlayerView(): void {
  if (!mainWindow || !playerView || mainWindow.isDestroyed() || playerView.webContents.isDestroyed()) return;

  memoryStore.set("playerViewLoading", false);
  clearPlayerLoadTimeout();
  if (memoryStore.get("playerViewLoadTimedout")) memoryStore.set("playerViewLoadTimedout", false);
  if (!playerViewAttached) {
    mainWindow.contentView.addChildView(playerView);
    playerViewAttached = true;
  }
  updatePlayerViewBounds();
}

function schedulePlayerViewBoundsUpdate(): void {
  if (playerViewBoundsUpdateScheduled) return;

  playerViewBoundsUpdateScheduled = true;
  setImmediate(() => {
    playerViewBoundsUpdateScheduled = false;
    updatePlayerViewBounds();
  });
}

function disposePlayerView(): void {
  clearPlayerLoadTimeout();
  if (playerRecoveryTimer) {
    clearTimeout(playerRecoveryTimer);
    playerRecoveryTimer = null;
  }
  if (!playerView) return;

  const view = playerView;
  playerView = null;
  if (playerViewAttached && mainWindow && !mainWindow.isDestroyed()) mainWindow.contentView.removeChildView(view);
  playerViewAttached = false;
  if (!view.webContents.isDestroyed()) view.webContents.close();
  playback.playerViewChanged();
}

/** Creates the player view when the active provider needs it (after Widevine is ready), otherwise removes it. */
async function syncPlayerView(): Promise<void> {
  if (!playback.usesPlayerView) {
    disposePlayerView();
    memoryStore.set("playerViewLoading", false);
    memoryStore.set("playerViewLoadingError", false);
    return;
  }
  if (playerView) return;
  memoryStore.set("playerViewLoading", true);
  memoryStore.set("playerViewLoadingStatus", "Preparing protected playback (Widevine)...");
  await waitForWidevine();
  if (applicationQuitting || playerView || !mainWindow || mainWindow.isDestroyed() || !playback.usesPlayerView) return;
  createPlayerView();
  log.info("Created player view");
}
//#endregion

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
  // Create the browser window.
  const windowBounds = getVisibleWindowBounds(store.get("state").windowBounds);
  mainWindow = new BrowserWindow({
    ...windowBounds,
    minWidth: Math.min(store.get("appearance.smallDisplayMode") ? 320 : 720, windowBounds.width),
    minHeight: Math.min(store.get("appearance.smallDisplayMode") ? 300 : 500, windowBounds.height),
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
  mainWindow.on("resize", schedulePlayerViewBoundsUpdate);

  mainWindow.on("enter-full-screen", () => {
    schedulePlayerViewBoundsUpdate();
    sendMainWindowStateIpc();
  });
  mainWindow.on("leave-full-screen", () => {
    schedulePlayerViewBoundsUpdate();
    sendMainWindowStateIpc();
  });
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

    store.set("state.windowBounds", mainWindow.getNormalBounds());
    store.set("state.windowMaximized", mainWindow.isMaximized());
  });

  mainWindow.once("closed", () => {
    mainWindow = null;
    disposePlayerView();
  });

  mainWindow.webContents.setWindowOpenHandler(() => {
    return {
      action: "deny"
    };
  });

  mainWindow.webContents.on("will-navigate", event => {
    if (
      !app.isPackaged &&
      ALL_WINDOWS_VITE_DEV_SERVER_URL &&
      URL.canParse(event.url) &&
      new URL(event.url).origin === new URL(ALL_WINDOWS_VITE_DEV_SERVER_URL).origin
    )
      return;

    event.preventDefault();
  });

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
  mainWindow.webContents.on("did-start-navigation", details => {
    if (!details.isMainFrame || details.isSameDocument) return;
    // A (re)loading renderer starts without overlays or Spotlight panels. Reset here, before the new
    // page runs: Index.vue sends its web layout while mounting, which is before did-finish-load.
    mainOverlayCount = 0;
    webLayout = { left: 0, right: 0, hidden: false };
    schedulePlayerViewBoundsUpdate();
  });
  mainWindow.webContents.on("did-finish-load", () => {
    clearTimeout(startupTimeout);
    schedulePlayerViewBoundsUpdate();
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

//#region   Foundation-owned IPC: windows, player view lifecycle, app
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

function registerPlayerViewIpc(): void {
  // The spotifyview preload reports that the web player is ready.
  ipcMain.on("playerView:loaded", event => {
    if (playerView === null || mainWindow === null || !senderIs(event, "playerView")) return;

    showPlayerView();
    if (store.get("developer.enableDevTools")) {
      playerView.webContents.openDevTools({
        mode: "detach"
      });
    }
    // Update custom CSS when the view loads
    customCss.updateCSS();
  });

  ipcMain.on("playerView:switchFocus", (event, context) => {
    if (!senderIs(event, "playerView") && !senderIs(event, "main")) return;
    if (context !== "main" && context !== "player") return;
    if (!mainWindow || mainWindow.isDestroyed() || !playerView || playerView.webContents.isDestroyed()) return;

    if (context === "main") {
      if (playerView.webContents.isFocused()) mainWindow.webContents.focus();
    } else if (!(store.get("appearance.smallDisplayMode") && !smallDisplay.isBrowsing) && mainOverlayCount === 0 && !webLayout.hidden) {
      if (mainWindow.webContents.isFocused()) playerView.webContents.focus();
    }
  });

  // Command palette / ambient mode: hide the native player view while a full-window overlay is open,
  // otherwise it is drawn above the overlay. Both overlays can be open at once, hence a count.
  ipcMain.on("palette:setOverlay", (event, open: unknown) => {
    if (!senderIs(event, "main") || typeof open !== "boolean") return;
    const before = mainOverlayCount;
    mainOverlayCount = Math.max(0, Math.min(8, mainOverlayCount + (open ? 1 : -1)));
    if (before === mainOverlayCount) return;
    schedulePlayerViewBoundsUpdate();
    if (mainOverlayCount === 0 && !webLayout.hidden && playerView && !playerView.webContents.isDestroyed() && mainWindow?.isFocused()) {
      setImmediate(() => playerView?.webContents.focus());
    }
  });

  // Web desktop layout: insets for the navigation rail / lyrics side panel, or hide the view behind a Spotlight panel.
  ipcMain.on("mainWindow:setWebLayout", (event, layout: unknown) => {
    if (!senderIs(event, "main") || !layout || typeof layout !== "object") return;
    const { left, right, hidden } = layout as Record<string, unknown>;
    const inset = (value: unknown) => (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 800 ? value : 0);
    webLayout = { left: inset(left), right: inset(right), hidden: hidden === true };
    schedulePlayerViewBoundsUpdate();
  });

  ipcMain.on("playerView:navigateDefault", event => {
    if (!playerView || !senderIs(event, "main")) return;
    loadPlayerPage(PLAYER_HOME_URL);
  });

  ipcMain.on("playerView:recreate", event => {
    if (!senderIs(event, "main") || applicationQuitting) return;
    // Manual retry must work even after automatic crash recovery stopped.
    playerRecentCrashes = [];
    disposePlayerView();
    void syncPlayerView();
  });

  ipcMain.on("playerView:openCurrentSongInBrowser", event => {
    if (!senderIs(event, "main")) return;
    const uri = playerStateStore.getState().track?.uri;
    const link = uri ? spotifyWebLink(uri) : null;
    if (link) openExternalFromPlayerView(link);
  });
}

function registerAppIpc(): void {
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

function createTray(): void {
  tray = new Tray(getTrayIconPath());
  trayContextMenu = Menu.buildFromTemplate([
    {
      label: APP_NAME,
      type: "normal",
      enabled: false
    },
    {
      type: "separator"
    },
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
    {
      label: "Play/Pause",
      type: "normal",
      click: () => runCommand({ type: "playPause" })
    },
    {
      label: "Previous",
      type: "normal",
      click: () => runCommand({ type: "previous" })
    },
    {
      label: "Next",
      type: "normal",
      click: () => runCommand({ type: "next" })
    },
    {
      type: "separator"
    },
    {
      label: "Quit",
      type: "normal",
      click: () => {
        app.quit();
      }
    }
  ]);
  tray.setToolTip(APP_NAME);
  tray.setContextMenu(trayContextMenu);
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

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.on("ready", async () => {
  log.info("Application ready");

  memoryStore.set("safeStorageAvailable", safeStorage.isEncryptionAvailable());

  // IPC. Each register* function lives in a file owned by one feature area (see docs/ARCHITECTURE.md).
  registerWindowIpc();
  registerPlayerViewIpc();
  registerAppIpc();
  registerSettingsIpc(appContext);
  registerPlaybackIpc(appContext);
  registerConnectIpc(appContext);
  registerIntegrationsIpc(appContext);
  registerLyricsIpc(appContext);
  registerHistoryIpc(appContext);
  registerSleepTimerIpc(appContext);
  registerPlaylistToolsIpc(appContext);
  smallDisplay.register();
  log.info("Setup IPC handlers");

  configurePlayerSession(session.fromPartition(playerPartition(app.isPackaged)), contents => !!playerView && contents === playerView.webContents);
  log.info("Setup player session");

  // Register global shortcuts
  registerShortcuts();

  createTray();
  log.info("Created tray icon");

  createMainWindow();
  log.info("Created main window");

  // Update checks are independent of the player. Never hold the player behind network or release-feed latency.
  updates?.check();

  // Playback: start the configured provider and follow mode changes. The web provider needs the
  // player view, which is only created once Widevine is ready.
  playback.on("providerChanged", () => void syncPlayerView());
  await playback.start();
  void syncPlayerView();

  // Setup taskbar features
  setupTaskbarFeatures();
  log.info("Setup taskbar features");

  // Integrations setup
  log.info("Starting enabled integrations");

  mediaKeys.provide(store, playback);
  mediaKeys.enable();

  if (store.get("general").showNotificationOnSongChange) {
    nowPlayingNotifications.enable();
    log.info("Integration enabled: Now playing notifications");
  }

  if (store.get("appearance").customCSSEnabled) {
    customCss.provide(store, playerView);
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
  // otherwise the Web API request or player view command is dropped when the process ends.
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
  if (BrowserWindow.getAllWindows().length === 0) {
    createMainWindow();
    void syncPlayerView();
  }
});
