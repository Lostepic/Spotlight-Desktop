import { app, ipcMain, net } from "electron";
import log from "electron-log";
import fs from "fs/promises";
import path from "path";
import type { AppContext } from "../app-context";
import playerStateStore from "../player-state-store";
import type { LyricsState } from "../../shared/lyrics";
import { LyricsCache } from "./cache";
import { LrclibClient, type FetchLike } from "./lrclib";
import { LyricsService } from "./service";

export { LyricsCache } from "./cache";
export { LrclibClient } from "./lrclib";
export { LyricsService, trackToLyricsTrack } from "./service";

// OWNER: lyrics agent. Synced lyrics from LRCLIB for the main window and Small Display.
//
//   lyrics:get      invoke  () => LyricsState     main window; state for the current track
//   lyrics:refresh  send    ()                    main window; forget the cached result and look up again
//   lyrics:update   push    (state: LyricsState)  to the main window whenever the state changes
//
// Setting: lyrics.enabled (boolean, default true). When false no request is sent to LRCLIB.
// Seeking from a tapped line uses the existing playback:execute {type: "seekTo"} channel.

const REPOSITORY_URL = "https://git.aaran.cloud/aaran/Spotlight-Desktop";

let service: LyricsService | null = null;

type LooseStore = {
  get(key: string): unknown;
  onDidChange?(key: string, callback: () => void): () => void;
};

export function lyricsEnabled(context: Pick<AppContext, "store">): boolean {
  const value = (context.store as unknown as LooseStore).get("lyrics.enabled");
  return typeof value === "boolean" ? value : true;
}

export function lyricsUserAgent(version: string): string {
  return `SpotlightDesktop/${version} (+${REPOSITORY_URL})`;
}

export function getLyricsService(): LyricsService | null {
  return service;
}

export function registerLyricsIpc(context: AppContext): LyricsService {
  if (service) return service;
  const logger = (message: string, error?: unknown) => log.warn(message, error ?? "");
  const cache = new LyricsCache({
    file: path.join(app.getPath("userData"), "lyrics-cache.json"),
    fs,
    dirname: path.dirname,
    log: logger
  });
  const client = new LrclibClient({ fetch: net.fetch.bind(net) as unknown as FetchLike, userAgent: lyricsUserAgent(app.getVersion()) });
  const lyrics = new LyricsService({ client, cache, isEnabled: () => lyricsEnabled(context), log: logger });
  service = lyrics;

  const send = (state: LyricsState) => {
    const window = context.getMainWindow();
    if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send("lyrics:update", state);
  };
  lyrics.on("update", send);

  ipcMain.handle("lyrics:get", event => {
    if (!context.senderIs(event, "main")) return null;
    return lyrics.getState();
  });

  ipcMain.on("lyrics:refresh", event => {
    if (!context.senderIs(event, "main")) return;
    void lyrics.refresh();
  });

  (context.store as unknown as LooseStore).onDidChange?.("lyrics.enabled", () => lyrics.settingsChanged());
  app.once("will-quit", () => lyrics.dispose());

  lyrics.attach(playerStateStore);
  return lyrics;
}
