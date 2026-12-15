// Discord application of Spotlight Desktop (we cannot reuse YouTube Music Desktop's id).
// Register one at https://discord.com/developers/applications named "Spotlight Desktop", upload
// config/icons/spotlight-1024.png as the Rich Presence art asset "spotlight", and put its application id
// (public, not a secret) here. See docs/INTEGRATIONS.md. Users can override it with the setting
// integrations.discordClientId. While both are empty the integration stays idle (status "no-client-id").
export const DISCORD_CLIENT_ID = "";
