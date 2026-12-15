import { streamDeck } from "@elgato/streamdeck";
import { cachedArtwork, loadArtwork } from "./artwork.js";
import { SpotlightClient } from "./client.js";
import { pickArtworkUrl } from "./logic.js";
import type { KeyView } from "./render.js";
import type { GlobalSettings } from "./types.js";

/** Something that redraws its visible instances from the shared state. */
export interface Refreshable {
  refresh(reason: "state" | "tick"): void;
}

/**
 * Shared plugin state: the single companion connection, the current artwork, and the list of
 * action classes to redraw when anything changes.
 */
class Hub {
  readonly client = new SpotlightClient(settings => streamDeck.settings.setGlobalSettings<GlobalSettings>(settings));
  private readonly views = new Set<Refreshable>();
  private artUrl: string | null = null;
  private art: string | null = null;
  private tickCount = 0;
  private ticker: NodeJS.Timeout | null = null;

  constructor() {
    this.client.on("status", () => this.refreshAll());
    this.client.on("state", () => {
      this.updateArtwork();
      this.refreshAll();
    });
  }

  register(view: Refreshable) {
    this.views.add(view);
  }

  /** Called whenever the status the property inspector shows may have changed. */
  onStatusChange(listener: () => void) {
    this.client.on("status", listener);
    this.client.on("pairing", listener);
  }

  start(settings: GlobalSettings) {
    this.client.configure(settings);
    this.ticker ??= setInterval(() => {
      this.tickCount++;
      for (const view of this.views) view.refresh("tick");
    }, 450);
  }

  view(): KeyView {
    return {
      status: this.client.status,
      snapshot: this.client.snapshot,
      art: this.art,
      now: Date.now(),
      tick: this.tickCount,
      clockOffsetMs: this.client.clockOffsetMs
    };
  }

  refreshAll() {
    for (const view of this.views) view.refresh("state");
  }

  private updateArtwork() {
    const url = pickArtworkUrl(this.client.snapshot?.track);
    if (url === this.artUrl) return;
    this.artUrl = url;
    this.art = cachedArtwork(url);
    if (this.art || !url) return;
    void loadArtwork(url).then(data => {
      if (this.artUrl !== url || !data) return;
      this.art = data;
      this.refreshAll();
    });
  }
}

export const hub = new Hub();
