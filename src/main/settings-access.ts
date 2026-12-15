import type { SettingsSnapshot, StoreSchema } from "../shared/store/schema";

// Keep credentials, playback history and internal state out of both IPC reads and change events.
export function settingsSnapshot({ general, appearance, playback, shortcuts, connect, integrations }: Readonly<StoreSchema>): SettingsSnapshot {
  const { listenBrainzToken, lastFmSessionKey, ...visible } = integrations;
  delete visible.companionServerAuthTokens;
  const { refreshToken, ...visibleConnect } = connect;
  return {
    general,
    appearance,
    playback,
    shortcuts,
    connect: { ...visibleConnect, hasRefreshToken: !!refreshToken },
    integrations: { ...visible, hasListenBrainzToken: !!listenBrainzToken, hasLastFmSession: !!lastFmSessionKey }
  };
}

/** Settings whose values are objects/nullable and are written one at a time through settings:set with their own validation. */
export const individualSettings = new Set([
  "appearance.customCSSPath",
  "integrations.pluginPermissionGrants",
  "playback.audioOutputDeviceId",
  "connect.preferredDeviceId"
]);

const derivedFields = new Set(["hasListenBrainzToken", "hasLastFmSession", "hasRefreshToken"]);

/** Validates a value for one of the individualSettings. Returns undefined to reject. */
export function validateIndividualSetting(key: string, value: unknown): unknown {
  switch (key) {
    case "appearance.customCSSPath":
      return value === null || (typeof value === "string" && value.length <= 4096) ? value : undefined;
    case "playback.audioOutputDeviceId":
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
      if (setting === "playback.mode") {
        if (input === "web" || input === "connect") next[field] = input;
      } else if (setting === "connect.clientId") {
        if (typeof input === "string" && /^[A-Za-z0-9]{0,64}$/.test(input.trim())) next[field] = input.trim();
      } else if (!individualSettings.has(setting) && typeof input === typeof (fields as Record<string, unknown>)[field]) next[field] = input;
    }
    sections.push([key, next]);
  }
  return Object.fromEntries(sections);
}
