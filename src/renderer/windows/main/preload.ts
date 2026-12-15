// See the Electron documentation for details on how to use preload scripts:
// https://www.electronjs.org/docs/latest/tutorial/process-model#preload-scripts

import { contextBridge, ipcRenderer } from "electron";
import { WindowsEventArguments } from "~shared/types";
import { MemoryStoreSchema } from "~shared/store/schema";
import MemoryStore from "../../store-ipc/memory-store";
import type { SmallDisplayPlayer, SmallDisplayPresentation, SmallDisplayCommand, SmallDisplayQueue, SmallDisplayBrowsePage } from "~shared/small-display";
import type { BrowsePage, BrowseResult, MediaItem, PlaybackDevice, PlaybackProviderId, PlayerCommand, PlayerSnapshot } from "~shared/playback";
import type { LyricsState } from "~shared/lyrics";
import { createHistoryBridge } from "~shared/history";
import type { PlaylistToolsResult, SleepTimerRequest, SleepTimerStatus } from "~shared/palette";

const memoryStore = new MemoryStore<MemoryStoreSchema>();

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
    /** Switch between the built-in web player and Connect mode (command palette). */
    setMode: (mode: PlaybackProviderId) => ipcRenderer.send("playback:setMode", mode)
  },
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
    addCurrent: (playlistUri: string): Promise<PlaylistToolsResult<{ title: string }>> => ipcRenderer.invoke("playlists:addCurrent", playlistUri)
  },
  /** Command palette plumbing: Ctrl/Cmd+K from the player view, and hiding the player view under overlays. */
  palette: {
    onOpen: (callback: () => void) => subscribe("palette:open", () => callback()),
    setOverlay: (open: boolean) => ipcRenderer.send("palette:setOverlay", open)
  },
  /** Web desktop layout: insets of the player view (navigation rail, lyrics side panel) or hide it behind a Spotlight panel. */
  setWebLayout: (layout: { left: number; right: number; hidden: boolean }) => ipcRenderer.send("mainWindow:setWebLayout", layout),
  smallDisplay: {
    sandboxed: process.sandboxed === true,
    getPresentation: (): Promise<SmallDisplayPresentation> => ipcRenderer.invoke("smallDisplay:getPresentation"),
    getState: (): Promise<SmallDisplayPlayer> => ipcRenderer.invoke("smallDisplay:getState"),
    setMode: (enabled: boolean) => ipcRenderer.send("smallDisplay:setMode", enabled),
    browse: (browsing: boolean) => ipcRenderer.send("smallDisplay:browse", browsing),
    browsePage: (page: SmallDisplayBrowsePage) => ipcRenderer.send("smallDisplay:browsePage", page),
    search: (query: string) => ipcRenderer.send("smallDisplay:search", query),
    back: () => ipcRenderer.send("smallDisplay:back"),
    fullscreen: () => ipcRenderer.send("smallDisplay:fullscreen"),
    chooseDisplay: () => ipcRenderer.send("smallDisplay:chooseDisplay"),
    watchQueue: (open: boolean, start?: number) => ipcRenderer.send("smallDisplay:watchQueue", open, start),
    playQueueItem: (index: number, id: string) => ipcRenderer.send("smallDisplay:playQueueItem", index, id),
    onQueue: (callback: (value: SmallDisplayQueue) => void) => subscribe("smallDisplay:queue", callback),
    /** Data results in connect mode. The web player shows results in its own view instead. */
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
  switchFocus: (context: "main" | "player") => ipcRenderer.send("playerView:switchFocus", context),
  playerViewNavigateDefault: () => ipcRenderer.send("playerView:navigateDefault"),
  playerViewRecreate: () => ipcRenderer.send("playerView:recreate"),
  openCurrentSongInBrowser: () => ipcRenderer.send("playerView:openCurrentSongInBrowser"),
  memoryStore: {
    onStateChanged: memoryStore.onStateChanged.bind(memoryStore) as MemoryStore<MemoryStoreSchema>["onStateChanged"]
  },
  restartApplicationForUpdate: () => ipcRenderer.send("app:restartApplicationForUpdate")
};

contextBridge.exposeInMainWorld("spotlight", api);

export type MainWindowApi = typeof api;
