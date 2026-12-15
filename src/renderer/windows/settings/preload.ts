// See the Electron documentation for details on how to use preload scripts:
// https://www.electronjs.org/docs/latest/tutorial/process-model#preload-scripts

import { contextBridge, ipcRenderer, webUtils } from "electron";
import Store from "../../store-ipc/store";
import { ConnectStatus, MemoryStoreSchema, SettingsSnapshot } from "~shared/store/schema";
import type { CompanionSummary } from "~shared/integrations/companion-server/types";
import type { PlaybackDevice } from "~shared/playback";
import { WindowsEventArguments } from "~shared/types";
import MemoryStore from "../../store-ipc/memory-store";

const store = new Store<SettingsSnapshot>();
const memoryStore = new MemoryStore<MemoryStoreSchema>();

const api = {
  isDarwin: process.platform === "darwin",
  isLinux: process.platform === "linux",
  isWindows: process.platform === "win32",
  memoryStore: {
    set: (key: string, value: unknown) => memoryStore.set(key, value),
    onStateChanged: memoryStore.onStateChanged.bind(memoryStore) as MemoryStore<MemoryStoreSchema>["onStateChanged"]
  },
  store: {
    set: (key: string, value: unknown) => store.set(key, value),
    setMany: store.setMany.bind(store),
    get: <K extends keyof SettingsSnapshot>(key: K): Promise<SettingsSnapshot[K]> => store.get(key),
    onDidAnyChange: (callback: (newState: SettingsSnapshot, oldState: SettingsSnapshot) => void) => store.onDidAnyChange(callback)
  },
  listCompanions: (): Promise<CompanionSummary[]> => ipcRenderer.invoke("companions:list"),
  revokeCompanion: (id: string): Promise<boolean> => ipcRenderer.invoke("companions:revoke", id),
  onCompanionsChanged: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on("companions:changed", listener);
    return () => ipcRenderer.removeListener("companions:changed", listener);
  },
  setListenBrainzToken: (value: string | null): Promise<boolean> => ipcRenderer.invoke("listenBrainz:setToken", value),
  /** Spotify account for Connect mode (src/main/ipc/connect-ipc.ts). */
  connect: {
    getStatus: (): Promise<ConnectStatus | null> => ipcRenderer.invoke("connect:getStatus"),
    signIn: (): Promise<boolean> => ipcRenderer.invoke("connect:signIn"),
    signOut: (): Promise<boolean> => ipcRenderer.invoke("connect:signOut")
  },
  listDevices: (): Promise<PlaybackDevice[]> => ipcRenderer.invoke("playback:listDevices"),
  restartApplication: () => ipcRenderer.send("settingsWindow:restartapplication"),
  restartApplicationForUpdate: () => ipcRenderer.send("app:restartApplicationForUpdate"),
  minimizeWindow: () => ipcRenderer.send("settingsWindow:minimize"),
  maximizeWindow: () => ipcRenderer.send("settingsWindow:maximize"),
  restoreWindow: () => ipcRenderer.send("settingsWindow:restore"),
  closeWindow: () => ipcRenderer.send("settingsWindow:close"),
  handleWindowEvents: (callback: (event: Electron.IpcRendererEvent, args: WindowsEventArguments) => void) => {
    ipcRenderer.on("settingsWindow:stateChanged", callback);
    return () => ipcRenderer.removeListener("settingsWindow:stateChanged", callback);
  },
  getAppVersion: async (): Promise<string> => await ipcRenderer.invoke("app:getVersion"),
  openRepository: () => ipcRenderer.send("app:openRepository"),
  checkForUpdates: () => ipcRenderer.send("app:checkForUpdates"),
  openReleases: () => ipcRenderer.send("app:openReleases"),
  getTrueFilePath: (file: File) => webUtils.getPathForFile(file),
  listPlugins: async (): Promise<Array<{ id: string; name: string; permissions: string[] }>> => await ipcRenderer.invoke("plugins:list")
};

contextBridge.exposeInMainWorld("spotlight", api);

export type SettingsWindowApi = typeof api;
