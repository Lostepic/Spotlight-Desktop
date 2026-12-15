// See the Electron documentation for details on how to use preload scripts:
// https://www.electronjs.org/docs/latest/tutorial/process-model#preload-scripts

import { contextBridge, ipcRenderer } from "electron";
import { WindowsEventArguments } from "~shared/types";
import { MemoryStoreSchema } from "~shared/store/schema";
import MemoryStore from "../../store-ipc/memory-store";
import type { SmallDisplayPlayer, SmallDisplayPresentation, SmallDisplayCommand, SmallDisplayQueue, SmallDisplayBrowsePage } from "~shared/small-display";
import type { BrowsePage, BrowseResult, CommandResult, ContextItemsPage, MediaItem, PlaybackDevice, PlayerCommand, PlayerSnapshot } from "~shared/playback";
import type { LyricsState } from "~shared/lyrics";
import { createHistoryBridge } from "~shared/history";
import type { PlaylistToolsResult, SleepTimerRequest, SleepTimerStatus } from "~shared/palette";

const memoryStore = new MemoryStore<MemoryStoreSchema>();

/** What first-run onboarding needs to know (connect:getSetup). The Client ID is not a secret. */
export type AccountSetup = { clientId: string; redirectUri: string };

function subscribe<T>(channel: string, callback: (value: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, value: T) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const api = {
  /** Provider-neutral playback (see src/main/ipc/playback-ipc.ts). */
  playback: {
    execute: (command: PlayerCommand) => ipcRenderer.send("playback:execute", command),
    getState: (): Promise<PlayerSnapshot | null> => ipcRenderer.invoke("playback:getState"),
    onState: (callback: (value: PlayerSnapshot) => void) => subscribe("playback:state", callback),
    search: (query: string): Promise<BrowseResult> => ipcRenderer.invoke("playback:search", query),
    browse: (page: BrowsePage): Promise<BrowseResult> => ipcRenderer.invoke("playback:browse", page),
    listDevices: (): Promise<PlaybackDevice[]> => ipcRenderer.invoke("playback:listDevices"),
    /** Like execute, but answers whether it worked (Add to queue). Falls back to a generic message when the channel is missing. */
    executeChecked: (command: PlayerCommand): Promise<CommandResult> =>
      ipcRenderer.invoke("playback:executeChecked", command).then(
        (result: CommandResult | null) => result ?? { ok: false, message: "That did not work. Try again." },
        (): CommandResult => ({ ok: false, message: "That is not available in this version." })
      ),
    /** Tracks of an album or playlist (and an artist's albums), one page at a time. null: unavailable. */
    getContextItems: (uri: string, offset = 0): Promise<ContextItemsPage | null> =>
      ipcRenderer.invoke("playback:getContextItems", uri, offset).then(
        (page: ContextItemsPage | null) => page ?? null,
        (): null => null
      ),
    /** Which of these songs or albums are in the user's library (same order); null when unknown or unavailable. */
    libraryContains: (uris: string[]): Promise<boolean[] | null> =>
      ipcRenderer.invoke("playback:libraryContains", uris).then(
        (value: boolean[] | null) => (Array.isArray(value) ? value : null),
        (): null => null
      ),
    /** Save (true) or remove (false) a song or album in the library. */
    setSaved: (uri: string, saved: boolean): Promise<CommandResult> =>
      ipcRenderer.invoke("playback:setSaved", uri, saved).then(
        (result: CommandResult | boolean | null) => (typeof result === "boolean" ? { ok: result } : (result ?? { ok: false })),
        (): CommandResult => ({ ok: false, message: "That is not available in this version." })
      )
  },
  /** Links: copy or open a song, album or playlist on open.spotify.com, and links handed to Spotlight (src/main/application.ts). */
  links: {
    copy: (uri: string): Promise<boolean> => ipcRenderer.invoke("link:copy", uri).then(Boolean, () => false),
    openInSpotify: (uri: string): Promise<boolean> => ipcRenderer.invoke("link:openInSpotify", uri).then(Boolean, () => false),
    /** A spotlight://open/... link that arrived before this page was ready (cold start). Call once, then use onOpen. */
    takePending: (): Promise<string | null> =>
      ipcRenderer.invoke("link:takePending").then(
        (uri: unknown) => (typeof uri === "string" ? uri : null),
        (): string | null => null
      ),
    onOpen: (callback: (uri: string) => void) => subscribe("mainWindow:openLink", callback)
  },
  /** The network came back: ask the connection to retry now instead of waiting for its backoff (connect:retryNow). */
  retryConnection: () => ipcRenderer.send("connect:retryNow"),
  /** Synced lyrics from LRCLIB (src/main/lyrics). Seeking reuses playback.execute({ type: "seekTo" }). */
  lyrics: {
    get: (): Promise<LyricsState | null> => ipcRenderer.invoke("lyrics:get"),
    refresh: () => ipcRenderer.send("lyrics:refresh"),
    enable: () => ipcRenderer.send("lyrics:enable"),
    onUpdate: (callback: (value: LyricsState) => void) => subscribe("lyrics:update", callback)
  },
  /** Local listening history and stats (src/main/history). */
  history: createHistoryBridge(ipcRenderer),
  /** Sleep timer (src/main/sleep-timer.ts). */
  sleepTimer: {
    start: (request: SleepTimerRequest) => ipcRenderer.send("sleepTimer:start", request),
    cancel: () => ipcRenderer.send("sleepTimer:cancel"),
    getStatus: (): Promise<SleepTimerStatus> => ipcRenderer.invoke("sleepTimer:getStatus"),
    onStatus: (callback: (value: SleepTimerStatus) => void) => subscribe("sleepTimer:status", callback)
  },
  /** Add the current song to one of your playlists (src/main/playlist-tools.ts, needs a Connect sign-in). */
  playlists: {
    listWritable: (): Promise<PlaylistToolsResult<MediaItem[]>> => ipcRenderer.invoke("playlists:listWritable"),
    addCurrent: (playlistUri: string): Promise<PlaylistToolsResult<{ title: string }>> => ipcRenderer.invoke("playlists:addCurrent", playlistUri),
    /** Add a song, episode or whole album to one of your playlists (playlists:addUri). */
    addUri: (playlistUri: string, itemUri: string): Promise<PlaylistToolsResult<{ title: string }>> =>
      ipcRenderer.invoke("playlists:addUri", playlistUri, itemUri).then(
        (result: PlaylistToolsResult<{ title: string }>) => result,
        (): PlaylistToolsResult<{ title: string }> => ({ ok: false, message: "That is not available in this version." })
      )
  },
  /**
   * Spotify account setup for first-run onboarding in the main window (src/main/ipc/connect-ipc.ts,
   * src/main/ipc/settings-ipc.ts). The refresh token never reaches this window; status arrives as memory key connectStatus.
   */
  account: {
    getSetup: (): Promise<AccountSetup | null> => ipcRenderer.invoke("connect:getSetup"),
    /** Validated with isValidClientId in the main process; resolves false when rejected. */
    setClientId: (clientId: string): Promise<boolean> => ipcRenderer.invoke("connect:setClientId", clientId),
    signIn: (): Promise<boolean> => ipcRenderer.invoke("connect:signIn"),
    cancelSignIn: (): Promise<boolean> => ipcRenderer.invoke("connect:cancelSignIn"),
    copyRedirectUri: (): Promise<boolean> => ipcRenderer.invoke("settings:copyRedirectUri"),
    openDeveloperDashboard: () => ipcRenderer.send("settings:openHelpLink", "spotifyDeveloperDashboard")
  },
  smallDisplay: {
    sandboxed: process.sandboxed === true,
    getPresentation: (): Promise<SmallDisplayPresentation> => ipcRenderer.invoke("smallDisplay:getPresentation"),
    getState: (): Promise<SmallDisplayPlayer> => ipcRenderer.invoke("smallDisplay:getState"),
    setMode: (enabled: boolean) => ipcRenderer.send("smallDisplay:setMode", enabled),
    browse: (browsing: boolean) => ipcRenderer.send("smallDisplay:browse", browsing),
    browsePage: (page: SmallDisplayBrowsePage) => ipcRenderer.send("smallDisplay:browsePage", page),
    search: (query: string) => ipcRenderer.send("smallDisplay:search", query),
    fullscreen: () => ipcRenderer.send("smallDisplay:fullscreen"),
    chooseDisplay: () => ipcRenderer.send("smallDisplay:chooseDisplay"),
    watchQueue: (open: boolean, start?: number) => ipcRenderer.send("smallDisplay:watchQueue", open, start),
    playQueueItem: (index: number, id: string) => ipcRenderer.send("smallDisplay:playQueueItem", index, id),
    onQueue: (callback: (value: SmallDisplayQueue) => void) => subscribe("smallDisplay:queue", callback),
    /** Browse and search results as data. */
    onBrowseResult: (callback: (value: BrowseResult) => void) => subscribe("smallDisplay:browseResult", callback),
    command: (command: SmallDisplayCommand, value?: number | string) => ipcRenderer.send("smallDisplay:command", command, value),
    onPresentation: (callback: (value: SmallDisplayPresentation) => void) => subscribe("smallDisplay:presentation", callback),
    onState: (callback: (value: SmallDisplayPlayer) => void) => subscribe("smallDisplay:state", callback)
  },
  /** Main-window appearance (handled in src/main/small-display.ts). */
  appearance: {
    chooseTheme: () => ipcRenderer.send("appearance:chooseTheme"),
    setCompact: (compact: boolean) => ipcRenderer.send("appearance:setCompact", compact),
    setTheme: (themeId: number) => ipcRenderer.send("appearance:setTheme", themeId)
  },
  minimizeWindow: () => ipcRenderer.send("mainWindow:minimize"),
  maximizeWindow: () => ipcRenderer.send("mainWindow:maximize"),
  restoreWindow: () => ipcRenderer.send("mainWindow:restore"),
  closeWindow: () => ipcRenderer.send("mainWindow:close"),
  handleWindowEvents: (callback: (event: Electron.IpcRendererEvent, args: WindowsEventArguments) => void) => {
    ipcRenderer.on("mainWindow:stateChanged", callback);
    return () => ipcRenderer.removeListener("mainWindow:stateChanged", callback);
  },
  requestWindowState: () => ipcRenderer.send("mainWindow:requestWindowState"),
  openSettingsWindow: () => ipcRenderer.send("settingsWindow:open"),
  /** Back/forward global shortcuts (settings shortcuts.navigateBack/navigateForward) for Spotlight's own screens. */
  onNavigate: (callback: (direction: "back" | "forward") => void) => subscribe("mainWindow:navigate", callback),
  openCurrentSongInBrowser: () => ipcRenderer.send("mainWindow:openCurrentSongInBrowser"),
  memoryStore: {
    onStateChanged: memoryStore.onStateChanged.bind(memoryStore) as MemoryStore<MemoryStoreSchema>["onStateChanged"]
  },
  restartApplicationForUpdate: () => ipcRenderer.send("app:restartApplicationForUpdate")
};

contextBridge.exposeInMainWorld("spotlight", api);

export type MainWindowApi = typeof api;
