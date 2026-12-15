import type { BrowserWindow, IpcMainEvent, IpcMainInvokeEvent } from "electron";
import type Conf from "conf";
import type MemoryStore from "./memory-store";
import type { PlaybackManager } from "./playback";
import type { EngineHost } from "./engine";
import type { MemoryStoreSchema, StoreSchema } from "../shared/store/schema";

export type IpcEvent = IpcMainEvent | IpcMainInvokeEvent;
/** "engine" = the hidden engine window (src/main/engine), never shown to the user. */
export type SenderKind = "main" | "settings" | "engine";

/**
 * The narrow view of application.ts that the src/main/ipc/* modules and other feature modules get.
 * application.ts is the only implementation. Add members here (foundation-owned) rather than
 * importing application.ts.
 */
export interface AppContext {
  readonly store: Conf<StoreSchema>;
  readonly memoryStore: MemoryStore<MemoryStoreSchema>;
  readonly playback: PlaybackManager;
  /** Spotlight's built-in engine (Web Playback SDK in a hidden window). */
  readonly engine: EngineHost;
  readonly defaultSettings: StoreSchema;
  getMainWindow(): BrowserWindow | null;
  getSettingsWindow(): BrowserWindow | null;
  /**
   * True when the event comes from the main frame of that window. For "engine" the frame must also be the
   * local engine page. Every ipcMain handler must check this before doing anything.
   */
  senderIs(event: IpcEvent, kind: SenderKind): boolean;
}
