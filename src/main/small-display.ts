import { ipcMain, Menu, screen } from "electron";
import playerStateStore from "./player-state-store";
import type { AppContext } from "./app-context";
import { PlaybackState, PlayerCommand, PlayerSnapshot, pickArtwork, RepeatMode } from "../shared/playback";
import {
  EMPTY_SMALL_DISPLAY_PLAYER,
  QUEUE_PAGE_SIZE,
  SmallDisplayPlayer,
  SmallDisplayPresentation,
  SmallDisplayQueue,
  smallDisplayBrowsePage,
  smallDisplaySearchQuery,
  validSmallDisplayCommand
} from "../shared/small-display";

// OWNER: ui agent. Small Display (Echo Show 5 / spacedesk touch layout) main-process side.

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const total = Math.round(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
}

export function smallDisplayQueue(state: PlayerSnapshot, requestedIndex?: number): SmallDisplayQueue {
  const queue = state.queue;
  if (!queue || !queue.items.length) return { items: [], start: 0, hasMore: false };
  const size = queue.items.length;
  const current = queue.currentIndex;
  const anchor = Math.max(0, Math.min(requestedIndex ?? Math.max(0, current), size - 1));
  const start = Math.floor(anchor / QUEUE_PAGE_SIZE) * QUEUE_PAGE_SIZE;
  const limit = Math.min(size, start + QUEUE_PAGE_SIZE);
  const items: SmallDisplayQueue["items"] = [];
  for (let index = start; index < limit; index++) {
    const item = queue.items[index];
    if (!item?.uri) continue;
    items.push({
      index,
      id: item.uri,
      title: item.title?.slice(0, 250) || "Untitled track",
      artist: item.artists?.join(", ").slice(0, 180) ?? "",
      artwork: item.artworkUrl && /^https:\/\//.test(item.artworkUrl) ? item.artworkUrl : "",
      duration: formatDuration(item.durationMs),
      current: index === current
    });
  }
  return { items, start, hasMore: limit < size };
}

