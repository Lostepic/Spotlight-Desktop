/** A Discord application id (snowflake). Empty means "use the id built into the app". */
export function isDiscordApplicationId(value: unknown): value is string {
  return typeof value === "string" && /^\d{17,20}$/.test(value);
}

/** Where users register their own Discord application to use as the Rich Presence source. */
export const DISCORD_DEVELOPER_PORTAL_URL = "https://discord.com/developers/applications";

/**
 * Connection state of the Discord Rich Presence integration.
 * - disabled: the integration is off
 * - no-client-id: neither integrations.discordClientId nor the built-in id is set
 * - connecting: first connection attempt in progress
 * - connected: handshake accepted, activities are being sent
 * - not-running: no Discord client answered on the local IPC pipe (retrying with backoff)
 * - invalid-client-id: Discord rejected the application id (retrying slowly)
 */
export type DiscordPresenceStatus = "disabled" | "no-client-id" | "connecting" | "connected" | "not-running" | "invalid-client-id";

export const DISCORD_PRESENCE_STATUS_TEXT: Record<DiscordPresenceStatus, string> = {
  "disabled": "Off",
  "no-client-id": "No Discord application ID is set",
  "connecting": "Connecting to Discord...",
  "connected": "Connected to Discord",
  "not-running": "Discord is not running. Reconnecting automatically.",
  "invalid-client-id": "Discord rejected the application ID"
};

/** Result of discord:testPresence. On success a sample activity is shown for 10 seconds. */
export type DiscordTestResult = { ok: true } | { ok: false; status: DiscordPresenceStatus };
