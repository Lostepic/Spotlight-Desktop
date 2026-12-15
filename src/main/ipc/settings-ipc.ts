import { app, ipcMain } from "electron";
import path from "path";
import { individualSettings, mergeSettings, settingsSnapshot, validateIndividualSetting } from "../settings-access";
import { playerViewSettings } from "../music-access";
import { listCompanions, revokeCompanion } from "../integrations/companion-server/api-shared/auth";
import { listPluginManifests } from "../plugin-manifests";
import type { AppContext } from "../app-context";
import type { SettingsSnapshot } from "../../shared/store/schema";

// OWNER: settings-audio agent. Settings window channels.
//
//   settings:set          send    (key, value)   only keys in individualSettings, validated by validateIndividualSetting
//   settings:setMany      send    (Partial<SettingsSnapshot>)
//   settings:get          invoke  (section) => SettingsSnapshot[section] (settings window) / playerViewSettings()[section] (player view)
//   settings:stateChanged push    (newSnapshot, oldSnapshot) to the settings window
//   memoryStore:set       send    only companionServerAuthWindowEnabled
//   memoryStore:subscribe send    -> reply memoryStore:stateChanged
//   companions:list / companions:revoke / companions:changed
//   plugins:list

export function registerSettingsIpc(context: AppContext): void {
  const { store, memoryStore } = context;

  store.onDidAnyChange((newState, oldState) => {
    const settingsWindow = context.getSettingsWindow();
    if (!settingsWindow || settingsWindow.webContents.isDestroyed()) return;
    settingsWindow.webContents.send("settings:stateChanged", settingsSnapshot(newState), settingsSnapshot(oldState));
    if (newState.integrations.companionServerAuthTokens !== oldState.integrations.companionServerAuthTokens) {
      settingsWindow.webContents.send("companions:changed");
    }
  });

  ipcMain.on("memoryStore:set", (event, key: string, value?: unknown) => {
    if (!context.senderIs(event, "settings") || key !== "companionServerAuthWindowEnabled" || typeof value !== "boolean") return;
    if (value && (!store.get("integrations.companionServerEnabled") || !memoryStore.get("safeStorageAvailable"))) return;

    memoryStore.set(key, value);
  });

  ipcMain.on("memoryStore:subscribe", event => {
    if (!context.senderIs(event, "settings") && !context.senderIs(event, "main")) return;
    event.reply("memoryStore:stateChanged", memoryStore.snapshot());
  });

  ipcMain.on("settings:set", (event, key: string, value?: unknown) => {
    if (!context.senderIs(event, "settings") || typeof key !== "string" || !individualSettings.has(key)) return;
    const validated = validateIndividualSetting(key, value);
    if (validated === undefined) return;
    store.set(key, validated);
  });

  ipcMain.on("settings:setMany", (event, values: Partial<SettingsSnapshot>) => {
    if (!context.senderIs(event, "settings") || !values || typeof values !== "object" || Array.isArray(values)) return;

    const merged = mergeSettings(store.store, context.defaultSettings, values);
    if (Object.keys(merged).length) store.set(merged);
  });

  ipcMain.handle("settings:get", (event, key: string) => {
    if (typeof key !== "string") return;
    if (context.senderIs(event, "playerView")) {
      const settings = playerViewSettings(store.store);
      return Object.hasOwn(settings, key) ? settings[key as keyof typeof settings] : undefined;
    }
    if (!context.senderIs(event, "settings")) return;
    const visible = settingsSnapshot(store.store);
    return Object.hasOwn(visible, key) ? visible[key as keyof typeof visible] : undefined;
  });

  ipcMain.handle("companions:list", event => {
    if (!context.senderIs(event, "settings") || !memoryStore.get("safeStorageAvailable")) return [];
    return listCompanions(store);
  });

  ipcMain.handle("companions:revoke", (event, id: string) => {
    if (!context.senderIs(event, "settings") || !memoryStore.get("safeStorageAvailable") || typeof id !== "string") return false;
    return revokeCompanion(store, id);
  });

  ipcMain.handle("plugins:list", async event => {
    if (!context.senderIs(event, "settings")) return [];
    return listPluginManifests(path.join(app.getPath("userData"), "plugins"));
  });
}
