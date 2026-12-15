import { ipcMain } from "electron";
import type { AppContext } from "../app-context";
import type { ConnectStatus } from "../../shared/store/schema";
import { cancelSpotifySignIn, getConnectStatus, getSpotifyAccount, signInToSpotify, signOutOfSpotify } from "../spotify-api";
import { DEFAULT_REDIRECT_URI, isValidClientId } from "../spotify-api/pkce";

// OWNER: connect agent. Spotify account (Web API) channels, called by the settings window and the main window
// (first-run setup, the "Sign in again" banner and the Play on picker).
//
//   connect:getStatus     invoke () => ConnectStatus      (main, settings; also mirrored in memoryStore "connectStatus")
//   connect:getSetup      invoke () => AccountSetup       (main, settings) { clientId, redirectUri }; never the refresh token
//   connect:setClientId   invoke (clientId) => boolean    (main) validated with isValidClientId; unchanged ids are a no-op
//   connect:signIn        invoke () => boolean            (main, settings) starts PKCE in the system browser, loopback redirect
//                                                         on 127.0.0.1; resolves when the sign-in finishes (true) or fails (false)
//   connect:cancelSignIn  invoke () => boolean            (main, settings) aborts a pending sign-in
//   connect:signOut       invoke () => boolean            (settings) forgets the encrypted refresh token
//   connect:retryNow      send   ()                       (main, settings) the network is back ("online" event in the renderer):
//                                                         retry a failed start-up/refresh now instead of waiting for its backoff.
//                                                         Throttled in the account; waking from sleep does this by itself.
//
// The settings window writes the Client ID (connect.clientId) through settings:setMany.
// Devices are listed through playback:listDevices (active provider) and switched with the transferToDevice command.

export function registerConnectIpc(context: AppContext): void {
  const deps = { store: context.store, memoryStore: context.memoryStore };
  // Creates the account and restores a stored session in the background (publishes "connectStatus").
  getSpotifyAccount(deps);

  ipcMain.handle("connect:getStatus", (event): ConnectStatus | null => {
    if (!context.senderIs(event, "settings") && !context.senderIs(event, "main")) return null;
    return getConnectStatus(deps);
  });

  ipcMain.handle("connect:getSetup", (event): { clientId: string; redirectUri: string } | null => {
    if (!context.senderIs(event, "settings") && !context.senderIs(event, "main")) return null;
    // The Client ID is not a secret; the refresh token is never included.
    return { clientId: (context.store.get("connect.clientId") ?? "").trim(), redirectUri: DEFAULT_REDIRECT_URI };
  });

  ipcMain.handle("connect:setClientId", (event, clientId: unknown) => {
    if (!context.senderIs(event, "main") || typeof clientId !== "string") return false;
    const value = clientId.trim();
    if (!isValidClientId(value)) return false;
    // Unchanged: keep the current session (changing connect.clientId signs out).
    if ((context.store.get("connect.clientId") ?? "").trim() === value) return true;
    context.store.set("connect.clientId", value);
    return true;
  });

  ipcMain.handle("connect:signIn", async event => {
    if (!context.senderIs(event, "settings") && !context.senderIs(event, "main")) return false;
    return signInToSpotify(deps);
  });

  ipcMain.handle("connect:cancelSignIn", event => {
    if (!context.senderIs(event, "settings") && !context.senderIs(event, "main")) return false;
    cancelSpotifySignIn(deps);
    return true;
  });

  ipcMain.on("connect:retryNow", event => {
    if (!context.senderIs(event, "settings") && !context.senderIs(event, "main")) return;
    getSpotifyAccount(deps).retryNow();
  });

  ipcMain.handle("connect:signOut", event => {
    if (!context.senderIs(event, "settings")) return false;
    return signOutOfSpotify(deps);
  });
}
