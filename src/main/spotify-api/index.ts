// Spotify Web API layer (control and metadata for every device, including the built-in engine). See docs/ARCHITECTURE.md, "Connect".
//
// Main-side surface for other areas (IPC, settings, tray):
//   getSpotifyAccount(deps)          the app-wide SpotifyAccount (sign-in, tokens, status, api client)
//   getConnectStatus(deps)           ConnectStatus (also mirrored in memoryStore "connectStatus")
//   signInToSpotify(deps)            starts PKCE in the default browser; resolves true once signed in
//   cancelSpotifySignIn(deps)        aborts a pending sign-in
//   signOutOfSpotify(deps)           forgets the stored session
//   listSpotifyDevices(deps)         Connect devices (including the built-in engine)
//   transferSpotifyPlayback(deps, deviceId, play?)
//   SPOTIFY_REDIRECT_URI             the redirect URI users must register in their Spotify app

import { getSpotifyAccount, type SpotifyAccountDeps } from "./account";
import { mapDevice } from "./mapping";
import { isSpotifyApiError } from "./errors";
import { DEFAULT_REDIRECT_URI } from "./pkce";
import type { PlaybackDevice } from "../../shared/playback";
import type { ConnectStatus } from "../../shared/store/schema";

export * from "./errors";
export * from "./mapping";
export * from "./pkce";
export { SpotifyApiClient, SEARCH_LIMIT_MAX, LIBRARY_URIS_MAX, MAX_PAGES, collectPages } from "./client";
export { getSpotifyAccount, SpotifyAccount } from "./account";
export type { SpotifyAccountDeps, SpotifyProfile } from "./account";
export type { TokenSet } from "./tokens";

export const SPOTIFY_REDIRECT_URI = DEFAULT_REDIRECT_URI;

export function getConnectStatus(deps: SpotifyAccountDeps): ConnectStatus {
  return getSpotifyAccount(deps).status;
}

export function signInToSpotify(deps: SpotifyAccountDeps): Promise<boolean> {
  return getSpotifyAccount(deps).signIn();
}

export function cancelSpotifySignIn(deps: SpotifyAccountDeps): void {
  getSpotifyAccount(deps).cancelSignIn();
}

export function signOutOfSpotify(deps: SpotifyAccountDeps): boolean {
  return getSpotifyAccount(deps).signOut();
}

export async function listSpotifyDevices(deps: SpotifyAccountDeps): Promise<PlaybackDevice[]> {
  const account = getSpotifyAccount(deps);
  if (!account.isSignedIn()) return [];
  try {
    return (await account.api.getDevices()).map(device => mapDevice(device)).filter((device): device is PlaybackDevice => !!device);
  } catch {
    return [];
  }
}

export async function transferSpotifyPlayback(deps: SpotifyAccountDeps, deviceId: string, play?: boolean): Promise<boolean> {
  const account = getSpotifyAccount(deps);
  if (!account.isSignedIn() || !/^[A-Za-z0-9_-]{1,128}$/.test(deviceId)) return false;
  try {
    await account.api.transferPlayback(deviceId, play);
    return true;
  } catch (error) {
    if (isSpotifyApiError(error)) account.setIssue(error.code === "PREMIUM_REQUIRED" ? "premiumRequired" : undefined);
    return false;
  }
}
