import type { SettingsSnapshot, StoreSchema } from "../shared/store/schema";
import { ENGINE_DEFAULT_DEVICE_NAME, normalizeDeviceName } from "../shared/engine";

// Keep credentials, playback history and internal state out of both IPC reads and change events.
export function settingsSnapshot({
  general,
  appearance,
  playback,
  engine,
  audio,
  shortcuts,
  connect,
  integrations,
  lyrics,
  history,
  sleepTimer,
  ambient
}: Readonly<StoreSchema>): SettingsSnapshot {
  const { listenBrainzToken, lastFmSessionKey, lastFmApiSecret, ...visible } = integrations;
  delete visible.companionServerAuthTokens;
  const { refreshToken, ...visibleConnect } = connect;
  return {
    general,
    appearance,
    // Only current fields: stores from before the built-in engine may still hold playback.mode and similar.
    playback: {
      continueWhereYouLeftOff: playback?.continueWhereYouLeftOff !== false,
      continueWhereYouLeftOffPaused: playback?.continueWhereYouLeftOffPaused !== false,
      enableSpeakerFill: playback?.enableSpeakerFill === true,
      progressInTaskbar: playback?.progressInTaskbar === true
    },
    engine: {
      enabled: engine?.enabled !== false,
      deviceName: normalizeDeviceName(engine?.deviceName) ?? ENGINE_DEFAULT_DEVICE_NAME,
      autoActivate: engine?.autoActivate !== false,
      volume: typeof engine?.volume === "number" ? engine.volume : 100
    },
    audio: { outputDeviceId: typeof audio?.outputDeviceId === "string" ? audio.outputDeviceId : null },
    shortcuts,
    // Feature sections added in 0.2.0. Older stores (and tests) may not have them yet.
    lyrics: { enabled: lyrics?.enabled === true },
    history: { enabled: history?.enabled !== false },
    sleepTimer: { fadeSeconds: typeof sleepTimer?.fadeSeconds === "number" ? sleepTimer.fadeSeconds : 30 },
    ambient: { idleMinutes: typeof ambient?.idleMinutes === "number" ? ambient.idleMinutes : 10 },
    connect: { ...visibleConnect, hasRefreshToken: !!refreshToken },
    integrations: { ...visible, hasListenBrainzToken: !!listenBrainzToken, hasLastFmSession: !!lastFmSessionKey, hasLastFmApiSecret: !!lastFmApiSecret }
  };
}

/** Settings whose values are objects/nullable and are written one at a time through settings:set with their own validation. */
export const individualSettings = new Set([
  "appearance.customCSSPath",
  "integrations.pluginPermissionGrants",
  "audio.outputDeviceId",
  "connect.preferredDeviceId"
]);

const derivedFields = new Set(["hasListenBrainzToken", "hasLastFmSession", "hasLastFmApiSecret", "hasRefreshToken"]);

/** Validates a value for one of the individualSettings. Returns undefined to reject. */
export function validateIndividualSetting(key: string, value: unknown): unknown {
  switch (key) {
    case "appearance.customCSSPath":
      return value === null || (typeof value === "string" && value.length <= 4096) ? value : undefined;
    case "audio.outputDeviceId":
    case "connect.preferredDeviceId":
      return value === null || (typeof value === "string" && /^[A-Za-z0-9_=+/.-]{1,256}$/.test(value)) ? value : undefined;
    case "integrations.pluginPermissionGrants": {
      if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
      const entries = Object.entries(value as Record<string, unknown>);
      if (entries.length > 200) return undefined;
      const result: Record<string, string[]> = {};
      for (const [id, grants] of entries) {
        if (!/^[a-z0-9._-]{1,64}$/i.test(id) || !Array.isArray(grants) || !grants.every(grant => typeof grant === "string" && grant.length <= 64))
          return undefined;
        result[id] = grants.slice(0, 32);
      }
      return result;
    }
    default:
      return undefined;
  }
}

/** Integer settings and their allowed range. Other numbers from the settings window are rejected. */
export const integerRanges: Readonly<Record<string, readonly [number, number]>> = {
  "appearance.zoom": [50, 200],
  "appearance.trayIconStyle": [0, 2],
  "appearance.themePreset": [0, 3],
  "integrations.discordActivityDisplay": [0, 2],
  "shortcuts.volumeDelta": [1, 20],
  "sleepTimer.fadeSeconds": [0, 120],
  "ambient.idleMinutes": [0, 240],
  "engine.volume": [0, 100]
};

/** Longest accepted string for ordinary string settings. */
const MAX_SETTING_STRING = 256;

/**
 * A global shortcut in Electron accelerator format (CmdOrCtrl+Shift+Right), or empty for "not set". Only the shape is
 * checked here (printable, no whitespace, a handful of parts); Electron decides whether the combination can be registered.
 */
export function isAcceleratorString(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (value === "") return true;
  // Printable, no whitespace or control characters (U+0000-U+001F, U+007F).
  return value.length <= 64 && value.split("+").length <= 7 && [...value].every(char => char > "\u0020" && char !== "\u007f");
}

// Merge only visible fields against current main-process data. An older settings
// window must never write back its copy of the pairing list or service token.
export function mergeSettings(current: StoreSchema, defaults: StoreSchema, changes: Partial<SettingsSnapshot>): Partial<StoreSchema> {
  const allowed = settingsSnapshot(defaults);
  const sections = [];
  for (const [key, values] of Object.entries(changes)) {
    if (!Object.hasOwn(allowed, key) || !values || typeof values !== "object" || Array.isArray(values)) continue;
    const fields = allowed[key as keyof SettingsSnapshot];
    const next: Record<string, unknown> = { ...current[key as keyof SettingsSnapshot] };
    for (const [field, input] of Object.entries(values)) {
      if (derivedFields.has(field) || !Object.hasOwn(fields, field)) continue;
      const setting = key + "." + field;
      if (setting === "engine.deviceName") {
        const name = normalizeDeviceName(input);
        if (name) next[field] = name;
      } else if (setting === "integrations.discordClientId") {
        if (typeof input === "string" && /^(?:\d{17,20})?$/.test(input.trim())) next[field] = input.trim();
      } else if (setting === "integrations.lastFmApiKey" || setting === "integrations.lastFmUsername") {
        // Written by the Last.fm IPC channels together with the secret and session.
      } else if (setting === "connect.clientId") {
        if (typeof input === "string" && /^[A-Za-z0-9]{0,64}$/.test(input.trim())) next[field] = input.trim();
      } else if (key === "shortcuts" && typeof input === "string") {
        if (isAcceleratorString(input)) next[field] = input;
      } else if (individualSettings.has(setting) || typeof input !== typeof (fields as Record<string, unknown>)[field]) {
        continue;
      } else if (typeof input === "number") {
        const range = integerRanges[setting];
        if (range && Number.isInteger(input) && input >= range[0] && input <= range[1]) next[field] = input;
      } else if (typeof input === "string") {
        if (input.length <= MAX_SETTING_STRING) next[field] = input;
      } else if (typeof input === "boolean") next[field] = input;
    }
    sections.push([key, next]);
  }
  return Object.fromEntries(sections);
}
