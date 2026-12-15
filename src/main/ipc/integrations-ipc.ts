import { ipcMain, safeStorage } from "electron";
import log from "electron-log";
import type { AppContext } from "../app-context";

// OWNER: integrations agent. Credential channels for scrobblers, called by the settings window.
//
//   listenBrainz:setToken  invoke (token: string | null) => boolean
//   (Last.fm sign-in channels are added here by the integrations agent, e.g. lastFm:signIn / lastFm:signOut.)

export function registerIntegrationsIpc(context: AppContext): void {
  const { store, memoryStore } = context;

  ipcMain.handle("listenBrainz:setToken", (event, value: string | null) => {
    if (!context.senderIs(event, "settings") || !memoryStore.get("safeStorageAvailable")) return false;
    if (value !== null && (typeof value !== "string" || !value.trim() || value.length > 512)) return false;
    try {
      const encrypted = value === null ? null : safeStorage.encryptString(value.trim()).toString("hex");
      store.set("integrations.listenBrainzToken", encrypted);
      return true;
    } catch {
      log.warn("Could not update ListenBrainz credentials");
      return false;
    }
  });
}
