// Resolves the now-playing track URI (spotify:track:<id> / spotify:episode:<id>).
//
// The player bar's title link ("context-item-link") points at the album, so the URI is not in the
// isolated world's DOM. The main-world hook reads it from the now-playing widget's React props
// ("nowPlaying" op, scripts/page-hook.script.js). Both worlds compute the same key from the DOM
// (widget aria-label + title link href); a result is only used for the key it was read for, so a
// lookup that races a track change is discarded.
//
// While a lookup for a new track is in flight the preload holds the track field back for at most
// HOLD_MS, so consumers see one track change with a URI instead of a URI-less track followed by the
// same track with a URI. When no URI can be found the track is sent with uri "".

import { find } from "./selectors";

export const TRACK_URI_PATTERN = /^spotify:(track|episode):([A-Za-z0-9]{22})$/;

const HOLD_MS = 1500;
const RETRY_MS = 2000;
const MAX_ATTEMPTS = 3;

/** The key both worlds derive from the now-playing widget. "" when there is no widget. */
export function nowPlayingKey(root: ParentNode = document): string {
  const widget = find("nowPlayingWidget", root, false);
  if (!widget) return "";
  const link = widget.querySelector('[data-testid="context-item-link"]');
  return `${widget.getAttribute("aria-label") ?? ""}\n${link?.getAttribute("href") ?? ""}`;
}

/**
 * Validates the hook's untrusted "nowPlaying" result: { key: string, uris: string[] }. Returns the
 * URI most of the props agree on (ties: first seen), or "" when none is valid.
 */
export function parseNowPlaying(result: unknown): { key: string; uri: string } | null {
  if (!result || typeof result !== "object" || Array.isArray(result)) return null;
  const { key, uris } = result as Record<string, unknown>;
  if (typeof key !== "string" || key.length > 2000) return null;
  const counts = new Map<string, number>();
  if (Array.isArray(uris)) {
    for (const uri of uris.slice(0, 20)) {
      if (typeof uri === "string" && TRACK_URI_PATTERN.test(uri)) counts.set(uri, (counts.get(uri) ?? 0) + 1);
    }
  }
  let best = "";
  let bestCount = 0;
  for (const [uri, count] of counts) {
    if (count > bestCount) {
      best = uri;
      bestCount = count;
    }
  }
  return { key, uri: best };
}

export type IdentityLookup = () => Promise<{ ok: boolean; result: unknown }>;

export class TrackIdentity {
  private key = "";
  private uri = "";
  private changedAt = 0;
  private lastAttemptAt = Number.NEGATIVE_INFINITY;
  private attempts = 0;
  private inflight = false;

  constructor(
    private readonly lookup: IdentityLookup,
    private readonly onResolved: () => void,
    /** False while the main-world hook is not installed; no attempts are spent then. */
    private readonly available: () => boolean = () => true,
    private readonly now: () => number = Date.now
  ) {}

  /**
   * The URI for the widget currently showing `key`, starting a lookup when needed. `pending` is true
   * while the caller should hold back a URI-less track (a lookup for this key is still expected).
   */
  public resolve(key: string): { uri: string; pending: boolean } {
    const now = this.now();
    if (key !== this.key) {
      this.key = key;
      this.uri = "";
      this.attempts = 0;
      this.changedAt = now;
      this.lastAttemptAt = Number.NEGATIVE_INFINITY;
    }
    if (!key || this.uri) return { uri: this.uri, pending: false };
    if (!this.available()) return { uri: "", pending: false };
    if (!this.inflight && this.attempts < MAX_ATTEMPTS && now - this.lastAttemptAt >= RETRY_MS) this.start(key, now);
    return { uri: "", pending: now - this.changedAt < HOLD_MS && (this.inflight || this.attempts < MAX_ATTEMPTS) };
  }

  /** Accepts a URI found another way (e.g. the visible queue's "Now playing" row) for `key`. */
  public provide(key: string, uri: string): void {
    if (key && key === this.key && TRACK_URI_PATTERN.test(uri)) this.uri = uri;
  }

  private start(key: string, now: number): void {
    this.inflight = true;
    this.attempts++;
    this.lastAttemptAt = now;
    void this.lookup()
      .then(({ ok, result }) => {
        const parsed = ok ? parseNowPlaying(result) : null;
        if (parsed?.uri && parsed.key === key && this.key === key) this.uri = parsed.uri;
      })
      .catch((): undefined => undefined)
      .finally(() => {
        this.inflight = false;
        if (this.key === key) this.onResolved();
      });
  }
}
