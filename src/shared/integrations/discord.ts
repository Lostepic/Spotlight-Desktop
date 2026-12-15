/** A Discord application id (snowflake). Empty means "use the id built into the app". */
export function isDiscordApplicationId(value: unknown): value is string {
  return typeof value === "string" && /^\d{17,20}$/.test(value);
}

/** Where users register their own Discord application to use as the Rich Presence source. */
export const DISCORD_DEVELOPER_PORTAL_URL = "https://discord.com/developers/applications";
