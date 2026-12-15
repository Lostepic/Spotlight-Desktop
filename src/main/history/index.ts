import { app, BrowserWindow, dialog, ipcMain } from "electron";
import fsp from "fs/promises";
import path from "path";
import log from "electron-log";
import type Conf from "conf";
import type { AppContext, IpcEvent } from "../app-context";
import playerStateStore from "../player-state-store";
import { getSpotifyAccount } from "../spotify-api";
import {
  dayKey,
  isHistoryRange,
  type HistoryExportFormat,
  type HistoryRange,
  type HistoryStats,
  type HistorySummary,
  type SpotifyTopSummary
} from "../../shared/history";
import { computeStats, firstPlays, type FirstPlays } from "./aggregate";
import { HistoryRecorder, type SnapshotSource } from "./recorder";
import { fetchSpotifyTop, type SpotifyTopSource } from "./spotify-top";
import { historyToCsv, HistoryStore } from "./store";

// OWNER: history agent. Local listening history and "Wrapped anytime" stats.
//
//   history:getStats      invoke (range: HistoryRange) => HistoryStats | null     main, settings
//   history:getSummary    invoke () => HistorySummary | null                       main, settings
//   history:fromSpotify   invoke (range) => SpotifyTopSummary | null               main (Spotify's own top lists, cached 5 min)
//   history:clear         invoke () => boolean   asks in a native dialog first     main, settings
//   history:export        invoke ("csv" | "json") => boolean   native save dialog  main, settings
//   history:saveWrapped   invoke (pngDataUrl) => boolean       native save dialog  main
//   history:changed       push to the main and settings windows after plays are recorded or history is cleared
//
// Setting: history.enabled (default true). Files: <userData>/history/plays-YYYY-MM.jsonl.

export * from "./aggregate";
export * from "./recorder";
export * from "./spotify-top";
export * from "./store";

const SPOTIFY_CACHE_MS = 5 * 60_000;
const CHANGED_DEBOUNCE_MS = 1_500;
const MAX_PNG_BYTES = 12 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

type HistorySettings = { history?: { enabled?: boolean } };

export type HistoryServiceOptions = {
  directory: string;
  /** history.enabled; missing means enabled. */
  isEnabled: () => boolean;
  spotify?: () => SpotifyTopSource | null;
};

export class HistoryService {
  public readonly store: HistoryStore;
  public readonly recorder: HistoryRecorder;
  private statsCache = new Map<string, HistoryStats>();
  private firsts: { version: number; value: FirstPlays } | null = null;
  private spotifyCache = new Map<string, { at: number; value: SpotifyTopSummary }>();
  private quitting = false;

  constructor(private readonly options: HistoryServiceOptions) {
    this.store = new HistoryStore(options.directory, log);
    this.recorder = new HistoryRecorder(entry => {
      if (this.quitting) this.store.appendSync(entry);
      else void this.store.append(entry);
    }, options.isEnabled);
    this.store.onChange(() => this.statsCache.clear());
  }

  public start(source: SnapshotSource): void {
    this.recorder.start(source);
  }

  public async stats(range: HistoryRange, now = Date.now()): Promise<HistoryStats> {
    await this.store.ready();
    const key = `${range}|${this.store.version}|${dayKey(now)}`;
    const cached = this.statsCache.get(key);
    if (cached) return cached;
    const entries = this.store.all();
    if (this.firsts?.version !== this.store.version) this.firsts = { version: this.store.version, value: firstPlays(entries) };
    const stats = computeStats(entries, range, now, this.firsts.value);
    this.statsCache.set(key, stats);
    return stats;
  }

  public async summary(): Promise<HistorySummary> {
    await this.store.ready();
    const entries = this.store.all();
    return {
      enabled: this.options.isEnabled(),
      plays: entries.length,
      firstPlayedAt: entries[0]?.playedAt ?? null,
      lastPlayedAt: entries.at(-1)?.playedAt ?? null,
      bytes: await this.store.sizeBytes()
    };
  }

  public async fromSpotify(range: HistoryRange, now = Date.now()): Promise<SpotifyTopSummary> {
    const source = this.options.spotify?.() ?? null;
    const cached = this.spotifyCache.get(range);
    if (cached && now - cached.at < SPOTIFY_CACHE_MS && cached.value.state === "available" && source?.isSignedIn()) return cached.value;
    const value = await fetchSpotifyTop(source, range);
    if (value.state === "available") this.spotifyCache.set(range, { at: now, value });
    return value;
  }

  public async exportText(format: HistoryExportFormat): Promise<string> {
    await this.store.ready();
    const entries = this.store.all();
    if (format === "csv") return historyToCsv(entries);
    return JSON.stringify({ format: "spotlight-history", version: 1, exportedAt: new Date().toISOString(), plays: entries }, null, 1) + "\n";
  }

  public async clear(): Promise<void> {
    this.spotifyCache.clear();
    await this.store.clear();
  }

