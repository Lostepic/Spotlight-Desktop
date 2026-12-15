import { ipcMain, type IpcMainEvent, type WebContents } from "electron";
import log from "electron-log";
import { BasePlaybackProvider } from "./provider";
import { PLAYER_HOME_URL, playerNavigation } from "../music-access";
import {
  isSpotifyUri,
  parsePlayerCommand,
  PlaybackState,
  RepeatMode,
  SPOTIFY_ID_PATTERN,
  type Artwork,
  type BrowsePage,
  type PlaybackDevice,
  type BrowseResult,
  type PlayerCommand,
  type PlayerSnapshot,
  type Queue,
  type QueueItem,
  type Track
} from "../../shared/playback";
import {
  TRUSTED_SHORTCUT_NAMES,
  VIEW_PATH_PATTERN,
  type ViewAudioOutput,
  type TrustedShortcut,
  type ViewRequest,
  type ViewStatus
} from "../../renderer/spotifyview/protocol";

import type { WidevineStatus } from "../../shared/store/schema";

export type { ViewAudioOutput } from "../../renderer/spotifyview/protocol";

/**
 * Built-in mode: drives the official Spotify web player (open.spotify.com) running in the
 * embedded WebContentsView under castlabs ECS (Widevine).
 *
 * The view's preload (src/renderer/spotifyview/preload.ts) observes the page and executes
 * commands; this class validates everything the view sends (the page is untrusted), forwards
 * commands, and answers capability calls. Channel overview: src/renderer/spotifyview/protocol.ts.
 *
 * - search()/browse() navigate the view (in-page when possible) and return null: the web player
 *   shows results itself (Small Display shows the view in browse mode). Data results come from
 *   connect mode's Web API.
 * - Queue: the web player only renders its queue while the Queue panel is open. The preload reads
 *   it passively when the user has it open; refreshQueue() opens, reads and closes it on demand.
 * - Output device: listOutputDevices()/setOutputDevice() use enumerateDevices/setSinkId inside the
 *   view. Device ids are origin-specific, so only ids from listOutputDevices() are meaningful;
 *   the setting playback.audioOutputDeviceId is applied by the preload automatically.
 *
 * Never route audio through Web Audio (Widevine output cannot be processed) and never block,
 * skip or mute ads.
 */
export default class WebPlayerProvider extends BasePlaybackProvider {
  public readonly id = "web" as const;
  public readonly usesPlayerView = true;

  private started = false;
  private nextRequestId = 1;
  private readonly pending = new Map<number, { resolve: (value: { ok: boolean; result: unknown }) => void; timer: NodeJS.Timeout }>();
  private status: ViewStatus | null = null;
  private resume: { command: PlayerCommand; path: string; expires: number } | null = null;
  private lastShortcutAt = 0;
  private queueWatched = false;
  private lastTrackUri: string | null = null;
  private queueRefresh: Promise<void> | null = null;
  private readonly ipcListeners: [string, (event: IpcMainEvent, ...args: unknown[]) => void][] = [
    ["playerView:snapshot", (event, input) => this.onSnapshot(event, input)],
    ["playerView:status", (event, input) => this.onStatus(event, input)],
    ["playerView:response", (event, id, ok, result) => this.onResponse(event, id, ok, result)],
    ["playerView:navigate", (event, path, resume) => this.onNavigate(event, path, resume)],
    ["playerView:inputRequest", (event, name) => this.onInputRequest(event, name)],
    ["playerView:selectorMiss", (event, name) => this.onSelectorMiss(event, name)],
    ["playerView:loaded", event => this.onLoaded(event)]
  ];

