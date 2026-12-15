import { ipcMain, safeStorage, shell } from "electron";
import log from "electron-log";
import type { AppContext } from "../app-context";
import { LASTFM_CREDENTIAL_PATTERN, LastFmSignInResult } from "../../shared/integrations/lastfm";
import { LastFmSignIn } from "../integrations/lastfm/auth";
import { writeLastFmCredentials, writeLastFmSession } from "../integrations/lastfm/credentials";
import { getDiscordPresence, onDiscordPresenceStatus } from "../integrations/discord-presence";
import type { DiscordPresenceStatus, DiscordTestResult } from "../../shared/integrations/discord";

// OWNER: integrations agent. Credential channels for scrobblers, called by the settings window only.
// Secrets go in, never out: the settings window only sees hasListenBrainzToken, hasLastFmApiSecret,
// hasLastFmSession and lastFmUsername through settings:get.
//
//   listenBrainz:setToken     invoke (token: string | null) => boolean
//   lastFm:setCredentials     invoke (apiKey: string, apiSecret: string) => boolean, or (null) to forget the
//                             API account. Changing the API key signs out.
//   lastFm:signIn             invoke () => LastFmSignInResult. Opens last.fm in the default browser and waits
//                             (up to 5 minutes) until the user approves access.
//   lastFm:cancelSignIn       send ()
//   lastFm:signOut            invoke () => boolean
//
// Discord Rich Presence (OWNER: Discord agent), settings window only:
//   discord:getStatus         invoke () => DiscordPresenceStatus
//   discord:testPresence      invoke () => DiscordTestResult. Shows a sample activity for 10 seconds, also while
//                             the integration is off (using integrations.discordClientId or the built-in id).
//   discord:retry             send (). Reconnect now instead of waiting for the backoff.
//   discord:statusChanged     main -> settings window (status: DiscordPresenceStatus)

export function registerIntegrationsIpc(context: AppContext): void {
  const { store, memoryStore } = context;
  const lastFmSignIn = new LastFmSignIn(store, url => shell.openExternal(url));
  const secretsAvailable = () => memoryStore.get("safeStorageAvailable") === true && safeStorage.isEncryptionAvailable();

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

  ipcMain.handle("lastFm:setCredentials", (event, apiKey: unknown, apiSecret?: unknown) => {
    if (!context.senderIs(event, "settings") || !secretsAvailable()) return false;
    if (apiKey === null) {
      lastFmSignIn.cancel();
      writeLastFmCredentials(store, null);
      return true;
    }
    if (typeof apiKey !== "string" || typeof apiSecret !== "string") return false;
    const key = apiKey.trim();
    const secret = apiSecret.trim();
    if (!LASTFM_CREDENTIAL_PATTERN.test(key) || !LASTFM_CREDENTIAL_PATTERN.test(secret)) return false;
    try {
      lastFmSignIn.cancel();
      writeLastFmCredentials(store, { apiKey: key, apiSecret: secret });
      return true;
    } catch {
      log.warn("Could not update Last.fm credentials");
      return false;
    }
  });

  ipcMain.handle("lastFm:signIn", async (event): Promise<LastFmSignInResult> => {
    if (!context.senderIs(event, "settings")) return { ok: false, error: "failed" };
    if (!secretsAvailable()) return { ok: false, error: "unavailable" };
    return lastFmSignIn.signIn();
  });

  ipcMain.on("lastFm:cancelSignIn", event => {
    if (!context.senderIs(event, "settings")) return;
    lastFmSignIn.cancel();
  });

  ipcMain.handle("lastFm:signOut", event => {
    if (!context.senderIs(event, "settings")) return false;
    lastFmSignIn.cancel();
    try {
      writeLastFmSession(store, null);
      return true;
    } catch {
      log.warn("Could not sign out of Last.fm");
      return false;
    }
  });

  registerDiscordIpc(context);
}

function registerDiscordIpc(context: AppContext): void {
  const { store } = context;
  let testRunning: Promise<DiscordTestResult> | null = null;

  ipcMain.handle("discord:getStatus", (event): DiscordPresenceStatus => {
    if (!context.senderIs(event, "settings")) return "disabled";
    return getDiscordPresence()?.getStatus() ?? "disabled";
  });

  ipcMain.handle("discord:testPresence", async (event): Promise<DiscordTestResult> => {
    if (!context.senderIs(event, "settings")) return { ok: false, status: "disabled" };
    const presence = getDiscordPresence();
    if (!presence) return { ok: false, status: "disabled" };
    // One handshake at a time, however often the button is clicked.
    testRunning ??= presence.testPresence(store.get("integrations.discordClientId") ?? "").finally(() => {
      testRunning = null;
    });
    return testRunning;
  });

  ipcMain.on("discord:retry", event => {
    if (!context.senderIs(event, "settings")) return;
    getDiscordPresence()?.retryNow();
  });

  onDiscordPresenceStatus(status => {
    const settings = context.getSettingsWindow();
    if (settings && !settings.isDestroyed() && !settings.webContents.isDestroyed()) settings.webContents.send("discord:statusChanged", status);
  });
}
