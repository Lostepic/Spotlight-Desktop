export type AuthToken = {
  appId: string;
  appVersion: string;
  appName: string;
  id: string;
  token: string;
  metadata: {
    version: number;
  };
};

export type CompanionSummary = Pick<AuthToken, "id" | "appId" | "appName" | "appVersion">;

/** Prefix of the argument that carries the encoded app name to the authorization window. It must not start with "-" or "/". */
export const COMPANION_APP_NAME_ARGUMENT = "spotlight-companion-app-name=";

/**
 * Default port of the companion server (REST + Socket.IO on 127.0.0.1). It differs from YouTube Music
 * Desktop's 9863 so both apps can run side by side. Clients written for YTMDesktop only need the port changed.
 */
export const COMPANION_SERVER_DEFAULT_PORT = 9873;

/** API versions served by the companion server, see docs/COMPANION-API.md. */
export const COMPANION_API_VERSIONS = ["v1", "v2"] as const;