  public async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    for (const [channel, listener] of this.ipcListeners) ipcMain.on(channel, listener);
  }

  public async stop(): Promise<void> {
    if (!this.started) return;
    this.started = false;
    for (const [channel, listener] of this.ipcListeners) ipcMain.removeListener(channel, listener);
    this.rejectPending();
    this.resume = null;
  }

  public async execute(command: PlayerCommand): Promise<void> {
    if (command.type === "transferToDevice") {
      // The web player is itself the device. Transfers need Spotify Connect (connect mode).
      log.info("Web player: transferToDevice is only available in Connect mode");
      return;
    }
    const contents = this.contents();
    if (!contents) return;
    contents.send("playerView:execute", command);
  }

  public async search(query: string): Promise<BrowseResult> {
    const trimmed = typeof query === "string" ? query.trim().slice(0, 200) : "";
    await this.navigate(trimmed ? `/search/${encodeURIComponent(trimmed)}` : "/search");
    return null;
  }

  public async browse(page: BrowsePage): Promise<BrowseResult> {
    const paths: Record<BrowsePage, string> = { home: "/", explore: "/search", library: "/collection" };
    await this.navigate(paths[page] ?? "/");
    return null;
  }

  /**
   * Called while a queue view (Small Display "Up Next") is open. The web player only renders its
   * queue in the Queue panel, so while watched the queue is re-read on every track change.
   */
  public setQueueWatched(watched: boolean): void {
    this.queueWatched = watched === true;
    if (this.queueWatched) void this.refreshQueue();
  }

  /** Reads the web player's queue (opening and closing the Queue panel if needed) and publishes it. */
  public refreshQueue(): Promise<void> {
    if (this.queueRefresh) return this.queueRefresh;
    this.queueRefresh = (async () => {
      const { ok, result } = await this.request({ kind: "readQueue" }, 12_000);
      const queue = ok ? sanitizeQueue(result) : null;
      if (queue) this.emitSnapshot({ queue });
    })().finally(() => {
      this.queueRefresh = null;
    });
    return this.queueRefresh;
  }

  /** Audio outputs as seen by the web player (ids are only valid for the player view). */
  public async listOutputDevices(): Promise<ViewAudioOutput[]> {
    const { ok, result } = await this.request({ kind: "listOutputDevices" });
    if (!ok || !Array.isArray(result)) return [];
    const devices: ViewAudioOutput[] = [];
    for (const item of result.slice(0, 64)) {
      if (!isRecord(item) || typeof item.id !== "string" || !item.id || item.id.length > 512) continue;
      devices.push({ id: item.id, label: cleanText(item.label, 200) || "Audio output", selected: item.selected === true });
    }
    return devices;
  }

  /** Applies an output device immediately (null = system default). Persisting it is the caller's job (playback.audioOutputDeviceId). */
  public async setOutputDevice(deviceId: string | null): Promise<boolean> {
    if (deviceId !== null && (typeof deviceId !== "string" || deviceId.length > 512)) return false;
    const { ok } = await this.request({ kind: "setOutputDevice", deviceId });
    return ok;
  }

  /** Last environment report from the view (Widevine availability, sign-in, account tier). */
  public get viewStatus(): ViewStatus | null {
    return this.status;
  }

  public playerViewChanged(): void {
    this.rejectPending();
    this.status = null;
    this.lastTrackUri = null;
    if (!this.context.getPlayerView()) this.emitSnapshot({ state: PlaybackState.Unknown });
  }

  //#region View messages
  private contents(): WebContents | null {
    const view = this.context.getPlayerView();
    const contents = view?.webContents;
    return contents && !contents.isDestroyed() ? contents : null;
  }

  private request(request: ViewRequest, timeoutMs = 5000): Promise<{ ok: boolean; result: unknown }> {
    const contents = this.contents();
    if (!contents || !this.started) return Promise.resolve({ ok: false, result: null });
    const id = this.nextRequestId++;
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ ok: false, result: null });
      }, timeoutMs);
      this.pending.set(id, { resolve, timer });
      contents.send("playerView:request", id, request);
    });
  }

  private rejectPending(): void {
    for (const { resolve, timer } of this.pending.values()) {
      clearTimeout(timer);
      resolve({ ok: false, result: null });
    }
    this.pending.clear();
  }

  private async navigate(path: string): Promise<void> {
    if (!VIEW_PATH_PATTERN.test(path)) return;
    const { ok } = await this.request({ kind: "navigate", path });
    if (!ok) this.loadPath(path);
  }

  private loadPath(path: string): boolean {
    const contents = this.contents();
    if (!contents || !VIEW_PATH_PATTERN.test(path)) return false;
    const target = playerNavigation(new URL(path, PLAYER_HOME_URL).href, contents.getURL());
    if (!target || target.hostname !== "open.spotify.com") return false;
    void contents.loadURL(target.href).catch(error => {
      if (error?.errno !== -3) log.warn("Web player: could not open a page in the player");
    });
    return true;
  }

  private onSnapshot(event: IpcMainEvent, input: unknown): void {
    if (!this.context.isPlayerViewSender(event)) return;
    const snapshot = sanitizeSnapshot(input);
    if (!snapshot) return;
    if ("track" in snapshot) {
      const uri = snapshot.track?.uri || null;
      const changed = uri !== this.lastTrackUri;
      this.lastTrackUri = uri;
      // Small Display "Up Next" is open: keep the queue fresh across track changes. Only in Small
      // Display mode, where the player view is hidden and opening the Queue panel is invisible.
      if (changed && uri && this.queueWatched && !snapshot.queue && this.context.store.get("appearance.smallDisplayMode") === true) {
        setTimeout(() => {
          if (this.queueWatched && this.started) void this.refreshQueue();
        }, 1500);
      }
    }
    this.emitSnapshot(snapshot);
  }

  private onStatus(event: IpcMainEvent, input: unknown): void {
    if (!this.context.isPlayerViewSender(event) || !isRecord(input)) return;
    const status: ViewStatus = {
      widevine: input.widevine === "available" || input.widevine === "unavailable" ? input.widevine : "unknown",
      unsupported: input.unsupported === true,
      signedOut: input.signedOut === true,
      free: input.free === true ? true : input.free === false ? false : null
    };
    const previous = this.status;
    this.status = status;
    if (JSON.stringify(previous) === JSON.stringify(status)) return;
    log.info(`Web player: widevine=${status.widevine} unsupported=${status.unsupported} signedOut=${status.signedOut} free=${status.free}`);
    // The CDM component can be installed while the page still cannot create a Widevine session
    // (e.g. missing VMP signature). Surface that through the shared Widevine status.
    const widevine = this.context.memoryStore.get("widevineStatus") as WidevineStatus | undefined;
    if ((status.widevine === "unavailable" || status.unsupported) && widevine?.state === "ready") {
      this.context.memoryStore.set("widevineStatus", {
        ...widevine,
        state: "error",
        message: status.unsupported
          ? "Spotify reports that protected playback is not supported in this build."
          : "Widevine is installed but the web player cannot use it. Try reloading the player."
      });
    }
    if (status.signedOut) this.emitSnapshot({ track: null, state: PlaybackState.Unknown, queue: null });
  }

  private onResponse(event: IpcMainEvent, id: unknown, ok: unknown, result: unknown): void {
    if (!this.context.isPlayerViewSender(event) || typeof id !== "number") return;
    const request = this.pending.get(id);
    if (!request) return;
    this.pending.delete(id);
    clearTimeout(request.timer);
    request.resolve({ ok: ok === true, result });
  }

  private onNavigate(event: IpcMainEvent, path: unknown, resume: unknown): void {
    if (!this.context.isPlayerViewSender(event) || typeof path !== "string" || !VIEW_PATH_PATTERN.test(path)) return;
    const command = resume === null || resume === undefined ? null : parsePlayerCommand(resume);
    // Resume a command only once per path, so a page that never renders cannot loop reloads.
    if (command && this.resume?.path === path && this.resume.expires > Date.now()) return;
    if (!this.loadPath(path)) return;
    this.resume = command ? { command, path, expires: Date.now() + 30_000 } : null;
  }

  private onLoaded(event: IpcMainEvent): void {
    if (!this.context.isPlayerViewSender(event)) return;
    const resume = this.resume;
    if (!resume) return;
    if (resume.expires < Date.now()) {
      this.resume = null;
      return;
    }
    // Keep this.resume (with its path) until it expires so a second navigate request is ignored.
    resume.expires = Math.min(resume.expires, Date.now() + 15_000);
    this.contents()?.send("playerView:execute", resume.command);
  }

  private onInputRequest(event: IpcMainEvent, name: unknown): void {
    if (!this.context.isPlayerViewSender(event) || !TRUSTED_SHORTCUT_NAMES.includes(name as TrustedShortcut)) return;
    const now = Date.now();
    if (now - this.lastShortcutAt < 300) return;
    this.lastShortcutAt = now;
    const contents = this.contents();
    const shortcut = TRUSTED_SHORTCUTS[name as TrustedShortcut];
    if (!contents || !shortcut) return;
    contents.sendInputEvent({ type: "keyDown", keyCode: shortcut.keyCode, modifiers: shortcut.modifiers });
    if (shortcut.keyCode === "Space") contents.sendInputEvent({ type: "char", keyCode: " ", modifiers: shortcut.modifiers });
    contents.sendInputEvent({ type: "keyUp", keyCode: shortcut.keyCode, modifiers: shortcut.modifiers });
  }

  private readonly selectorMisses = new Map<string, number>();
  private onSelectorMiss(event: IpcMainEvent, name: unknown): void {
    if (!this.context.isPlayerViewSender(event) || typeof name !== "string" || !/^[A-Za-z]{1,40}$/.test(name)) return;
    const now = Date.now();
    if (now - (this.selectorMisses.get(name) ?? 0) < 60_000 || this.selectorMisses.size > 200) return;
    this.selectorMisses.set(name, now);
    log.warn(`Web player: no element matched selector set "${name}" (open.spotify.com markup may have changed)`);
  }
  //#endregion
}

