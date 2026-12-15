import { ipcMain, type WebContentsView } from "electron";
import log from "electron-log";
import type { AppContext } from "./app-context";
import { isPlayerPage } from "./music-access";
import type { AudioOutputDevice, AudioOutputList } from "../shared/store/schema";

// OWNER: settings-audio agent. Audio output device selection for the built-in web player.
//
//   audioOutput:list   invoke () => AudioOutputList   settings window
//
// Chromium media device IDs are salted per origin and partition, so the list has to come from the
// player view itself (open.spotify.com in persist:spotify) and the saved ID only works there. Both
// listing and applying run in a private isolated world of the player view: the page cannot see or
// patch it, nothing is exposed to the page, and no audio is processed (Widevine output cannot pass
// through Web Audio, so only HTMLMediaElement.setSinkId is used).
//
// Elements in the document are switched here. The web player may also play through a media element
// that is not attached to the document, which only the page's preload can reach, so every change is
// also sent to the view as "playerView:setAudioOutput" (deviceId: string, "" = system default).
//
// Connect mode has no player view; output there is chosen in the official Spotify app or the OS.

/** Isolated world used only by this module. Must differ from the preload's world (999). */
const AUDIO_WORLD_ID = 1873;
const DEVICE_ID = /^[A-Za-z0-9_=+/.-]{1,256}$/;
const MAX_DEVICES = 64;
const LIST_TIMEOUT_MS = 4000;

const listScript = `(async () => {
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.enumerateDevices !== "function") return [];
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter(device => device.kind === "audiooutput").map(device => ({ deviceId: device.deviceId, label: device.label }));
})()`;

function applyScript(deviceId: string): string {
  // deviceId is validated against DEVICE_ID (or empty) before it is embedded.
  return `(() => {
  const state = (globalThis.__spotlightAudioOutput ??= { id: "", installed: false });
  state.id = ${JSON.stringify(deviceId)};
  const apply = element => {
    if (!(element instanceof HTMLMediaElement) || typeof element.setSinkId !== "function" || element.sinkId === state.id) return;
    element.setSinkId(state.id).catch(() => {});
  };
  if (!state.installed) {
    state.installed = true;
    for (const type of ["play", "loadedmetadata"]) document.addEventListener(type, event => apply(event.target), true);
  }
  document.querySelectorAll("audio, video").forEach(apply);
  return true;
})()`;
}

/** Sanitises what the view reported. Exported for tests. */
export function sanitizeAudioOutputs(input: unknown): AudioOutputDevice[] {
  if (!Array.isArray(input)) return [];
  const devices: AudioOutputDevice[] = [];
  const seen = new Set<string>();
  for (const entry of input) {
    if (!entry || typeof entry !== "object") continue;
    const { deviceId, label } = entry as Record<string, unknown>;
    // "default" is offered as "System default" (null) by the settings window.
    if (typeof deviceId !== "string" || deviceId === "default" || !DEVICE_ID.test(deviceId) || seen.has(deviceId)) continue;
    seen.add(deviceId);
    const name = typeof label === "string" ? label.replace(/\s+/g, " ").trim().slice(0, 120) : "";
    devices.push({ deviceId, label: name || (deviceId === "communications" ? "Communications device" : `Output device ${devices.length + 1}`) });
    if (devices.length >= MAX_DEVICES) break;
  }
  return devices;
}

/** The value applied to media elements: "" (system default) or a validated device ID. Exported for tests. */
export function sinkIdFor(setting: unknown): string {
  return typeof setting === "string" && DEVICE_ID.test(setting) ? setting : "";
}

function liveView(context: AppContext): WebContentsView | null {
  if (context.playback.mode !== "web") return null;
  const view = context.getPlayerView();
  // Device IDs are per origin: only talk to the web player itself, never a sign-in page.
  return view && !view.webContents.isDestroyed() && isPlayerPage(view.webContents.getURL()) ? view : null;
}

export async function listAudioOutputs(context: AppContext): Promise<AudioOutputList> {
  const view = liveView(context);
  if (!view) return { available: false, devices: [] };
  let timer: NodeJS.Timeout | undefined;
  try {
    const result = await Promise.race([
      view.webContents.executeJavaScriptInIsolatedWorld(AUDIO_WORLD_ID, [{ code: listScript }]),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("timed out")), LIST_TIMEOUT_MS);
      })
    ]);
    return { available: true, devices: sanitizeAudioOutputs(result) };
  } catch (error) {
    log.warn("Could not list audio outputs", error instanceof Error ? error.message : "");
    return { available: false, devices: [] };
  } finally {
    clearTimeout(timer);
  }
}

export function applyAudioOutput(context: AppContext): void {
  const view = liveView(context);
  if (!view) return;
  const deviceId = sinkIdFor(context.store.get("playback.audioOutputDeviceId"));
  view.webContents.send("playerView:setAudioOutput", deviceId);
  view.webContents.executeJavaScriptInIsolatedWorld(AUDIO_WORLD_ID, [{ code: applyScript(deviceId) }]).catch(() => {
    log.warn("Could not apply the audio output device");
  });
}

export function registerAudioOutput(context: AppContext): void {
  ipcMain.handle("audioOutput:list", async event => {
    if (!context.senderIs(event, "settings")) return { available: false, devices: [] } satisfies AudioOutputList;
    return listAudioOutputs(context);
  });

  // An additional listener next to the shell's own: (re)apply whenever the web player (re)loads.
  ipcMain.on("playerView:loaded", event => {
    if (context.senderIs(event, "playerView")) applyAudioOutput(context);
  });

  context.store.onDidChange("playback", (next, previous) => {
    if (next?.audioOutputDeviceId !== previous?.audioOutputDeviceId) applyAudioOutput(context);
  });
}