export function smallDisplaySnapshot(state: PlayerSnapshot): SmallDisplayPlayer {
  const track = state.track;
  const finite = (value: number, fallback = 0) => (Number.isFinite(value) ? value : fallback);
  const duration = Math.max(0, finite(track?.durationMs) / 1000);
  return {
    title: track?.title?.slice(0, 500) || EMPTY_SMALL_DISPLAY_PLAYER.title,
    artist: track?.artists?.join(", ").slice(0, 300) || EMPTY_SMALL_DISPLAY_PLAYER.artist,
    album: track?.album?.slice(0, 300) ?? "",
    artwork: pickArtwork(track?.artwork, 480) || (track?.artworkUrl && /^https:\/\//.test(track.artworkUrl) ? track.artworkUrl : ""),
    ready: !!track?.uri,
    playing: state.state === PlaybackState.Playing,
    buffering: state.state === PlaybackState.Buffering,
    liked: track?.liked === true,
    shuffle: state.shuffle === true,
    repeatMode: state.repeat ?? RepeatMode.Off,
    duration,
    progress: Math.max(0, Math.min(finite(state.progressMs) / 1000, duration || Number.MAX_SAFE_INTEGER)),
    volume: Math.max(0, Math.min(100, finite(state.volume, 50))),
    muted: state.muted === true,
    provider: state.provider,
    device: state.device?.name?.slice(0, 120) ?? ""
  };
}

function toPlayerCommand(command: string, value: unknown): PlayerCommand | null {
  switch (command) {
    case "previous":
    case "playPause":
    case "next":
    case "toggleLike":
    case "mute":
    case "unmute":
      return { type: command };
    case "shuffle":
      return { type: "toggleShuffle" };
    case "repeatMode":
      return { type: "setRepeat", repeat: value as RepeatMode };
    case "seekTo":
      return { type: "seekTo", positionMs: Math.round((value as number) * 1000) };
    case "setVolume":
      return { type: "setVolume", volume: value as number };
  }
  return null;
}

export class SmallDisplayController {
  private browsing = false;
  private lastState = "";
  private queueOpen = false;
  private previousQueue: PlayerSnapshot["queue"] | undefined;
  private queuePage: number | undefined;

  constructor(private readonly context: AppContext) {}

  public get isBrowsing(): boolean {
    return this.browsing;
  }

  private enabled(): boolean {
    return this.context.store.get("appearance.smallDisplayMode") === true;
  }

  private presentation(): SmallDisplayPresentation {
    return { enabled: this.enabled(), browsing: this.browsing, theme: this.context.store.get("appearance.themePreset") ?? 0 };
  }

  /** Called when the main window is (re)created. */
  public resetWindow(): void {
    this.queueOpen = false;
  }

  public sendPresentation(): void {
    const mainWindow = this.context.getMainWindow();
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;
    mainWindow.webContents.send("smallDisplay:presentation", this.presentation());
    this.context.scheduleLayout();
  }

  public publishState(force = false): void {
    const mainWindow = this.context.getMainWindow();
    if (!this.enabled() || !mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;
    const snapshot = smallDisplaySnapshot(playerStateStore.getState());
    snapshot.progress = Math.floor(snapshot.progress);
    const key = JSON.stringify(snapshot);
    if (!force && key === this.lastState) return;
    this.lastState = key;
    mainWindow.webContents.send("smallDisplay:state", snapshot);
  }

  public register(): void {
    const { store, playback } = this.context;

    store.onDidChange("appearance", (current, previous) => {
      if (!current || !previous) return;
      if (current.smallDisplayMode === previous.smallDisplayMode && current.themePreset === previous.themePreset) return;
      if (current.smallDisplayMode !== previous.smallDisplayMode) {
        this.browsing = false;
        this.queueOpen = false;
        const mainWindow = this.context.getMainWindow();
        if (!current.smallDisplayMode && mainWindow?.isFullScreen()) mainWindow.setFullScreen(false);
      }
      this.sendPresentation();
      this.publishState(true);
    });

    playerStateStore.addEventListener(state => {
      this.publishState();
      const mainWindow = this.context.getMainWindow();
      if (!this.queueOpen || this.previousQueue === state.queue || !mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isCrashed()) return;
      this.previousQueue = state.queue;
      const page = smallDisplayQueue(state, this.queuePage);
      this.queuePage = page.start;
      mainWindow.webContents.send("smallDisplay:queue", page);
    });

    ipcMain.on("smallDisplay:watchQueue", (event, open, requestedIndex?: number) => {
      if (!this.context.senderIs(event, "main") || typeof open !== "boolean") return;
      if (requestedIndex !== undefined && (!Number.isSafeInteger(requestedIndex) || requestedIndex < 0)) return;
      this.queueOpen = open && this.enabled();
      if (!this.queueOpen) {
        this.previousQueue = undefined;
        this.queuePage = undefined;
        return;
      }
      const state = playerStateStore.getState();
      this.previousQueue = state.queue;
      const page = smallDisplayQueue(state, requestedIndex);
      this.queuePage = page.start;
      event.sender.send("smallDisplay:queue", page);
    });
    ipcMain.on("smallDisplay:playQueueItem", (event, index, id) => {
      if (!this.context.senderIs(event, "main") || !this.queueOpen) return;
      if (!Number.isSafeInteger(index) || index < 0 || typeof id !== "string") return;
      const item = playerStateStore.getState().queue?.items[index];
      if (item?.uri !== id) return;
      void playback.execute({ type: "playQueueIndex", index, uri: item.uri });
    });
    ipcMain.handle("smallDisplay:getPresentation", event => {
      if (!this.context.senderIs(event, "main")) return null;
      return this.presentation();
    });
    ipcMain.handle("smallDisplay:getState", event => {
      if (!this.context.senderIs(event, "main")) return null;
      return smallDisplaySnapshot(playerStateStore.getState());
    });
    ipcMain.on("smallDisplay:setMode", (event, enabled) => {
      if (!this.context.senderIs(event, "main") || typeof enabled !== "boolean") return;
      const appearance = store.get("appearance");
      store.set("appearance", { ...appearance, smallDisplayMode: enabled, compactMode: enabled ? false : appearance.compactMode });
    });
    ipcMain.on("smallDisplay:browse", (event, browsing) => {
      if (!this.context.senderIs(event, "main") || !this.enabled() || typeof browsing !== "boolean") return;
      this.browsing = browsing;
      this.sendPresentation();
      if (!browsing) this.publishState(true);
    });
    ipcMain.on("smallDisplay:browsePage", (event, input: unknown) => {
      if (!this.context.senderIs(event, "main") || !this.browsing) return;
      const page = smallDisplayBrowsePage(input);
      if (page) void playback.browse(page).then(result => this.sendBrowseResult(result));
    });
    ipcMain.on("smallDisplay:search", (event, input: unknown) => {
      if (!this.context.senderIs(event, "main") || !this.browsing) return;
      const query = smallDisplaySearchQuery(input);
      if (query) void playback.search(query).then(result => this.sendBrowseResult(result));
    });
    ipcMain.on("smallDisplay:back", event => {
      if (!this.context.senderIs(event, "main") || !this.browsing) return;
      const history = this.context.getPlayerView()?.webContents.navigationHistory;
      if (history?.canGoBack()) history.goBack();
    });
    ipcMain.on("smallDisplay:fullscreen", event => {
      if (!this.context.senderIs(event, "main")) return;
      const mainWindow = this.context.getMainWindow();
      mainWindow?.setFullScreen(!mainWindow.isFullScreen());
    });
    ipcMain.on("smallDisplay:chooseDisplay", event => {
      const mainWindow = this.context.getMainWindow();
      if (!this.context.senderIs(event, "main") || !this.enabled() || !mainWindow) return;
      const currentId = screen.getDisplayMatching(mainWindow.getBounds()).id;
      Menu.buildFromTemplate(
        screen.getAllDisplays().map((display, index) => ({
          label: `${display.label || `Display ${index + 1}`} — ${display.size.width} × ${display.size.height}`,
          type: "radio" as const,
          checked: currentId === display.id,
          click: () => {
            const window = this.context.getMainWindow();
            if (!window || window.isDestroyed()) return;
            const connected = screen.getAllDisplays().find(item => item.id === display.id);
            if (!connected) return;
            if (window.isFullScreen()) window.setFullScreen(false);
            if (window.isMaximized()) window.unmaximize();
            window.setBounds(connected.workArea);
            window.show();
            window.focus();
            this.context.scheduleLayout();
          }
        }))
      ).popup({ window: mainWindow });
    });
    ipcMain.on("smallDisplay:command", (event, command, value) => {
      if (!this.context.senderIs(event, "main") || !this.enabled()) return;
      const state = playerStateStore.getState();
      if (!validSmallDisplayCommand(command, value, (state.track?.durationMs ?? 0) / 1000)) return;
      const playerCommand = toPlayerCommand(command, value);
      if (playerCommand) void playback.execute(playerCommand);
    });
  }

  /** Connect mode returns browse/search results as data; the web player shows them in its own view (null). */
  private sendBrowseResult(result: Awaited<ReturnType<AppContext["playback"]["browse"]>>): void {
    const mainWindow = this.context.getMainWindow();
    if (!result || !mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;
    mainWindow.webContents.send("smallDisplay:browseResult", result);
  }
}
