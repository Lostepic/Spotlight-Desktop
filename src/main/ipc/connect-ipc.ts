import { ipcMain } from "electron";
import type { AppContext } from "../app-context";
import type { ConnectStatus } from "../../shared/store/schema";

// OWNER: connect agent. Spotify account (Web API) channels, called by the settings window.
//
//   connect:getStatus  invoke () => ConnectStatus      (also mirrored in memoryStore "connectStatus")
//   connect:signIn     invoke () => boolean            starts PKCE in the system browser, loopback redirect on 127.0.0.1
//   connect:signOut    invoke () => boolean            forgets the encrypted refresh token
//
// The Client ID itself is an ordinary setting (connect.clientId) written through settings:setMany.

const signedOut: ConnectStatus = { state: "signedOut" };

export function registerConnectIpc(context: AppContext): void {
  const { memoryStore } = context;
  if (!memoryStore.get("connectStatus")) memoryStore.set("connectStatus", signedOut);

  ipcMain.handle("connect:getStatus", event => {
    if (!context.senderIs(event, "settings") && !context.senderIs(event, "main")) return null;
    return (memoryStore.get("connectStatus") as ConnectStatus | undefined) ?? signedOut;
  });

  ipcMain.handle("connect:signIn", async event => {
    if (!context.senderIs(event, "settings")) return false;
    // Implemented by the connect agent (src/main/spotify-api/**).
    return false;
  });

  ipcMain.handle("connect:signOut", async event => {
    if (!context.senderIs(event, "settings")) return false;
    // Implemented by the connect agent (src/main/spotify-api/**).
    return false;
  });
}
