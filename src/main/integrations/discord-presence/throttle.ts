export type ThrottleOptions = {
  /** Wait this long after a change so a burst of changes becomes one update. */
  coalesceMs: number;
  /** At most `limit` sends per `windowMs` (Discord: 5 activity updates per 20 seconds). */
  limit: number;
  windowMs: number;
};

export const DISCORD_THROTTLE: ThrottleOptions = { coalesceMs: 750, limit: 5, windowMs: 20_000 };

/**
 * Coalesces values and sends only the latest, within a sliding-window rate limit. A value whose key
 * equals the last one sent is dropped. `send` returns false when it could not send (not connected);
 * the value is then forgotten, and `reset()` is expected once the connection is back.
 */
export class ActivityThrottle<T> {
  private sentAt: number[] = [];
  private pending: { value: T; key: string } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private lastKey: string | null;

  constructor(
    private readonly send: (value: T) => boolean,
    private readonly initialKey: string,
    private readonly options: ThrottleOptions = DISCORD_THROTTLE
  ) {
    this.lastKey = initialKey;
  }

  public push(value: T, key: string): void {
    if (key === this.lastKey) {
      this.pending = null;
      return;
    }
    this.pending = { value, key };
    this.schedule(this.options.coalesceMs);
  }

  /** Number of sends inside the current window. */
  public get recentSends(): number {
    this.prune(Date.now());
    return this.sentAt.length;
  }

  /** Forget what was sent (e.g. after reconnecting, when Discord shows nothing). Keeps the rate window. */
  public reset(): void {
    this.cancel();
    this.lastKey = this.initialKey;
  }

  public cancel(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.pending = null;
  }

  private prune(now: number): void {
    while (this.sentAt.length && this.sentAt[0] <= now - this.options.windowMs) this.sentAt.shift();
  }

  private schedule(minimumDelay: number): void {
    if (this.timer) return;
    const now = Date.now();
    this.prune(now);
    const delay = this.sentAt.length >= this.options.limit ? Math.max(minimumDelay, this.sentAt[0] + this.options.windowMs - now) : minimumDelay;
    this.timer = setTimeout(() => this.flush(), delay);
    (this.timer as { unref?: () => void }).unref?.();
  }

  private flush(): void {
    this.timer = null;
    const pending = this.pending;
    if (!pending) return;
    const now = Date.now();
    this.prune(now);
    if (this.sentAt.length >= this.options.limit) {
      this.schedule(0);
      return;
    }
    this.pending = null;
    if (pending.key === this.lastKey) return;
    if (!this.send(pending.value)) return;
    this.lastKey = pending.key;
    this.sentAt.push(now);
  }
}
