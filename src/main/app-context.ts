import type { BrowserWindow, IpcMainEvent, IpcMainInvokeEvent, WebContentsView } from "electron";
import type Conf from "conf";
import type MemoryStore from "./memory-store";
import type { PlaybackManager } from "./playback";
import type { MemoryStoreSchema, StoreSchema } from "../shared/store/schema";

export type IpcEvent = IpcMainEvent | IpcMainInvokeEvent;
export type SenderKind = "main" | "settings" | "playerView";

/**
 * The narrow view of application.ts that the src/main/ipc/* modules and other feature modules get.
 * application.ts is the only implementation. Add members here (foundation-owned) rather than
 * importing application.ts.
 */
export interface AppContext {
  readonly store: Conf<StoreSchema>;
  readonly memoryStore: MemoryStore<MemoryStoreSchema>;
  readonly playback: PlaybackManager;
  readonly defaultSettings: StoreSchema;
  getMainWindow(): BrowserWindow | null;
  getSettingsWindow(): BrowserWindow | null;
  /** The embedded open.spotify.com view, null in connect mode or while it is being recreated. */
  getPlayerView(): WebContentsView | null;
  /**
   * True when the event comes from the main frame of that window/view. For "playerView" the frame
   * must also be on open.spotify.com. Every ipcMain handler must check this before doing anything.
   */
  senderIs(event: IpcEvent, kind: SenderKind): boolean;
  /** Re-layout the player view (e.g. after Small Display browse mode toggles). */
  scheduleLayout(): void;
}
