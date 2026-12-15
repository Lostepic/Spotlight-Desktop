// Isolated-world side of the main-world hook (scripts/page-hook.script.js).
// Everything received here comes from the page's JavaScript world and is untrusted.

import { webFrame } from "electron";
import pageHookScript from "./scripts/page-hook.script?raw";

export type PagePosition = {
  /** Seconds, or null when the page cleared the position state. */
  duration: number | null;
  position: number | null;
  playbackRate: number;
  receivedAt: number;
};

export type PageMediaState = {
  paused: boolean;
  ended: boolean;
  waiting: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  sinkId: string;
};

type PendingRequest = { resolve: (value: { ok: boolean; result: unknown }) => void; timer: ReturnType<typeof setTimeout> };

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const finiteOrNull = (value: unknown): number | null => (finite(value) && value >= 0 && value < 1e7 ? value : null);

function parse(detail: unknown): Record<string, unknown> | null {
  if (typeof detail !== "string" || detail.length > 10_000) return null;
  try {
    const value = JSON.parse(detail);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

export function sanitizeMediaState(value: unknown): PageMediaState | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  return {
    paused: raw.paused === true,
    ended: raw.ended === true,
    waiting: raw.waiting === true,
    currentTime: finiteOrNull(raw.currentTime) ?? 0,
    duration: finiteOrNull(raw.duration) ?? 0,
    volume: finite(raw.volume) && raw.volume >= 0 && raw.volume <= 1 ? raw.volume : 1,
    muted: raw.muted === true,
    sinkId: typeof raw.sinkId === "string" ? raw.sinkId.slice(0, 512) : ""
  };
}

export class PageBridge {
  private readonly token = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
  private nextId = 1;
  private readonly pending = new Map<number, PendingRequest>();
  private ready = false;
  public position: PagePosition | null = null;
  public media: PageMediaState | null = null;
  /** Date.now() when `media` was last received from the hook. */
  public mediaReceivedAt = 0;

  constructor(
    private readonly onPosition: () => void,
    private readonly onMedia: () => void
  ) {
    document.addEventListener(`${this.token}:position`, event => {
      const value = parse((event as CustomEvent).detail);
      if (!value) return;
      this.position = {
        duration: finiteOrNull(value.duration),
        position: finiteOrNull(value.position),
        playbackRate: finite(value.playbackRate) ? value.playbackRate : 1,
        receivedAt: Date.now()
      };
      this.onPosition();
    });
    document.addEventListener(`${this.token}:media`, event => {
      const value = parse((event as CustomEvent).detail);
      const media = sanitizeMediaState(value);
      if (!media) return;
      this.media = media;
      this.mediaReceivedAt = Date.now();
      this.onMedia();
    });
    document.addEventListener(`${this.token}:result`, event => {
      const value = parse((event as CustomEvent).detail);
      if (!value || typeof value.id !== "number") return;
      const request = this.pending.get(value.id);
      if (!request) return;
      this.pending.delete(value.id);
      clearTimeout(request.timer);
      request.resolve({ ok: value.ok === true, result: value.result });
    });
    document.addEventListener(`${this.token}:ready`, () => {
      this.ready = true;
    });
  }

  /** Installs the main-world hook. Safe to call once per page load. */
  public async install(): Promise<void> {
    try {
      const hook = await webFrame.executeJavaScript(pageHookScript);
      if (typeof hook === "function") hook(this.token);
    } catch {
      // The page still works without the hook; state falls back to the DOM.
    }
  }

  /** Raw now-playing lookup; validated by track-identity.ts. */
  public nowPlaying(): Promise<{ ok: boolean; result: unknown }> {
    return this.request("nowPlaying", {}, 1500);
  }

  public get installed(): boolean {
    return this.ready;
  }

  /** Sends an operation to the main-world hook. Resolves {ok:false} on timeout. */
  public request(op: string, payload: Record<string, unknown> = {}, timeoutMs = 2000): Promise<{ ok: boolean; result: unknown }> {
    if (!this.ready) return Promise.resolve({ ok: false, result: null });
    const id = this.nextId++;
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ ok: false, result: null });
      }, timeoutMs);
      this.pending.set(id, { resolve, timer });
      document.dispatchEvent(new CustomEvent(`${this.token}:command`, { detail: JSON.stringify({ ...payload, id, op }) }));
    });
  }

  /** Asks the hook for the tracked media element's current state (null when none was played yet). */
  public async readMedia(): Promise<PageMediaState | null> {
    const { ok, result } = await this.request("media");
    const media = ok ? sanitizeMediaState(result) : null;
    if (media) {
      this.media = media;
      this.mediaReceivedAt = Date.now();
    }
    return media;
  }
}
