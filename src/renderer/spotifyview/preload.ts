// Preload for the embedded Spotify web player (open.spotify.com). Runs isolated from the page
// (contextIsolation + sandbox). Nothing is exposed to the page's main world.
//
// OWNER: web-player agent. This is a minimal stub. Expected responsibilities:
//  - Observe the page (DOM + Media Session / media element) and send provider-neutral partial
//    snapshots to the main process on "playerView:snapshot" (see src/shared/playback.ts).
//  - Execute PlayerCommand objects received on "playerView:execute".
//  - Apply the audio output device (HTMLMediaElement.setSinkId) from settings.playback.audioOutputDeviceId.
// Never route audio through Web Audio (Widevine-protected output cannot be processed), and never
// block, skip or mute ads.

import { ipcRenderer } from "electron";
import type { PlayerCommand } from "~shared/playback";

window.addEventListener("DOMContentLoaded", () => {
  ipcRenderer.send("playerView:loaded");
});

ipcRenderer.on("playerView:execute", (_event, command: PlayerCommand) => {
  // Implemented by the web-player agent.
  void command;
});
