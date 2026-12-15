import { ref, shallowRef } from "vue";
import type { CommandResult } from "~shared/playback";

// Which songs and albums are saved in the user's library, for the hearts on rows. State is filled in batches
// (ensureSaved) from playback:libraryContains and updated optimistically by setSaved. The hearts only show
// once the library check has worked at least once (libraryAvailable), so an unavailable API shows nothing.

const SAVABLE = /^spotify:(track|episode|album|show):[A-Za-z0-9]{22}$/;
const BATCH = 40;
const MAX_KNOWN = 2000;

export const savedState = shallowRef<Record<string, boolean>>({});
/** null until the first check finished; false when the library API is not available (no hearts). */
export const libraryAvailable = ref<boolean | null>(null);

const pending = new Set<string>();
/** After a failed check (offline, rate limited, signed out) wait a little, then try again instead of giving up for good. */
const RETRY_MS = 15_000;
let retryAfter = 0;

export const isSavable = (uri: string): boolean => SAVABLE.test(uri);

function remember(updates: Record<string, boolean>): void {
  const next = { ...savedState.value, ...updates };
  const keys = Object.keys(next);
  if (keys.length > MAX_KNOWN) for (const key of keys.slice(0, keys.length - MAX_KNOWN)) delete next[key];
  savedState.value = next;
}

/** Looks up the saved state of URIs not known yet. Safe to call often. */
export async function ensureSaved(uris: readonly string[]): Promise<void> {
  if (Date.now() < retryAfter) return;
  const wanted = [...new Set(uris)].filter(uri => isSavable(uri) && !(uri in savedState.value) && !pending.has(uri));
  for (let start = 0; start < wanted.length; start += BATCH) {
    const batch = wanted.slice(start, start + BATCH);
    batch.forEach(uri => pending.add(uri));
    try {
      const answer = await window.spotlight.playback.libraryContains(batch);
      if (!answer || answer.length !== batch.length) {
        if (libraryAvailable.value === null) libraryAvailable.value = false;
        retryAfter = Date.now() + RETRY_MS;
        break;
      }
      retryAfter = 0;
      libraryAvailable.value = true;
      remember(Object.fromEntries(batch.map((uri, index) => [uri, answer[index] === true])));
    } finally {
      batch.forEach(uri => pending.delete(uri));
    }
  }
}

/** The current song's liked state comes from the player snapshot; keep the rows in step with it. */
export function noteSaved(uri: string | undefined, saved: boolean | null | undefined): void {
  if (!uri || typeof saved !== "boolean" || !isSavable(uri) || savedState.value[uri] === saved) return;
  remember({ [uri]: saved });
}

/** Saves or removes an item, showing the new state at once and undoing it when Spotify says no. */
export async function setSaved(uri: string, saved: boolean): Promise<CommandResult> {
  if (!isSavable(uri)) return { ok: false, message: "This cannot be saved." };
  const before = savedState.value[uri];
  remember({ [uri]: saved });
  const result = await window.spotlight.playback.setSaved(uri, saved);
  if (!result.ok) remember({ [uri]: before === true });
  return result;
}