/**
 * Spotify web player keyboard shortcuts (open.spotify.com, Windows/Linux layout). Only sent as a
 * last resort when clicking the control did not work; the view cannot choose arbitrary keys.
 */
const TRUSTED_SHORTCUTS: Record<TrustedShortcut, { keyCode: string; modifiers: ("alt" | "shift")[] }> = {
  playPause: { keyCode: "Space", modifiers: [] },
  next: { keyCode: "Right", modifiers: ["alt"] },
  previous: { keyCode: "Left", modifiers: ["alt"] },
  toggleLike: { keyCode: "B", modifiers: ["alt", "shift"] },
  toggleShuffle: { keyCode: "S", modifiers: ["alt"] },
  cycleRepeat: { keyCode: "R", modifiers: ["alt"] },
  volumeUp: { keyCode: "Up", modifiers: ["alt", "shift"] },
  volumeDown: { keyCode: "Down", modifiers: ["alt", "shift"] }
};

//#region Validation of untrusted view data
const MAX_DURATION_MS = 24 * 60 * 60 * 1000;
const playbackStates = new Set<string>(Object.values(PlaybackState));
const repeatModes = new Set<string>(Object.values(RepeatMode));

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function cleanText(value: unknown, max = 500): string {
  return typeof value === "string"
    ? value
        .replace(/\p{Cc}/gu, " ")
        .trim()
        .slice(0, max)
    : "";
}

function httpsUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 2048 || !URL.canParse(value)) return undefined;
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password ? url.href : undefined;
}

function milliseconds(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= MAX_DURATION_MS ? Math.round(value) : null;
}

function sanitizeArtwork(value: unknown): Artwork[] {
  if (!Array.isArray(value)) return [];
  const result: Artwork[] = [];
  for (const item of value.slice(0, 8)) {
    if (!isRecord(item)) continue;
    const url = httpsUrl(item.url);
    if (!url) continue;
    const width = milliseconds(item.width) ?? 0;
    const height = milliseconds(item.height) ?? 0;
    result.push({ url, width: Math.min(width, 10_000), height: Math.min(height, 10_000) });
  }
  return result;
}

function sanitizeTrackIdentity(id: unknown, uri: unknown): { id: string; uri: string } {
  if (typeof id === "string" && SPOTIFY_ID_PATTERN.test(id) && isSpotifyUri(uri) && /^spotify:(track|episode):/.test(uri) && uri.endsWith(id))
    return { id, uri };
  return { id: "", uri: "" };
}

export function sanitizeTrack(value: unknown): Track | null {
  if (!isRecord(value)) return null;
  const title = cleanText(value.title);
  if (!title) return null;
  const identity = sanitizeTrackIdentity(value.id, value.uri);
  const artwork = sanitizeArtwork(value.artwork);
  const artworkUrl = httpsUrl(value.artworkUrl);
  const kind = value.kind === "episode" ? "episode" : "track";
  return {
    ...identity,
    title,
    artists: Array.isArray(value.artists)
      ? value.artists
          .slice(0, 20)
          .map(artist => cleanText(artist, 200))
          .filter(Boolean)
      : [],
    album: cleanText(value.album),
    ...(typeof value.albumId === "string" && SPOTIFY_ID_PATTERN.test(value.albumId) ? { albumId: value.albumId } : {}),
    ...(artworkUrl ? { artworkUrl } : {}),
    artwork,
    durationMs: milliseconds(value.durationMs) ?? 0,
    liked: value.liked === true ? true : value.liked === false ? false : null,
    kind
  };
}

