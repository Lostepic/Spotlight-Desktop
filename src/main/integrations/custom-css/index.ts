import { WebContentsView } from "electron";
import fs from "fs";
import path from "node:path";
import { readLocalText } from "../../local-text";
import { isPlayerPage } from "../../music-access";
import Conf from "conf";
import log from "electron-log";

import IIntegration from "../integration";
import { StoreSchema } from "~shared/store/schema";

export default class CustomCSS implements IIntegration {
  private view: WebContentsView;
  private store: Conf<StoreSchema>;
  private isEnabled = false;
  private hasInjectedOnce = false;

  private customCSSKey: string | null = null;
  private storeListener: (() => void) | null = null;

  private currentWatcher: fs.FSWatcher | null = null;
  private watchDebounce: NodeJS.Timeout | null = null;
  // Removing and inserting CSS are asynchronous. Running them strictly one after another keeps
  // overlapping updates (file saves, reloads, setting changes) from leaving a stale sheet behind.
  private pending: Promise<void> = Promise.resolve();

  public provide(store: Conf<StoreSchema>, view: WebContentsView): void {
    let viewChanged = false;
    if (view !== this.view) {
      viewChanged = true;
    }

    this.view = view;
    this.store = store;

    if (viewChanged) {
      this.customCSSKey = null;
    }

    if ((this.isEnabled && !this.hasInjectedOnce) || (this.isEnabled && viewChanged)) {
      this.enable();
    }
  }

  public enable(): void {
    this.isEnabled = true;
    if (!this.view || this.customCSSKey) return;

    this.updateCSS();

    // Listen to updates to the custom CSS file
    if (this.storeListener) {
      this.storeListener();
      this.storeListener = null;
    }
    this.storeListener = this.store.onDidChange("appearance", (newState, oldState) => {
      if (newState?.customCSSEnabled && oldState?.customCSSPath != newState.customCSSPath) {
        this.updateCSS();
      }
    });
  }

  public disable(): void {
    this.isEnabled = false;
    this.hasInjectedOnce = false;
    this.enqueue(() => this.removeCSS());
    this.closeWatcher();

    if (this.storeListener) {
      this.storeListener();
      this.storeListener = null;
    }
  }

  public updateCSS(): void {
    this.enqueue(async () => {
      if (!this.isEnabled) return;
      await this.removeCSS();
      await this.injectCSS();
    });
  }

  // --------------------------------------------------

  private enqueue(operation: () => Promise<void>): void {
    this.pending = this.pending.then(operation).catch(error => {
      log.warn("Custom CSS update failed", error instanceof Error ? error.message : error);
    });
  }

  private usableView(): WebContentsView | null {
    return this.view && !this.view.webContents.isDestroyed() ? this.view : null;
  }

  private async injectCSS(): Promise<void> {
    const view = this.usableView();
    if (!view || !isPlayerPage(view.webContents.getURL())) return;
    this.hasInjectedOnce = true;

    const cssPath: string | null = this.store.get("appearance.customCSSPath");
    if (typeof cssPath !== "string" || !path.isAbsolute(cssPath) || path.extname(cssPath).toLowerCase() !== ".css" || /^[\\/]{2}/.test(cssPath)) {
      this.closeWatcher();
      return;
    }

    const content = await readLocalText(cssPath, 2 * 1024 * 1024);
    if (content === null) {
      this.closeWatcher();
      return;
    }

    if (!this.isEnabled || this.usableView() !== view || !isPlayerPage(view.webContents.getURL())) return;
    const key = await view.webContents.insertCSS(content);
    if (view !== this.view) return;
    this.customCSSKey = key;
    this.watchCSSFile(cssPath);
  }

  private async removeCSS(): Promise<void> {
    const key = this.customCSSKey;
    if (key === null) return;
    this.customCSSKey = null;

    const view = this.usableView();
    if (!view) return;
    await view.webContents.removeInsertedCSS(key);
  }

  private closeWatcher(): void {
    if (this.watchDebounce) {
      clearTimeout(this.watchDebounce);
      this.watchDebounce = null;
    }
    if (this.currentWatcher) {
      this.currentWatcher.close();
      this.currentWatcher = null;
    }
  }

  private watchCSSFile(file: string): void {
    this.closeWatcher();

    // Watch for changes to the custom CSS file
    // and update the CSS when it changes
    try {
      this.currentWatcher = fs.watch(file, {}, (type, filename) => {
        if (type === "change") {
          // Editors report a single save as several change events.
          if (this.watchDebounce) clearTimeout(this.watchDebounce);
          this.watchDebounce = setTimeout(() => {
            this.watchDebounce = null;
            this.updateCSS();
          }, 150);
        } else if (type === "rename") {
          if (filename) {
            this.closeWatcher();
            this.store.set("appearance.customCSSPath", null);
            this.enqueue(() => this.removeCSS());
          }
        }
      });
      this.currentWatcher.on("error", () => this.closeWatcher());
    } catch (error) {
      log.warn("Custom CSS file could not be watched", error instanceof Error ? error.message : error);
    }
  }
}
