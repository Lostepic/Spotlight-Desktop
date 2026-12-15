import { ipcMain } from "electron";
import log from "electron-log";
import playerStateStore from "./player-state-store";
import type { AppContext } from "./app-context";
import { collectPages, getSpotifyAccount, describeError, isSpotifyApiError, playlistItem, type SpotifyAccountDeps } from "./spotify-api";
import type { ApiSimplePlaylist } from "./spotify-api/types";
import { isSpotifyUri, type MediaItem } from "../shared/playback";
import type { PlaylistToolsResult } from "../shared/palette";

// OWNER: power-features. "Add current song to playlist…" for the command palette, through the
// Spotify Web API account used for playback control (works once signed in).
//
// Endpoints (checked against the February 2026 Web API changes; available to Personal-tier apps):
//   GET  /me/playlists                 list the user's playlists (owned + followed; filtered below)
//   POST /playlists/{id}/items         add items (replaces the removed POST /playlists/{id}/tracks)
// Scopes: playlist-modify-private and playlist-modify-public must be added to SPOTIFY_SCOPES
// (src/main/spotify-api/pkce.ts). Accounts signed in before that get 403 and are asked to sign in again.
//
//   playlists:listWritable  invoke  () => PlaylistToolsResult<MediaItem[]>                main window
//   playlists:addCurrent    invoke  (playlistUri: string) => PlaylistToolsResult<{title}>  main window
//   playlists:addUri        invoke  (playlistUri: string, itemUri: string) => PlaylistToolsResult<{title}>  main window
//                           Adds a song or episode (spotify:track|episode:<id>), or every song of an album (spotify:album:<id>, first
//                           100), to one of the user's writable playlists. The playlist must be in the writable list
//                           (own or collaborative), checked in main; the renderer never gets to pick an arbitrary playlist.

export const PLAYLIST_MODIFY_SCOPES = ["playlist-modify-private", "playlist-modify-public"] as const;
const PAGE_SIZE = 50;
const MAX_PAGES = 4;
/** Spotify adds at most 100 items per request. */
const ADD_MAX_ITEMS = 100;
/** How long the writable playlist list used to validate addUri stays valid. */
const WRITABLE_CACHE_MS = 2 * 60_000;
const PLAYLIST_URI = /^spotify:playlist:([A-Za-z0-9]{22})$/;
const PLAYABLE_URI = /^spotify:(track|episode):[A-Za-z0-9]{22}$/;
const ALBUM_URI = /^spotify:album:([A-Za-z0-9]{22})$/;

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
  message: "Sign in to Spotify in Settings → Spotify account to add songs to playlists.",
  reauth: true
});

function failure(error: unknown): PlaylistToolsResult<never> {
  if (isSpotifyApiError(error, "FORBIDDEN") || isSpotifyApiError(error, "UNAUTHORIZED")) {
    return {
      ok: false,
      message:
        "Spotify did not allow this change. Sign in again in Settings → Spotify account to grant playlist editing, and check that the playlist is yours.",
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
    const { items: playlists } = await collectPages<WritablePlaylist>(offset => account.api.getMyPlaylists(PAGE_SIZE, offset), PAGE_SIZE, MAX_PAGES);
    return { ok: true, value: writablePlaylists(playlists, userId) };
  } catch (error) {
    log.warn("Playlist tools: listing playlists failed", describeError(error));
    return failure(error);
  }
}

async function postItems(deps: SpotifyAccountDeps, playlistId: string, resolveUris: () => Promise<string[]>): Promise<PlaylistToolsResult<{ title: string }>> {
  const account = getSpotifyAccount(deps);
  if (!account.isSignedIn()) return notSignedIn();
  try {
    const uris = (await resolveUris()).slice(0, ADD_MAX_ITEMS);
    if (!uris.length) return { ok: false, message: "There are no songs to add." };
    await account.api.request("POST", `/playlists/${playlistId}/items`, { body: { uris } });
    return { ok: true, value: { title: playerStateStore.getState().track?.title ?? "" } };
  } catch (error) {
    log.warn("Playlist tools: adding to playlist failed", describeError(error));
    return failure(error);
  }
}

/** Adds the song that is playing now (the caller passes its URI from the player state) to a playlist. */
export async function addToPlaylist(deps: SpotifyAccountDeps, playlistUri: string, itemUri: string): Promise<PlaylistToolsResult<{ title: string }>> {
  const playlistId = playlistIdFromUri(playlistUri);
  if (!playlistId) return { ok: false, message: "That playlist cannot be changed." };
  if (!PLAYABLE_URI.test(itemUri)) return { ok: false, message: "The current song is not known yet. Try again in a moment." };
  return postItems(deps, playlistId, async () => [itemUri]);
}

let writableCache: { at: number; userId: string; uris: Set<string> } | null = null;

/** Adds any song, episode or album to a playlist, after checking in main that the playlist is one the user may change. */
export async function addUriToPlaylist(deps: SpotifyAccountDeps, playlistUri: string, itemUri: string): Promise<PlaylistToolsResult<{ title: string }>> {
  if (!playlistIdFromUri(playlistUri)) return { ok: false, message: "That playlist cannot be changed." };
  if (!PLAYABLE_URI.test(itemUri) && !ALBUM_URI.test(itemUri)) return { ok: false, message: "That cannot be added to a playlist." };
  const account = getSpotifyAccount(deps);
  if (!account.isSignedIn()) return notSignedIn();
  const userId = account.userProfile?.id ?? "";
  if (!writableCache || writableCache.userId !== userId || Date.now() - writableCache.at > WRITABLE_CACHE_MS || !writableCache.uris.has(playlistUri)) {
    const listed = await listWritablePlaylists(deps);
    if (listed.ok === false) return { ok: false, message: listed.message, ...(listed.reauth ? { reauth: true } : {}) };
    writableCache = { at: Date.now(), userId, uris: new Set(listed.value.map(item => item.uri)) };
  }
  if (!writableCache.uris.has(playlistUri)) return { ok: false, message: "You can only add to your own or collaborative playlists." };
  // An album is added as its songs (Spotify has no "add album to playlist").
  const albumId = ALBUM_URI.exec(itemUri)?.[1];
  const playlistId = playlistIdFromUri(playlistUri) as string;
  return postItems(deps, playlistId, async () => {
    if (!albumId) return [itemUri];
    const tracks = await account.api.getAlbumTracks(albumId, ADD_MAX_ITEMS, 0);
    return (tracks?.items ?? []).map(track => track?.uri).filter((uri): uri is string => !!uri && PLAYABLE_URI.test(uri));
  });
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
  ipcMain.handle("playlists:addUri", async (event, playlistUri: unknown, itemUri: unknown) => {
    if (!context.senderIs(event, "main")) return { ok: false, message: "Not allowed." };
    if (typeof playlistUri !== "string" || typeof itemUri !== "string") return { ok: false, message: "That cannot be added to a playlist." };
    return addUriToPlaylist(deps, playlistUri, itemUri);
  });
}
