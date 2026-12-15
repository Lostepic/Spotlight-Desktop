import { ipcMain } from "electron";
import playerStateStore from "../player-state-store";
import type { AppContext } from "../app-context";
import { BrowsePage, CommandResult, isSpotifyUri, parsePlayerCommand, PlayerSnapshot } from "../../shared/playback";

// OWNER: ui agent. Renderer-facing playback channels for the desktop UI (main window).
//
//   playback:execute      send    (command: PlayerCommand)           main window
//   playback:getState     invoke  () => PlayerSnapshot               main window, settings window
//   playback:state        push    (snapshot: PlayerSnapshot)         to main window on every change
//   playback:search       invoke  (query: string) => BrowseResult    main window
//   playback:browse       invoke  (page: BrowsePage) => BrowseResult main window
//   playback:listDevices  invoke  () => PlaybackDevice[]             main window, settings window
//   playback:executeChecked invoke (command: PlayerCommand) => CommandResult   main window: like playback:execute but answers
//                                                                    {ok, message?} (Add to queue, Play on picker). Add to queue is
//                                                                    {type: "addToQueue", uri}.
//   playback:getContextItems invoke (uri: string, offset?: number) => ContextItemsPage | null   main window: tracks of an album /
//                                                                    playlist, albums of an artist, Liked Songs (see ContextItemsPage)

const browsePages = new Set<BrowsePage>(["home", "explore", "library"]);
export const PLAYBACK_QUERY_LIMIT = 200;

export function registerPlaybackIpc(context: AppContext): void {
  ipcMain.on("playback:execute", (event, input: unknown) => {
    if (!context.senderIs(event, "main")) return;
    const command = parsePlayerCommand(input);
    if (command) void context.playback.execute(command);
  });

  ipcMain.handle("playback:executeChecked", async (event, input: unknown): Promise<CommandResult> => {
    if (!context.senderIs(event, "main")) return { ok: false, message: "Not allowed." };
    const command = parsePlayerCommand(input);
    if (!command) return { ok: false, message: "That command is not valid." };
    return context.playback.executeChecked(command);
  });

  ipcMain.handle("playback:getContextItems", async (event, uri: unknown, offset?: unknown) => {
    if (!context.senderIs(event, "main") || !isSpotifyUri(uri)) return null;
    const start = typeof offset === "number" && Number.isSafeInteger(offset) && offset >= 0 && offset <= 100_000 ? offset : 0;
    return context.playback.getContextItems(uri, start);
  });

  ipcMain.handle("playback:libraryContains", async (event, uris: unknown) => {
    if (!context.senderIs(event, "main") || !Array.isArray(uris) || uris.length === 0 || uris.length > 200) return null;
    if (!uris.every(uri => isSpotifyUri(uri))) return null;
    return context.playback.libraryContains(uris as string[]);
  });

  ipcMain.handle("playback:setSaved", async (event, uri: unknown, saved: unknown): Promise<CommandResult> => {
    if (!context.senderIs(event, "main") || !isSpotifyUri(uri) || typeof saved !== "boolean") return { ok: false, message: "Not allowed." };
    return context.playback.setSaved(uri, saved);
  });

  ipcMain.handle("playback:getState", event => {
    if (!context.senderIs(event, "main") && !context.senderIs(event, "settings")) return null;
    return playerStateStore.getState();
  });

  ipcMain.handle("playback:search", async (event, query: unknown) => {
    if (!context.senderIs(event, "main") || typeof query !== "string") return null;
    const trimmed = query.trim();
    if (!trimmed || trimmed.length > PLAYBACK_QUERY_LIMIT) return null;
    return context.playback.search(trimmed);
  });

  ipcMain.handle("playback:browse", async (event, page: unknown) => {
    if (!context.senderIs(event, "main") || !browsePages.has(page as BrowsePage)) return null;
    return context.playback.browse(page as BrowsePage);
  });

  ipcMain.handle("playback:listDevices", async event => {
    if (!context.senderIs(event, "main") && !context.senderIs(event, "settings")) return [];
    return context.playback.listDevices();
  });

  playerStateStore.addEventListener((state: PlayerSnapshot) => {
    const window = context.getMainWindow();
    if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send("playback:state", state);
  });
}
