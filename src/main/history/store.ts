import fs from "fs";
import fsp, { type FileHandle } from "fs/promises";
import path from "path";
import { trackKey, type HistoryEntry } from "../../shared/history";

// Append-only JSON Lines, one file per calendar month (plays-YYYY-MM.jsonl, local time).
// Loaded once into memory; compacted on load (invalid lines, duplicates and order fixed by an
// atomic rewrite) and capped at MAX_ENTRIES by dropping the oldest plays.

export const MAX_ENTRIES = 300_000;
const MAX_FILE_BYTES = 64 * 1024 * 1024;
const MAX_TEXT = 300;
const MAX_ARTISTS = 20;
const FILE_PATTERN = /^plays-(\d{4})-(\d{2})\.jsonl$/;
const EARLIEST = Date.UTC(2000, 0, 1);

export type HistoryLogger = { warn(...args: unknown[]): void; info?(...args: unknown[]): void };

function text(value: unknown, max = MAX_TEXT): string | null {
  if (typeof value !== "string") return null;
  return value.slice(0, max);
}

function boundedNumber(value: unknown, min: number, max: number): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max ? Math.round(value) : null;
}

/** Validates one stored line (or anything else untrusted) into a HistoryEntry. */
export function parseHistoryEntry(value: unknown, now = Date.now()): HistoryEntry | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const playedAt = boundedNumber(raw.playedAt, EARLIEST, now + 86_400_000);
  const listenedMs = boundedNumber(raw.listenedMs, 0, 86_400_000);
  const durationMs = boundedNumber(raw.durationMs ?? 0, 0, 86_400_000);
  const title = text(raw.title);
  const album = text(raw.album ?? "");
  const uri = text(raw.uri ?? "", 200);
  if (playedAt === null || listenedMs === null || durationMs === null || !title || album === null || uri === null) return null;
  if (!Array.isArray(raw.artists)) return null;
  const artists = raw.artists
    .map(artist => text(artist))
    .filter((artist): artist is string => !!artist)
    .slice(0, MAX_ARTISTS);
  const entry: HistoryEntry = {
    playedAt,
    listenedMs,
    durationMs,
    uri,
    title,
    artists,
    album,
    provider: raw.provider === "connect" ? "connect" : "web",
    kind: raw.kind === "episode" ? "episode" : "track"
  };
  const albumId = text(raw.albumId, 64);
  if (albumId && /^[A-Za-z0-9]{1,64}$/.test(albumId)) entry.albumId = albumId;
  const artworkUrl = text(raw.artworkUrl, 500);
  if (artworkUrl && /^https:\/\//.test(artworkUrl)) entry.artworkUrl = artworkUrl;
  const contextUri = text(raw.contextUri, 200);
  if (contextUri && /^spotify:/.test(contextUri)) entry.contextUri = contextUri;
  return entry;
}

export function monthFileName(ms: number): string {
  const date = new Date(ms);
  const month = date.getMonth() + 1;
  return `plays-${date.getFullYear()}-${month < 10 ? "0" : ""}${month}.jsonl`;
}

function entryId(entry: HistoryEntry): string {
  return `${entry.playedAt}|${trackKey(entry)}`;
}

function serialise(entries: HistoryEntry[]): string {
  return entries.map(entry => JSON.stringify(entry)).join("\n") + (entries.length ? "\n" : "");
}

