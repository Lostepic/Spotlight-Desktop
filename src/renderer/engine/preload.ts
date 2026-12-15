// Preload of the hidden engine window (src/main/engine/host.ts). OWNER: engine agent.
//
// Exposes window.spotlightEngine to the engine page (src/renderer/engine/engine.ts), which loads Spotify's official
// Web Playback SDK. Contract and validators: src/shared/engine.ts. Nothing else is exposed; tokens are requested on
// demand from main and never stored here.

import { contextBridge, ipcRenderer } from "electron";
import { parseEngineCommand, type EngineCommand, type EngineConfig, type EngineEvent } from "../../shared/engine";

const api = {
  /** A fresh access token for the SDK's getOAuthToken callback, or null (signed out / sign in again needed). */
  getToken: (): Promise<string | null> => ipcRenderer.invoke("engine:getToken"),
  getConfig: (): Promise<EngineConfig | null> => ipcRenderer.invoke("engine:getConfig"),
  /** Report an SDK event to main (validated again there). */
  emit: (event: EngineEvent) => ipcRenderer.send("engine:event", event),
  /** Commands from main. Returns a function that removes the listener. */
  onCommand: (callback: (command: EngineCommand) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, input: unknown) => {
      const command = parseEngineCommand(input);
      if (command) callback(command);
    };
    ipcRenderer.on("engine:command", listener);
    return () => ipcRenderer.removeListener("engine:command", listener);
  }
};

contextBridge.exposeInMainWorld("spotlightEngine", api);

export type EngineWindowApi = typeof api;
