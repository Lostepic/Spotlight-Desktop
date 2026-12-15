import { ipcMain, Menu, screen } from "electron";
import playerStateStore from "./player-state-store";
import type { AppContext } from "./app-context";
import type { PlayerSnapshot } from "../shared/playback";
import {
  SmallDisplayPresentation,
  smallDisplayBrowsePage,
  smallDisplayQueue,
  smallDisplaySearchQuery,
  smallDisplaySnapshot,
  toPlayerCommand,
  validSmallDisplayCommand
} from "../shared/small-display";
import { THEMES } from "../shared/themes";
import { normalizeIdleMinutes } from "../shared/palette";

// OWNER: ui agent. Small Display (Echo Show 5 / spacedesk touch layout) main-process side, plus the
// main-window appearance channels (theme menu, compact mini-player toggle).
//
//   smallDisplay:*            see docs/ARCHITECTURE.md
//   appearance:chooseTheme    send  ()                 main window: native theme menu (presets + artwork tint)
//   appearance:setCompact     send  (compact: boolean) main window: enter/leave the compact mini-player
//   appearance:setTheme       send  (themeId: number)  main window: pick a theme preset (command palette)

// The pure conversions live in src/shared/small-display.ts so the renderer can reuse them.
export { smallDisplayQueue, smallDisplaySnapshot };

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
    const appearance = this.context.store.get("appearance");
    return {
      enabled: appearance.smallDisplayMode === true,
      browsing: this.browsing,
      theme: appearance.themePreset ?? 0,
      compact: appearance.compactMode === true && appearance.smallDisplayMode !== true,
      artworkTint: appearance.artworkTint !== false,
      ambientIdleMinutes: normalizeIdleMinutes(this.context.store.get("ambient")?.idleMinutes)
    };
  }

  /** Called when the main window is (re)created. */
  public resetWindow(): void {
    this.setQueueOpen(false);
  }

  private setQueueOpen(open: boolean): void {
    if (this.queueOpen === open) return;
    this.queueOpen = open;
    this.context.playback.setQueueWatched(open);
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
      if (
        current.smallDisplayMode === previous.smallDisplayMode &&
        current.themePreset === previous.themePreset &&
        current.compactMode === previous.compactMode &&
        current.artworkTint === previous.artworkTint
      )
        return;
      if (current.smallDisplayMode !== previous.smallDisplayMode) {
        this.browsing = false;
        this.setQueueOpen(false);
        const mainWindow = this.context.getMainWindow();
        if (!current.smallDisplayMode && mainWindow?.isFullScreen()) mainWindow.setFullScreen(false);
      }
      this.sendPresentation();
      this.publishState(true);
    });

    store.onDidChange("ambient", (current, previous) => {
      if (current?.idleMinutes !== previous?.idleMinutes) this.sendPresentation();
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
      this.context.playback.setQueueWatched(this.queueOpen);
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
    ipcMain.on("appearance:chooseTheme", event => {
      const mainWindow = this.context.getMainWindow();
      if (!this.context.senderIs(event, "main") || !mainWindow) return;
      const appearance = store.get("appearance");
      const update = (changes: Partial<typeof appearance>) => store.set("appearance", { ...store.get("appearance"), ...changes });
      Menu.buildFromTemplate([
        ...THEMES.map(theme => ({
          label: theme.name,
          sublabel: theme.description,
          type: "radio" as const,
          checked: (appearance.themePreset ?? 0) === theme.id,
          click: () => update({ themePreset: theme.id })
        })),
        { type: "separator" as const },
        {
          label: "Tint from album artwork",
          type: "checkbox" as const,
          checked: appearance.artworkTint !== false,
          click: () => update({ artworkTint: store.get("appearance.artworkTint") === false })
        }
      ]).popup({ window: mainWindow });
    });
    ipcMain.on("appearance:setTheme", (event, id: unknown) => {
      if (!this.context.senderIs(event, "main") || !THEMES.some(theme => theme.id === id)) return;
      const appearance = store.get("appearance");
      if (appearance.themePreset !== id) store.set("appearance", { ...appearance, themePreset: id as number });
    });
    ipcMain.on("appearance:setCompact", (event, compact) => {
      if (!this.context.senderIs(event, "main") || typeof compact !== "boolean") return;
      const appearance = store.get("appearance");
      if (appearance.compactMode === compact) return;
      store.set("appearance", { ...appearance, compactMode: compact, smallDisplayMode: compact ? false : appearance.smallDisplayMode });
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