  /** Writes the play in progress synchronously. Call from before-quit. */
  public flushSync(): void {
    // At quit the write has to land before the process exits, so the recorder's sink switches to sync writes.
    this.quitting = true;
    this.recorder.flush();
    this.recorder.stop();
  }
}

/** Decodes and checks a PNG data URL from the Wrapped card canvas. */
export function decodePngDataUrl(value: unknown): Buffer | null {
  if (typeof value !== "string" || value.length > MAX_PNG_BYTES * 1.4) return null;
  const match = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match) return null;
  const bytes = Buffer.from(match[1], "base64");
  if (bytes.length < PNG_SIGNATURE.length || bytes.length > MAX_PNG_BYTES || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  return bytes;
}

let service: HistoryService | null = null;

export function getHistoryService(): HistoryService | null {
  return service;
}

function historyEnabled(store: Conf<HistorySettings>): boolean {
  return store.get("history")?.enabled !== false;
}

/** Creates the history service, starts recording and registers the history:* channels. Call once. */
export function registerHistoryIpc(context: AppContext): HistoryService {
  if (service) return service;
  const settings = context.store as unknown as Conf<HistorySettings>;
  let enabled = historyEnabled(settings);
  settings.onDidChange("history", () => {
    enabled = historyEnabled(settings);
  });
  const deps = { store: context.store, memoryStore: context.memoryStore };
  const created = new HistoryService({
    directory: path.join(app.getPath("userData"), "history"),
    isEnabled: () => enabled,
    spotify: () => getSpotifyAccount(deps)
  });
  service = created;
  created.start(playerStateStore);

  let changedTimer: NodeJS.Timeout | null = null;
  created.store.onChange(() => {
    if (changedTimer) return;
    changedTimer = setTimeout(() => {
      changedTimer = null;
      for (const window of [context.getMainWindow(), context.getSettingsWindow()]) {
        if (window && !window.isDestroyed()) window.webContents.send("history:changed");
      }
    }, CHANGED_DEBOUNCE_MS);
  });

  const fromWindow = (event: IpcEvent) => context.senderIs(event, "main") || context.senderIs(event, "settings");
  const parentOf = (event: IpcEvent) => BrowserWindow.fromWebContents(event.sender) ?? undefined;

  ipcMain.handle("history:getStats", async (event, range: unknown): Promise<HistoryStats | null> => {
    if (!fromWindow(event) || !isHistoryRange(range)) return null;
    return created.stats(range);
  });

  ipcMain.handle("history:getSummary", async (event): Promise<HistorySummary | null> => {
    if (!fromWindow(event)) return null;
    return created.summary();
  });

  ipcMain.handle("history:fromSpotify", async (event, range: unknown): Promise<SpotifyTopSummary | null> => {
    if (!fromWindow(event) || !isHistoryRange(range)) return null;
    return created.fromSpotify(range);
  });

  ipcMain.handle("history:clear", async event => {
    if (!fromWindow(event)) return false;
    const parent = parentOf(event);
    const options: Electron.MessageBoxOptions = {
      type: "warning",
      title: "Clear listening history",
      message: "Clear your listening history?",
      detail:
        "Every play Spotlight has recorded on this computer is deleted. Your Spotify account and its own history are not affected. This cannot be undone.",
      buttons: ["Clear history", "Cancel"],
      defaultId: 1,
      cancelId: 1,
      noLink: true
    };
    const { response } = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options);
    if (response !== 0) return false;
    await created.clear();
    log.info("History: cleared by the user");
    return true;
  });

  ipcMain.handle("history:export", async (event, format: unknown) => {
    if (!fromWindow(event) || (format !== "csv" && format !== "json")) return false;
    const parent = parentOf(event);
    const options: Electron.SaveDialogOptions = {
      title: "Export listening history",
      defaultPath: path.join(app.getPath("documents"), `spotlight-history-${dayKey(Date.now())}.${format}`),
      filters: format === "csv" ? [{ name: "CSV", extensions: ["csv"] }] : [{ name: "JSON", extensions: ["json"] }]
    };
    const result = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return false;
    try {
      await fsp.writeFile(result.filePath, await created.exportText(format), "utf8");
      return true;
    } catch (error) {
      log.warn("History: export failed", error);
      return false;
    }
  });

  ipcMain.handle("history:saveWrapped", async (event, dataUrl: unknown) => {
    if (!context.senderIs(event, "main")) return false;
    const bytes = decodePngDataUrl(dataUrl);
    if (!bytes) return false;
    const parent = parentOf(event);
    const options: Electron.SaveDialogOptions = {
      title: "Save your Wrapped card",
      defaultPath: path.join(app.getPath("pictures"), `spotlight-wrapped-${dayKey(Date.now())}.png`),
      filters: [{ name: "PNG image", extensions: ["png"] }]
    };
    const result = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return false;
    try {
      await fsp.writeFile(result.filePath, bytes);
      return true;
    } catch (error) {
      log.warn("History: could not save the Wrapped card", error);
      return false;
    }
  });

  return created;
}
