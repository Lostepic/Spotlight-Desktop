import { components } from "electron";
import log from "electron-log";
import type MemoryStore from "../memory-store";
import type { MemoryStoreSchema } from "../../shared/store/schema";

let widevineReady: Promise<boolean> | null = null;

/**
 * Waits for the Widevine CDM component (castlabs ECS `components` API). The Web Playback SDK cannot play protected
 * audio before this resolves. Stock Electron has no `components`, which is reported as unsupported. Publishes memory
 * key `widevineStatus`. Resolves true when Widevine is ready. Success and "unsupported" are cached for the app
 * session; an installation error is not, so a later call tries again.
 */
export function waitForWidevine(memoryStore: MemoryStore<MemoryStoreSchema>): Promise<boolean> {
  if (widevineReady) return widevineReady;
  widevineReady = (async () => {
    if (!components || typeof components.whenReady !== "function") {
      log.warn("Widevine: this Electron build has no components API (not castlabs ECS). The built-in player is unavailable.");
      memoryStore.set("widevineStatus", { state: "unsupported", message: "This build does not include Widevine support." });
      return false;
    }
    memoryStore.set("widevineStatus", { state: "pending" });
    try {
      const started = Date.now();
      await components.whenReady([components.WIDEVINE_CDM_ID]);
      const status = components.status();
      for (const [id, component] of Object.entries(status)) {
        log.info(`Widevine: component ${component.title ?? id} status=${component.status} version=${component.version ?? "none"}`);
      }
      const widevine = status[components.WIDEVINE_CDM_ID];
      log.info(`Widevine: ready after ${Date.now() - started} ms`);
      memoryStore.set("widevineStatus", { state: "ready", version: widevine?.version ?? undefined });
      return true;
    } catch (error) {
      const details = (error as Electron.ComponentsError)?.errors?.map(item => `${item.detail?.id ?? "component"}: ${item.message}`).join("; ");
      log.error("Widevine: component installation failed", details || (error instanceof Error ? error.message : error));
      memoryStore.set("widevineStatus", { state: "error", message: "Widevine could not be installed. Protected playback is unavailable." });
      // Not cached: a failed download (e.g. offline on first run) is tried again by the next call (EngineHost retries).
      widevineReady = null;
      return false;
    }
  })();
  return widevineReady;
}
