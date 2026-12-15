import { safeStorage } from "electron";
import Conf from "conf";
import type { StoreSchema } from "~shared/store/schema";
import { LASTFM_CREDENTIAL_PATTERN } from "../../../shared/integrations/lastfm";
import type { LastFmCredentials, LastFmSession } from "./client";

// The API key is stored in clear text (Last.fm treats it as public). The shared secret and the session key
// are encrypted with safeStorage and never leave the main process.

function decrypt(value: unknown): string | null {
  if (typeof value !== "string" || !value || !safeStorage.isEncryptionAvailable()) return null;
  try {
    return safeStorage.decryptString(Buffer.from(value, "hex"));
  } catch {
    // Never log storage errors: they can include the ciphertext.
    return null;
  }
}

function encrypt(value: string): string {
  return safeStorage.encryptString(value).toString("hex");
}

export function readLastFmCredentials(store: Conf<StoreSchema>): LastFmCredentials | null {
  const apiKey = store.get("integrations.lastFmApiKey");
  const apiSecret = decrypt(store.get("integrations.lastFmApiSecret"));
  if (typeof apiKey !== "string" || !LASTFM_CREDENTIAL_PATTERN.test(apiKey) || !apiSecret) return null;
  return { apiKey, apiSecret };
}

export function readLastFmSession(store: Conf<StoreSchema>): LastFmSession | null {
  const credentials = readLastFmCredentials(store);
  const sessionKey = decrypt(store.get("integrations.lastFmSessionKey"));
  return credentials && sessionKey ? { ...credentials, sessionKey } : null;
}

/** Saves the API account. A session belongs to one API key, so changing the key signs out. */
export function writeLastFmCredentials(store: Conf<StoreSchema>, credentials: LastFmCredentials | null): void {
  const integrations = store.get("integrations");
  const apiKey = credentials ? credentials.apiKey.toLowerCase() : "";
  const keyChanged = apiKey !== integrations.lastFmApiKey;
  store.set("integrations", {
    ...integrations,
    lastFmApiKey: apiKey,
    lastFmApiSecret: credentials ? encrypt(credentials.apiSecret.toLowerCase()) : null,
    ...(keyChanged || !credentials ? { lastFmSessionKey: null, lastFmUsername: null } : {})
  });
}

export function writeLastFmSession(store: Conf<StoreSchema>, session: { sessionKey: string; username: string } | null): void {
  const integrations = store.get("integrations");
  store.set("integrations", {
    ...integrations,
    lastFmSessionKey: session ? encrypt(session.sessionKey) : null,
    lastFmUsername: session ? session.username.slice(0, 64) : null
  });
}
