// The engine page (hidden window). OWNER: engine agent.
//
// STUB from the foundation pass: it reports that the page loaded and acknowledges commands, but does not load the
// SDK yet. The engine agent implements:
//   1. Load ENGINE_SDK_URL with a <script> element and wait for window.onSpotifyWebPlaybackSDKReady.
//   2. new Spotify.Player({ name: config.deviceName, volume: config.volume, getOAuthToken: cb => bridge.getToken().then(t => t && cb(t)) })
//   3. Forward "ready"/"not_ready" (device_id), "player_state_changed" (trimmed EnginePlayerState),
//      initialization/authentication/account/playback errors and "autoplay_failed" through bridge.emit.
//   4. Run EngineCommand: connect, disconnect, setVolume, setName, activateElement, setSinkId, listOutputs.
// Never process the SDK's audio (no Web Audio), never capture it, never skip or block ads.

import { ENGINE_SDK_URL, type EngineCommand } from "../../shared/engine";

const bridge = window.spotlightEngine;

function handleCommand(command: EngineCommand): void {
  switch (command.type) {
    case "listOutputs":
      // Answer so main does not wait for the timeout; the real list comes from navigator.mediaDevices.
      bridge.emit({ type: "outputs", requestId: command.requestId, devices: [] });
      break;
    default:
      // connect, disconnect, setVolume, setName, activateElement, setSinkId: implemented with the SDK player.
      break;
  }
}

if (bridge) {
  bridge.onCommand(handleCommand);
  bridge.emit({ type: "loaded" });
  void ENGINE_SDK_URL;
}
