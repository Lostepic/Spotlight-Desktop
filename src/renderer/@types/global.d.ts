import type { MainWindowApi } from "../windows/main/preload";
import type { SettingsWindowApi } from "../windows/settings/preload";
import type { AuthorizeCompanionApi } from "../windows/authorize-companion/preload";
import type { EngineWindowApi } from "../engine/preload";

declare global {
  interface Window {
    /**
     * The bridge each preload exposes. Its type is derived from the preload files themselves, so
     * adding a member to a preload's `api` object is enough. Each window only has its own members
     * at runtime even though the type is the union of all three.
     */
    spotlight: MainWindowApi & SettingsWindowApi & AuthorizeCompanionApi;
    /** Only in the hidden engine window (src/renderer/engine/preload.ts). */
    spotlightEngine?: EngineWindowApi;
  }

  // Fixes the navigator type to include windowControlsOverlay
  interface Navigator {
    windowControlsOverlay?: {
      visible: boolean;
      addEventListener(event: "geometrychange", listener: (event: { visible: boolean }) => void);
    };
  }
}
