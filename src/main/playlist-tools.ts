import { ipcMain } from "electron";
import log from "electron-log";
import playerStateStore from "./player-state-store";
import type { AppContext } from "./app-context";
import { getSpotifyAccount, describeError, isSpotifyApiError, playlistItem, type SpotifyAccountDeps } from "./spotify-api";
import type { ApiPaging, ApiSimplePlaylist } from "./spotify-api/types";
import { isSpotifyUri, type MediaItem } from "../shared/playback";
import type { PlaylistToolsResult } from "../shared/palette";

// OWNER: power-features. "Add current song to playlist…" for the command palette, through the
// Spotify Web API account used by Connect mode (works in either playback mode once signed in).
//
// Endpoints (checked against the February 2026 Web API changes; available to Personal-tier apps):
//   GET  /me/playlists                 list the user's playlists (owned + followed; filtered below)
//   POST /playlists/{id}/items         add items (replaces the removed POST /playlists/{id}/tracks)
// Scopes: playlist-modify-private and playlist-modify-public must be added to SPOTIFY_SCOPES
// (src/main/spotify-api/pkce.ts). Accounts signed in before that get 403 and are asked to sign in again.
//
//   playlists:listWritable  invoke  () => PlaylistToolsResult<MediaItem[]>                main window
//   playlists:addCurrent    invoke  (playlistUri: string) => PlaylistToolsResult<{title}>  main window

export const PLAYLIST_MODIFY_SCOPES = ["playlist-modify-private", "playlist-modify-public"] as const;
const PAGE_SIZE = 50;
const MAX_PAGES = 4;
const PLAYLIST_URI = /^spotify:playlist:([A-Za-z0-9]{22})$/;
const PLAYABLE_URI = /^spotify:(track|episode):[A-Za-z0-9]{22}$/;

type WritablePlaylist = ApiSimplePlaylist & { collaborative?: boolean | null };

/** Playlists the user may add to: their own, plus collaborative ones. */
export function writablePlaylists(playlists: readonly (WritablePlaylist | null | undefined)[], userId: string): MediaItem[] {
  const items: MediaItem[] = [];
  const seen = new Set<string>();
  for (const playlist of playlists) {
    if (!playlist) continue;
    const owned = !!userId && playlist.owner?.id === userId;
    if (!owned && playlist.collaborative !== true) continue;
    const item = playlistItem(playlist);
    if (!item || !isSpotifyUri(item.uri) || seen.has(item.uri)) continue;
    seen.add(item.uri);
    items.push(item);
  }
  return items;
}

/** Spotify id from spotify:playlist:<id>, or null. */
export function playlistIdFromUri(uri: unknown): string | null {
  return typeof uri === "string" ? (PLAYLIST_URI.exec(uri)?.[1] ?? null) : null;
}

const notSignedIn = (): PlaylistToolsResult<never> => ({
  ok: false,
  message: "Sign in to Spotify in Settings → Connect to add songs to playlists.",
  reauth: true
});

function failure(error: unknown): PlaylistToolsResult<never> {
  if (isSpotifyApiError(error, "FORBIDDEN") || isSpotifyApiError(error, "UNAUTHORIZED")) {
    return {
      ok: false,
      message: "Spotify did not allow this change. Sign in again in Settings → Connect to grant playlist editing, and check that the playlist is yours.",
      reauth: true
    };
  }
  return { ok: false, message: describeError(error) };
}

export async function listWritablePlaylists(deps: SpotifyAccountDeps): Promise<PlaylistToolsResult<MediaItem[]>> {
  const account = getSpotifyAccount(deps);
  if (!account.isSignedIn()) return notSignedIn();
  try {
    const userId = account.userProfile?.id || (await account.api.getMe())?.id || "";
    const playlists: WritablePlaylist[] = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const result: ApiPaging<WritablePlaylist> | null = await account.api.getMyPlaylists(PAGE_SIZE, page * PAGE_SIZE);
      const items = result?.items ?? [];
      playlists.push(...items.filter((item): item is WritablePlaylist => !!item));
      if (!result?.next || items.length < PAGE_SIZE) break;
    }
    return { ok: true, value: writablePlaylists(playlists, userId) };
  } catch (error) {
    log.warn("Playlist tools: listing playlists failed", describeError(error));
    return failure(error);
  }
}

export async function addToPlaylist(deps: SpotifyAccountDeps, playlistUri: string, itemUri: string): Promise<PlaylistToolsResult<{ title: string }>> {
  const playlistId = playlistIdFromUri(playlistUri);
  if (!playlistId) return { ok: false, message: "That playlist cannot be changed." };
  if (!PLAYABLE_URI.test(itemUri)) return { ok: false, message: "The current song is not known yet. Try again in a moment." };
  const account = getSpotifyAccount(deps);
  if (!account.isSignedIn()) return notSignedIn();
  try {
    await account.api.request("POST", `/playlists/${playlistId}/items`, { body: { uris: [itemUri] } });
    return { ok: true, value: { title: playerStateStore.getState().track?.title ?? "" } };
  } catch (error) {
    log.warn("Playlist tools: adding to playlist failed", describeError(error));
    return failure(error);
  }
}

export function registerPlaylistToolsIpc(context: AppContext): void {
  const deps: SpotifyAccountDeps = { store: context.store, memoryStore: context.memoryStore };
  ipcMain.handle("playlists:listWritable", async event => {
    if (!context.senderIs(event, "main")) return { ok: false, message: "Not allowed." };
    return listWritablePlaylists(deps);
  });
  ipcMain.handle("playlists:addCurrent", async (event, playlistUri: unknown) => {
    if (!context.senderIs(event, "main")) return { ok: false, message: "Not allowed." };
    if (typeof playlistUri !== "string") return { ok: false, message: "That playlist cannot be changed." };
    // Only the song that is playing now can be added; the renderer never chooses the item URI.
    return addToPlaylist(deps, playlistUri, playerStateStore.getState().track?.uri ?? "");
  });
}