/** CSV with one row per play. Cells that a spreadsheet would treat as a formula are prefixed with '. */
export function historyToCsv(entries: readonly HistoryEntry[]): string {
  const cell = (value: string | number): string => {
    let textValue = String(value);
    if (typeof value === "string" && /^[=+\-@\t\r]/.test(textValue)) textValue = `'${textValue}`;
    return /[",\r\n]/.test(textValue) ? `"${textValue.replace(/"/g, '""')}"` : textValue;
  };
  const header = ["played_at", "title", "artists", "album", "uri", "listened_ms", "duration_ms", "kind", "provider", "context_uri"];
  const rows = entries.map(entry =>
    [
      new Date(entry.playedAt).toISOString(),
      entry.title,
      entry.artists.join("; "),
      entry.album,
      entry.uri,
      entry.listenedMs,
      entry.durationMs,
      entry.kind,
      entry.provider,
      entry.contextUri ?? ""
    ]
      .map(cell)
      .join(",")
  );
  return [header.join(","), ...rows].join("\r\n") + "\r\n";
}

export class HistoryStore {
  private entries: HistoryEntry[] = [];
  private ids = new Set<string>();
  private queue: Promise<unknown> = Promise.resolve();
  private loaded: Promise<void>;
  private changeListeners = new Set<() => void>();
  /** Month files too large to load. Never rewritten or deleted here, so their plays are kept on disk. */
  private skipped = new Set<string>();
  /** Plays kept outside their month file because that file is in `skipped` (id → file). */
  private storedIn = new Map<string, string>();
  /** Files known to end with a newline (checked once before the first append of the session). */
  private terminated = new Set<string>();
  /** Increments on every change, for caches. */
  public version = 0;

  constructor(
    private readonly directory: string,
    private readonly logger: HistoryLogger = console,
    private readonly maxEntries = MAX_ENTRIES
  ) {
    this.loaded = this.enqueue(() => this.load());
  }

  /** Resolves once the history on disk has been read (and compacted). */
  public ready(): Promise<void> {
    return this.loaded;
  }

  /** All plays, oldest first. Do not mutate. */
  public all(): readonly HistoryEntry[] {
    return this.entries;
  }

  public onChange(listener: () => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  public append(entry: HistoryEntry): Promise<void> {
    return this.enqueue(async () => {
      const parsed = parseHistoryEntry(entry);
      if (!parsed) return;
      const id = entryId(parsed);
      if (this.ids.has(id)) return;
      await fsp.mkdir(this.directory, { recursive: true });
      const file = monthFileName(parsed.playedAt);
      const prefix = this.terminated.has(file) ? "" : await this.missingNewline(file);
      await fsp.appendFile(path.join(this.directory, file), prefix + JSON.stringify(parsed) + "\n", "utf8");
      this.terminated.add(file);
      this.insert(parsed, id);
      if (this.entries.length > this.maxEntries) await this.enforceCap();
      this.changed();
    });
  }

  /** Synchronous append for app quit, when there is no time for the queue. */
  public appendSync(entry: HistoryEntry): void {
    const parsed = parseHistoryEntry(entry);
    if (!parsed || this.ids.has(entryId(parsed))) return;
    try {
      fs.mkdirSync(this.directory, { recursive: true });
      const file = monthFileName(parsed.playedAt);
      const prefix = this.terminated.has(file) ? "" : this.missingNewlineSync(file);
      fs.appendFileSync(path.join(this.directory, file), prefix + JSON.stringify(parsed) + "\n", "utf8");
      this.terminated.add(file);
      this.insert(parsed, entryId(parsed));
    } catch (error) {
      this.logger.warn("History: could not save the last play", error);
    }
  }

  /**
   * "\n" when the file's last write was cut off (crash or power loss mid-append), so the next play
   * starts on its own line instead of joining the partial one and being lost with it on load.
   */
  private async missingNewline(file: string): Promise<string> {
    let handle: FileHandle | undefined;
    try {
      handle = await fsp.open(path.join(this.directory, file), "r");
      const { size } = await handle.stat();
      if (size === 0) return "";
      const last = Buffer.alloc(1);
      await handle.read(last, 0, 1, size - 1);
      return last[0] === 0x0a ? "" : "\n";
    } catch {
      return "";
    } finally {
      await handle?.close();
    }
  }

  private missingNewlineSync(file: string): string {
    let descriptor: number | undefined;
    try {
      descriptor = fs.openSync(path.join(this.directory, file), "r");
      const { size } = fs.fstatSync(descriptor);
      if (size === 0) return "";
      const last = Buffer.alloc(1);
      fs.readSync(descriptor, last, 0, 1, size - 1);
      return last[0] === 0x0a ? "" : "\n";
    } catch {
      return "";
    } finally {
      if (descriptor !== undefined) fs.closeSync(descriptor);
    }
  }

  /** The file a play is stored in. */
  private fileFor(entry: HistoryEntry): string {
    return this.storedIn.get(entryId(entry)) ?? monthFileName(entry.playedAt);
  }

  public clear(): Promise<void> {
    return this.enqueue(async () => {
      for (const file of await this.files()) await fsp.rm(path.join(this.directory, file), { force: true });
      this.entries = [];
      this.ids.clear();
      this.storedIn.clear();
      this.skipped.clear();
      this.terminated.clear();
      this.changed();
    });
  }

  public async sizeBytes(): Promise<number> {
    let total = 0;
    for (const file of await this.files()) {
      try {
        total += (await fsp.stat(path.join(this.directory, file))).size;
      } catch {
        // Removed meanwhile.
      }
    }
    return total;
  }

  private insert(entry: HistoryEntry, id: string): void {
    this.ids.add(id);
    const last = this.entries.at(-1);
    if (!last || last.playedAt <= entry.playedAt) {
      this.entries.push(entry);
      return;
    }
    // Rare (clock changes): keep the array sorted.
    let low = 0;
    let high = this.entries.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.entries[middle].playedAt <= entry.playedAt) low = middle + 1;
      else high = middle;
    }
    this.entries.splice(low, 0, entry);
  }

  private changed(): void {
    this.version++;
    for (const listener of this.changeListeners) {
      try {
        listener();
      } catch (error) {
        this.logger.warn("History change listener failed", error);
      }
    }
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task);
    this.queue = run.catch(error => this.logger.warn("History: storage operation failed", error));
    return run;
  }

  private async files(): Promise<string[]> {
    try {
      return (await fsp.readdir(this.directory)).filter(file => FILE_PATTERN.test(file)).sort();
    } catch {
      return [];
    }
  }

  private async load(): Promise<void> {
    const now = Date.now();
    const loaded: HistoryEntry[] = [];
    const seen = new Set<string>();
    /** Files to rewrite: invalid, duplicate, misplaced or unordered lines, or receiving misplaced plays. */
    const dirty = new Set<string>();
    const skipped = new Set<string>();
    const storedIn = new Map<string, string>();
    const files = await this.files();
    for (const file of files) {
      try {
        if ((await fsp.stat(path.join(this.directory, file))).size > MAX_FILE_BYTES) skipped.add(file);
      } catch {
        // Read below reports it.
      }
    }
    for (const file of files) {
      const full = path.join(this.directory, file);
      let content: string;
      try {
        const stat = await fsp.stat(full);
        if (skipped.has(file) || stat.size > MAX_FILE_BYTES) {
          skipped.add(file);
          this.logger.warn(`History: skipping ${file}, larger than ${MAX_FILE_BYTES} bytes`);
          continue;
        }
        content = await fsp.readFile(full, "utf8");
      } catch (error) {
        this.logger.warn(`History: could not read ${file}`, error);
        continue;
      }
      let previous = -Infinity;
      for (const line of content.split("\n")) {
        if (!line.trim()) continue;
        let entry: HistoryEntry | null;
        try {
          entry = parseHistoryEntry(JSON.parse(line), now);
        } catch {
          entry = null;
        }
        if (!entry) {
          dirty.add(file);
          continue;
        }
        const id = entryId(entry);
        if (seen.has(id)) {
          dirty.add(file);
          continue;
        }
        const home = monthFileName(entry.playedAt);
        if (home !== file && skipped.has(home)) {
          // Its month file is too large to load (and must not be rewritten): leave the play where it is.
          storedIn.set(id, file);
        } else if (home !== file) {
          // Clock or time zone change: move it to the right month file.
          dirty.add(file);
          dirty.add(home);
        }
        if (entry.playedAt < previous) dirty.add(file);
        previous = entry.playedAt;
        seen.add(id);
        loaded.push(entry);
      }
    }
    loaded.sort((a, b) => a.playedAt - b.playedAt);
    this.entries = loaded;
    this.ids = seen;
    this.skipped = skipped;
    this.storedIn = storedIn;
    for (const file of skipped) dirty.delete(file);
    if (dirty.size) {
      const byFile = new Map<string, HistoryEntry[]>();
      for (const entry of loaded) {
        const file = this.fileFor(entry);
        if (!dirty.has(file)) continue;
        const list = byFile.get(file);
        if (list) list.push(entry);
        else byFile.set(file, [entry]);
      }
      for (const file of dirty) {
        const entries = byFile.get(file);
        if (entries?.length) await this.rewriteFile(file, entries);
        else await fsp.rm(path.join(this.directory, file), { force: true });
      }
      this.logger.info?.(`History: compacted ${dirty.size} file(s)`);
    }
    if (this.entries.length > this.maxEntries) await this.enforceCap();
    this.changed();
  }

  /** Drops the oldest plays beyond the cap, deleting whole month files where possible. */
  private async enforceCap(): Promise<void> {
    const excess = this.entries.length - this.maxEntries;
    if (excess <= 0) return;
    const dropped = this.entries.splice(0, excess);
    for (const entry of dropped) this.ids.delete(entryId(entry));
    const touched = new Set(dropped.map(entry => this.fileFor(entry)));
    for (const entry of dropped) this.storedIn.delete(entryId(entry));
    for (const file of touched) {
      if (this.skipped.has(file)) continue;
      const remaining = this.entries.filter(entry => this.fileFor(entry) === file);
      if (remaining.length) await this.rewriteFile(file, remaining);
      else await fsp.rm(path.join(this.directory, file), { force: true });
    }
    this.logger.info?.(`History: dropped ${excess} oldest plays (cap ${this.maxEntries})`);
  }

  /** Atomic rewrite: temp file, then rename over the original. */
  private async rewriteFile(file: string, entries: HistoryEntry[]): Promise<void> {
    await fsp.mkdir(this.directory, { recursive: true });
    const target = path.join(this.directory, file);
    const temp = `${target}.${process.pid}.tmp`;
    const sorted = [...entries].sort((a, b) => a.playedAt - b.playedAt);
    await fsp.writeFile(temp, serialise(sorted), "utf8");
    await fsp.rename(temp, target);
  }
}
