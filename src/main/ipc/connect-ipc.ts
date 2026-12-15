import { ipcMain } from "electron";
import type { AppContext } from "../app-context";
import type { ConnectStatus } from "../../shared/store/schema";
import { cancelSpotifySignIn, getConnectStatus, getSpotifyAccount, signInToSpotify, signOutOfSpotify } from "../spotify-api";

// OWNER: connect agent. Spotify account (Web API) channels, called by the settings window.
//
//   connect:getStatus     invoke () => ConnectStatus      (also mirrored in memoryStore "connectStatus")
//   connect:signIn        invoke () => boolean            starts PKCE in the system browser, loopback redirect on 127.0.0.1;
//                                                         resolves when the sign-in finishes (true) or fails/cancels (false)
//   connect:cancelSignIn  invoke () => boolean            aborts a pending sign-in
//   connect:signOut       invoke () => boolean            forgets the encrypted refresh token
//
// The Client ID itself is an ordinary setting (connect.clientId) written through settings:setMany.
// Devices are listed through playback:listDevices (active provider) and switched with the transferToDevice command.

export function registerConnectIpc(context: AppContext): void {
  const deps = { store: context.store, memoryStore: context.memoryStore };
  // Creates the account and restores a stored session in the background (publishes "connectStatus").
  getSpotifyAccount(deps);

  ipcMain.handle("connect:getStatus", (event): ConnectStatus | null => {
    if (!context.senderIs(event, "settings") && !context.senderIs(event, "main")) return null;
    return getConnectStatus(deps);
  });

  ipcMain.handle("connect:signIn", async event => {
    if (!context.senderIs(event, "settings")) return false;
    return signInToSpotify(deps);
  });

  ipcMain.handle("connect:cancelSignIn", event => {
    if (!context.senderIs(event, "settings")) return false;
    cancelSpotifySignIn(deps);
    return true;
  });

  ipcMain.handle("connect:signOut", event => {
    if (!context.senderIs(event, "settings")) return false;
    return signOutOfSpotify(deps);
  });
}
