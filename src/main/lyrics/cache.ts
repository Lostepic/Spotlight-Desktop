import type { LrclibResult } from "./lrclib";

// Size-capped LRU cache of LRCLIB lookups in one JSON file under userData. Negative results
// ("notFound") are cached too so tracks without lyrics do not hit LRCLIB on every play. The file
// is loaded lazily, written in the background (debounced, temp file + rename) and never blocks the UI.

export type LyricsCacheEntry = {
  value: LrclibResult;
  storedAt: number;
  expiresAt: number;
  size: number;
};

export type CacheFs = {
  readFile(path: string, encoding: "utf8"): Promise<string>;
  writeFile(path: string, data: string, encoding: "utf8"): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  mkdir(path: string, options: { recursive: true }): Promise<unknown>;
};

export type LyricsCacheOptions = {
  file: string;
  fs: CacheFs;
  dirname(path: string): string;
  maxBytes?: number;
  maxEntries?: number;
  now?: () => number;
  saveDelayMs?: number;
  log?: (message: string, error?: unknown) => void;
};

const DAY = 24 * 60 * 60 * 1000;
/** Synced lyrics rarely change. */
export const SYNCED_TTL_MS = 60 * DAY;
/** Someone may add timing later. */
export const PLAIN_TTL_MS = 14 * DAY;
export const NOT_FOUND_TTL_MS = 3 * DAY;
const FILE_VERSION = 1;

export function ttlFor(result: LrclibResult): number {
  if (result.kind === "synced" || result.kind === "instrumental") return SYNCED_TTL_MS;
  if (result.kind === "plain") return PLAIN_TTL_MS;
  return NOT_FOUND_TTL_MS;
}

function validResult(value: unknown): value is LrclibResult {
  if (!value || typeof value !== "object") return false;
  const result = value as Record<string, unknown>;
  switch (result.kind) {
    case "synced":
      return typeof result.synced === "string" && typeof result.plain === "string";
    case "plain":
      return typeof result.plain === "string";
    case "instrumental":
    case "notFound":
      return true;
    default:
      return false;
  }
}

export class LyricsCache {
  /** Map order is LRU order: oldest first. */
  private entries = new Map<string, LyricsCacheEntry>();
  private totalBytes = 0;
  private loading: Promise<void> | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private saving: Promise<void> = Promise.resolve();
  /** Changed since the last write. A cache that was never changed is never written, so a quit
   *  before (or during) the lazy load cannot overwrite the file with an empty list. */
  private dirty = false;
  private readonly maxBytes: number;
  private readonly maxEntries: number;
  private readonly now: () => number;

  constructor(private readonly options: LyricsCacheOptions) {
    this.maxBytes = options.maxBytes ?? 8 * 1024 * 1024;
    this.maxEntries = options.maxEntries ?? 2000;
    this.now = options.now ?? Date.now;
  }

  get size(): number {
    return this.entries.size;
  }

  get bytes(): number {
    return this.totalBytes;
  }

  private load(): Promise<void> {
    this.loading ??= (async () => {
      try {
        const parsed = JSON.parse(await this.options.fs.readFile(this.options.file, "utf8")) as { version?: number; entries?: unknown };
        if (parsed?.version !== FILE_VERSION || !Array.isArray(parsed.entries)) return;
        const now = this.now();
        for (const item of parsed.entries) {
          if (!Array.isArray(item) || typeof item[0] !== "string") continue;
          const entry = item[1] as LyricsCacheEntry;
          if (!entry || typeof entry.expiresAt !== "number" || entry.expiresAt <= now || !validResult(entry.value)) continue;
          this.insert(item[0], { value: entry.value, storedAt: Number(entry.storedAt) || now, expiresAt: entry.expiresAt, size: 0 });
        }
        this.evict();
      } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") this.options.log?.("Lyrics cache could not be read; starting empty", error);
      }
    })();
    return this.loading;
  }

  private insert(key: string, entry: LyricsCacheEntry): void {
    this.remove(key);
    entry.size = key.length + JSON.stringify(entry.value).length + 48;
    this.entries.set(key, entry);
    this.totalBytes += entry.size;
  }

  private remove(key: string): void {
    const existing = this.entries.get(key);
    if (!existing) return;
    this.entries.delete(key);
    this.totalBytes -= existing.size;
  }

  private evict(): void {
    for (const key of this.entries.keys()) {
      if (this.totalBytes <= this.maxBytes && this.entries.size <= this.maxEntries) break;
      this.remove(key);
    }
  }

  async get(key: string): Promise<LrclibResult | null> {
    await this.load();
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= this.now()) {
      this.remove(key);
      this.scheduleSave();
      return null;
    }
    // Refresh LRU position without rewriting the file for a read.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  async set(key: string, value: LrclibResult, ttlMs = ttlFor(value)): Promise<void> {
    await this.load();
    const now = this.now();
    this.insert(key, { value, storedAt: now, expiresAt: now + ttlMs, size: 0 });
    this.evict();
    this.scheduleSave();
  }

  async delete(key: string): Promise<void> {
    await this.load();
    if (!this.entries.has(key)) return;
    this.remove(key);
    this.scheduleSave();
  }

  private scheduleSave(): void {
    this.dirty = true;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.flush();
    }, this.options.saveDelayMs ?? 2000);
    (this.saveTimer as { unref?: () => void }).unref?.();
  }

  /** Writes pending changes now (also used on quit). */
  flush(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.saving = this.saving.then(async () => {
      if (!this.dirty) return;
      // Writes always include what is on disk: changes only happen after load(), but wait for it anyway.
      await this.load();
      this.dirty = false;
      const data = JSON.stringify({
        version: FILE_VERSION,
        entries: [...this.entries.entries()].map(([key, { value, storedAt, expiresAt }]) => [key, { value, storedAt, expiresAt }])
      });
      const temp = `${this.options.file}.tmp`;
      try {
        await this.options.fs.mkdir(this.options.dirname(this.options.file), { recursive: true });
        await this.options.fs.writeFile(temp, data, "utf8");
        await this.options.fs.rename(temp, this.options.file);
      } catch (error) {
        this.dirty = true;
        this.options.log?.("Lyrics cache could not be written", error);
      }
    });
    return this.saving;
  }
}
