import { ipcMain } from "electron";
import log from "electron-log";
import type { AppContext } from "./app-context";
import type { AudioOutputDevice, AudioOutputList } from "../shared/store/schema";

// Audio output device selection for the built-in engine.
//
//   audioOutput:list   invoke () => AudioOutputList   settings window
//
// Chromium media device IDs are salted per origin and session, so the list has to come from the frame that plays:
// the Web Playback SDK's own https://sdk.scdn.co iframe inside the engine window. EngineHost lists the outputs there
// and applies the saved ID (setting audio.outputDeviceId, followed by the host itself) with HTMLMediaElement.setSinkId
// (src/main/engine/output.ts). No audio is processed (Widevine output cannot pass through Web Audio).
//
// Other Connect devices (the official app, speakers) choose their output themselves.

const DEVICE_ID = /^[A-Za-z0-9_=+/.-]{1,256}$/;
const MAX_DEVICES = 64;

/** Sanitises what the engine reported. Exported for tests. */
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

export async function listAudioOutputs(context: AppContext): Promise<AudioOutputList> {
  try {
    const result = await context.engine.listOutputs();
    return result === null ? { available: false, devices: [] } : { available: true, devices: sanitizeAudioOutputs(result) };
  } catch (error) {
    log.warn("Could not list audio outputs", error instanceof Error ? error.message : "");
    return { available: false, devices: [] };
  }
}

export function registerAudioOutput(context: AppContext): void {
  ipcMain.handle("audioOutput:list", async event => {
    if (!context.senderIs(event, "settings")) return { available: false, devices: [] } satisfies AudioOutputList;
    return listAudioOutputs(context);
  });
}