function sanitizeQueueItem(value: unknown): QueueItem | null {
  if (!isRecord(value)) return null;
  const identity = sanitizeTrackIdentity(value.id, value.uri);
  const title = cleanText(value.title);
  if (!identity.id || !title) return null;
  const album = cleanText(value.album);
  const artworkUrl = httpsUrl(value.artworkUrl);
  return {
    ...identity,
    title,
    artists: Array.isArray(value.artists)
      ? value.artists
          .slice(0, 20)
          .map(artist => cleanText(artist, 200))
          .filter(Boolean)
      : [],
    ...(album ? { album } : {}),
    ...(artworkUrl ? { artworkUrl } : {}),
    durationMs: milliseconds(value.durationMs) ?? 0
  };
}

export function sanitizeQueue(value: unknown): Queue | null {
  if (!isRecord(value) || !Array.isArray(value.items)) return null;
  const items: QueueItem[] = [];
  for (const item of value.items.slice(0, 200)) {
    const clean = sanitizeQueueItem(item);
    if (clean) items.push(clean);
  }
  const index = value.currentIndex;
  const currentIndex = Number.isSafeInteger(index) && (index as number) >= -1 && (index as number) < items.length ? (index as number) : items.length ? 0 : -1;
  return { items, currentIndex };
}

const LOCAL_DEVICE: PlaybackDevice = { id: "web-player", name: "Built-in web player", type: "Computer", active: true };

/**
 * The web player is the local device, unless it shows "Playing on <device>" (it is then remote
 * controlling another Spotify Connect device). Only the remote device's display name comes from the
 * view; ids and types are fixed here.
 */
export function sanitizeDevice(value: unknown): PlaybackDevice {
  if (isRecord(value) && value.id === "web-player-remote") {
    const name = cleanText(value.name, 100);
    if (name) return { id: "web-player-remote", name, type: "Computer", active: true };
  }
  return { ...LOCAL_DEVICE };
}

/** Validates a partial snapshot from the view. Unknown or invalid fields are dropped. */
export function sanitizeSnapshot(input: unknown): Partial<PlayerSnapshot> | null {
  if (!isRecord(input)) return null;
  const snapshot: Partial<PlayerSnapshot> = {};
  if ("track" in input) snapshot.track = input.track === null ? null : sanitizeTrack(input.track);
  if (typeof input.state === "string" && playbackStates.has(input.state)) snapshot.state = input.state as PlaybackState;
  const progressMs = milliseconds(input.progressMs);
  if (progressMs !== null) snapshot.progressMs = progressMs;
  if (typeof input.volume === "number" && Number.isFinite(input.volume) && input.volume >= 0 && input.volume <= 100) snapshot.volume = Math.round(input.volume);
  if (typeof input.muted === "boolean") snapshot.muted = input.muted;
  if (typeof input.shuffle === "boolean") snapshot.shuffle = input.shuffle;
  if (typeof input.repeat === "string" && repeatModes.has(input.repeat)) snapshot.repeat = input.repeat as RepeatMode;
  if ("queue" in input) snapshot.queue = input.queue === null ? null : sanitizeQueue(input.queue);
  if (typeof input.audioQuality === "string") snapshot.audioQuality = cleanText(input.audioQuality, 100);
  if ("device" in input) snapshot.device = sanitizeDevice(input.device);
  return Object.keys(snapshot).length ? snapshot : null;
}
//#endregion
