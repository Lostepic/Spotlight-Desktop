import { app, dialog, ipcMain, shell } from "electron";
import log from "electron-log";
import fs from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AppContext } from "./app-context";
import { redactDiagnosticURLs } from "./music-access";

// Diagnostics for the settings window ("Help and diagnostics"). Every channel is settings-window only.
//
//   diagnostics:openLogs   invoke  () => boolean                    opens the folder that holds the log files
//   diagnostics:export     invoke  () => DiagnosticsExportResult    redacted report -> save dialog -> file
//   diagnostics:reset      invoke  () => boolean                    asks for confirmation, wipes settings, sign-in and
//                                                                    local history, then restarts. false = cancelled/failed
//
// The report never contains tokens, the Client ID, e-mail addresses, web addresses or the user's name (see redactText).
// It is built in the main process and written only to the file the user picks.

export type DiagnosticsExportResult = { ok: true; path: string } | { ok: false; reason: "cancelled" | "failed" };

const MAX_LOG_LINES = 400;
const MAX_LOG_BYTES = 256 * 1024;

/** Values the generic patterns cannot recognise: the user's own configured identifiers. */
export function sensitiveSettings(store: { get(key: string): unknown }): string[] {
  const keys = ["connect.clientId", "integrations.lastFmApiKey", "integrations.lastFmUsername", "integrations.discordClientId"];
  return keys.map(key => store.get(key)).filter((value): value is string => typeof value === "string" && value.trim().length >= 3);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Removes anything that could identify the user or grant access from diagnostic text: exact configured identifiers,
 * bearer and OAuth tokens, key=value credentials, e-mail addresses, web/file addresses, Windows and POSIX home folders and
 * long opaque strings (token-like, 32+ characters).
 */
export function redactText(input: string, secrets: readonly string[] = []): string {
  let text = String(input);
  // Addresses first, so that an exact secret inside one cannot leave half of it behind.
  text = redactDiagnosticURLs(text).replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g, "[email]");
  for (const secret of secrets) {
    if (secret) text = text.replace(new RegExp(escapeRegExp(secret), "gi"), "[REDACTED]");
  }
  text = text
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "$1 [REDACTED]")
    .replace(
      /\b((?:access|refresh|id|auth|api)[_-]?(?:token|key|secret)|token|client[_-]?(?:id|secret)|code(?:[_-]verifier)?|session[_-]?key|authorization|password|secret|sk)(["']?\s*[:=]\s*["']?)[^\s"',;&]{3,}/gi,
      "$1$2[REDACTED]"
    )
    .replace(/\b[A-Za-z]:[\\/]Users[\\/][^\\/\s"']+/gi, "C:\\Users\\[user]")
    .replace(/\/(?:Users|home)\/[^/\s"']+/g, "/home/[user]")
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, "[REDACTED]");
  return text;
}

/** The last lines of a log file, newest last. Reads at most MAX_LOG_BYTES from the end. */
export async function readLogTail(file: string, maxLines = MAX_LOG_LINES, maxBytes = MAX_LOG_BYTES): Promise<string[]> {
  let handle: FileHandle | undefined;
  try {
    handle = await fs.open(file, "r");
    const { size } = await handle.stat();
    const length = Math.min(size, maxBytes);
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, size - length);
    const lines = buffer.toString("utf8").split(/\r?\n/);
    if (size > length) lines.shift(); // the first line is probably cut off
    return lines.filter(Boolean).slice(-maxLines);
  } catch {
    return [];
  } finally {
    await handle?.close().catch((): void => undefined);
  }
}

export type DiagnosticsInput = {
  appVersion: string;
  electron: string;
  chrome: string;
  node: string;
  platform: string;
  osRelease: string;
  arch: string;
  packaged: boolean;
  memory: Record<string, unknown>;
  settings: Record<string, unknown>;
  logLines: readonly string[];
  secrets?: readonly string[];
};

/** The report text. Pure: everything is passed in, so it can be tested without Electron. */
export function buildReport(input: DiagnosticsInput): string {
  const secrets = input.secrets ?? [];
  const section = (title: string, rows: Array<[string, unknown]>) =>
    `## ${title}\n` +
    rows.map(([name, value]) => `${name}: ${redactText(typeof value === "string" ? value : (JSON.stringify(value) ?? "n/a"), secrets)}`).join("\n");
  const memory = input.memory;
  const engine = (memory.engineStatus ?? {}) as Record<string, unknown>;
  const widevine = (memory.widevineStatus ?? {}) as Record<string, unknown>;
  const connect = (memory.connectStatus ?? {}) as Record<string, unknown>;
  return [
    "Spotlight Desktop diagnostic report (no tokens, Client ID, e-mail addresses, addresses or user names)",
    `Created: ${new Date().toISOString()}`,
    "",
    section("Versions", [
      ["App", input.appVersion + (input.packaged ? "" : " (development)")],
      ["Electron", input.electron],
      ["Chromium", input.chrome],
      ["Node", input.node]
    ]),
    "",
    section("System", [
      ["Platform", input.platform],
      ["OS release", input.osRelease],
      ["Architecture", input.arch]
    ]),
    "",
    section("Player", [
      ["Built-in player state", engine.state ?? "unknown"],
      ["Built-in player error", engine.error ?? "none"],
      ["Built-in player message", engine.message ?? "none"],
      ["Has device id", Boolean(engine.deviceId)],
      ["Widevine state", widevine.state ?? "unknown"],
      ["Widevine version", widevine.version ?? "n/a"],
      ["Widevine message", widevine.message ?? "none"]
    ]),
    "",
    section("Account", [
      ["Connect state", connect.state ?? "unknown"],
      ["Connect product", connect.product ?? "n/a"],
      ["Connect issue", connect.issue ?? "none"],
      ["Needs new consent", Boolean(connect.needsConsent)],
      ["Update state", memory.updateState ?? "unknown"],
      ["Secure storage available", Boolean(memory.safeStorageAvailable)]
    ]),
    "",
    section("Settings (flags only)", Object.entries(input.settings)),
    "",
    `## Log (last ${input.logLines.length} lines)`,
    ...input.logLines.map(line => redactText(line, secrets))
  ].join("\n");
}

function settingFlags(store: { get(key: string): unknown }): Record<string, unknown> {
  const flag = (key: string) => store.get(key);
  return {
    "engine.enabled": flag("engine.enabled"),
    "engine.autoActivate": flag("engine.autoActivate"),
    "connect.hasClientId": typeof store.get("connect.clientId") === "string" && store.get("connect.clientId") !== "",
    "connect.hasRefreshToken": Boolean(store.get("connect.refreshToken")),
    "connect.autoTransfer": flag("connect.autoTransfer"),
    "appearance.themePreset": flag("appearance.themePreset"),
    "appearance.smallDisplayMode": flag("appearance.smallDisplayMode"),
    "general.hideToTrayOnClose": flag("general.hideToTrayOnClose"),
    "general.disableHardwareAcceleration": flag("general.disableHardwareAcceleration"),
    "lyrics.enabled": flag("lyrics.enabled"),
    "history.enabled": flag("history.enabled"),
    "integrations.companionServerEnabled": flag("integrations.companionServerEnabled"),
    "integrations.discordPresenceEnabled": flag("integrations.discordPresenceEnabled"),
    "integrations.listenBrainzEnabled": flag("integrations.listenBrainzEnabled"),
    "integrations.lastFmEnabled": flag("integrations.lastFmEnabled")
  };
}

function logFilePath(): string | null {
  try {
    return log.transports.file.getFile().path || null;
  } catch {
    return null;
  }
}

export function registerDiagnostics(context: AppContext): void {
  const { store, memoryStore } = context;

  ipcMain.handle("diagnostics:openLogs", async event => {
    if (!context.senderIs(event, "settings")) return false;
    const file = logFilePath();
    const folder = file ? path.dirname(file) : path.join(app.getPath("userData"), "logs");
    try {
      // openPath resolves to an empty string on success, otherwise to an error message.
      return (await shell.openPath(folder)) === "";
    } catch {
      log.warn("Could not open the logs folder");
      return false;
    }
  });

  ipcMain.handle("diagnostics:export", async (event): Promise<DiagnosticsExportResult> => {
    if (!context.senderIs(event, "settings")) return { ok: false, reason: "failed" };
    try {
      const file = logFilePath();
      const report = buildReport({
        appVersion: app.getVersion(),
        electron: process.versions.electron ?? "unknown",
        chrome: process.versions.chrome ?? "unknown",
        node: process.versions.node,
        platform: process.platform,
        osRelease: os.release(),
        arch: process.arch,
        packaged: app.isPackaged,
        memory: memoryStore.snapshot(),
        settings: settingFlags(store),
        logLines: file ? await readLogTail(file) : [],
        secrets: sensitiveSettings(store)
      });
      const parent = context.getSettingsWindow();
      const options = {
        title: "Save diagnostic report",
        defaultPath: path.join(app.getPath("documents"), `spotlight-diagnostics-${new Date().toISOString().slice(0, 10)}.txt`),
        filters: [{ name: "Text", extensions: ["txt"] }]
      };
      const chosen = parent && !parent.isDestroyed() ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options);
      if (chosen.canceled || !chosen.filePath) return { ok: false, reason: "cancelled" };
      await fs.writeFile(chosen.filePath, report, "utf8");
      return { ok: true, path: chosen.filePath };
    } catch {
      log.warn("Could not export the diagnostic report");
      return { ok: false, reason: "failed" };
    }
  });

  ipcMain.handle("diagnostics:reset", async event => {
    if (!context.senderIs(event, "settings")) return false;
    const parent = context.getSettingsWindow();
    const options = {
      type: "warning" as const,
      title: "Reset all data",
      message: "Reset all Spotlight Desktop data?",
      detail:
        "This signs you out, restores every setting to its default and deletes the listening history, cached lyrics and local performance data stored on this computer. " +
        "Spotlight Desktop restarts afterwards. Your Spotify account is not changed.",
      buttons: ["Cancel", "Reset all data"],
      defaultId: 0,
      cancelId: 0,
      noLink: true
    };
    const answer = parent && !parent.isDestroyed() ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options);
    if (answer.response !== 1) return false;
    try {
      store.clear();
      const userData = app.getPath("userData");
      await fs.rm(path.join(userData, "history"), { recursive: true, force: true });
      // Cached lyrics (song titles) and local performance numbers are listening data too.
      for (const file of ["lyrics-cache.json", "local-performance.json"]) await fs.rm(path.join(userData, file), { force: true });
      log.info("All data was reset by the user");
      app.relaunch();
      app.exit(0);
      return true;
    } catch {
      log.warn("Could not reset all data");
      return false;
    }
  });
}
