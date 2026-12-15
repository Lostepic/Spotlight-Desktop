import { app, clipboard, ipcMain, shell } from "electron";
import log from "electron-log";
import path from "path";
import { individualSettings, mergeSettings, settingsSnapshot, validateIndividualSetting } from "../settings-access";
import { listCompanions, revokeCompanion } from "../integrations/companion-server/api-shared/auth";
import { listPluginManifests } from "../plugin-manifests";
import type { AppContext } from "../app-context";
import { parsePlayerCommand } from "../../shared/playback";
import { DEFAULT_REDIRECT_URI } from "../spotify-api/pkce";
import { SPOTIFY_DEVELOPER_DASHBOARD_URL, type HelpLinkId, type SettingsSnapshot } from "../../shared/store/schema";

// OWNER: settings-audio agent. Settings window channels.
//
//   settings:set          send    (key, value)   only keys in individualSettings, validated by validateIndividualSetting
//   settings:setMany      send    (Partial<SettingsSnapshot>)
//   settings:get          invoke  (section) => SettingsSnapshot[section] (settings window)
//   settings:stateChanged push    (newSnapshot, oldSnapshot) to the settings window
//   memoryStore:set       send    only companionServerAuthWindowEnabled
//   memoryStore:subscribe send    -> reply memoryStore:stateChanged
//   companions:list / companions:revoke / companions:changed
//   plugins:list
//   settings:transferPlayback  invoke  (deviceId: string, play?: boolean) => boolean   Connect device picker
//   settings:openSpotifyApp    invoke  () => boolean                                  opens the official app (spotify: URI)
//   settings:openHelpLink      send    (id: HelpLinkId)                               fixed allow-list below, never a renderer URL;
//                                                                                    the main window may open spotifyDeveloperDashboard only
//   settings:getRedirectUri    invoke  () => string                                   the loopback redirect URI to register (spotify-api/pkce.ts)
//   settings:copyRedirectUri   invoke  () => boolean                                  copies that URI to the clipboard (settings, main)

/** The only pages the settings window can open in the browser. */
export const helpLinks: Readonly<Record<HelpLinkId, string>> = {
  spotifyDeveloperDashboard: SPOTIFY_DEVELOPER_DASHBOARD_URL,
  spotifyAudioQuality: "https://support.spotify.com/article/audio-quality/",
  equalizerApo: "https://sourceforge.net/projects/equalizerapo/",
  lastFmApiAccount: "https://www.last.fm/api/account/create",
  listenBrainzToken: "https://listenbrainz.org/settings/",
  discordDeveloperPortal: "https://discord.com/developers/applications"
};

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
    if (typeof key !== "string" || !context.senderIs(event, "settings")) return;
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

  ipcMain.handle("settings:transferPlayback", async (event, deviceId: unknown, play?: unknown) => {
    if (!context.senderIs(event, "settings")) return false;
    const command = parsePlayerCommand({ type: "transferToDevice", deviceId, ...(play === undefined ? {} : { play }) });
    if (!command) return false;
    try {
      // executeChecked: a rejected transfer (device gone, Spotify unreachable) must not look like a success.
      const result = await context.playback.executeChecked(command);
      if (!result.ok) log.warn("Could not transfer playback", result.message);
      return result.ok;
    } catch {
      log.warn("Could not transfer playback");
      return false;
    }
  });

  ipcMain.handle("settings:openSpotifyApp", async event => {
    if (!context.senderIs(event, "settings")) return false;
    try {
      await shell.openExternal("spotify:");
      return true;
    } catch {
      log.warn("Could not open the Spotify app");
      return false;
    }
  });

  ipcMain.on("settings:openHelpLink", (event, id: unknown) => {
    if (typeof id !== "string" || !Object.hasOwn(helpLinks, id)) return;
    // The main window (first-run setup) may only open the developer dashboard.
    const allowed = context.senderIs(event, "settings") || (context.senderIs(event, "main") && id === "spotifyDeveloperDashboard");
    if (!allowed) return;
    void shell.openExternal(helpLinks[id as HelpLinkId]).catch(() => log.warn("Could not open help link"));
  });

  ipcMain.handle("settings:getRedirectUri", event => (context.senderIs(event, "settings") ? DEFAULT_REDIRECT_URI : null));

  ipcMain.handle("settings:copyRedirectUri", event => {
    if (!context.senderIs(event, "settings") && !context.senderIs(event, "main")) return false;
    clipboard.writeText(DEFAULT_REDIRECT_URI);
    return true;
  });

  ipcMain.handle("plugins:list", async event => {
    if (!context.senderIs(event, "settings")) return [];
    return listPluginManifests(path.join(app.getPath("userData"), "plugins"));
  });
}
