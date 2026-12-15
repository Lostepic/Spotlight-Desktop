import { onBeforeUnmount, ref } from "vue";

/** Arrow keys seek by this many seconds, PageUp/PageDown by the large step. */
export const SEEK_STEP = 5;
export const SEEK_PAGE_STEP = 30;
/** Keyboard seeks are sent this long after the last key press (or on key release, whichever is first). */
export const SEEK_COMMIT_DELAY = 300;

/** Seconds to move for a key on the seek slider, or null for keys the slider should handle itself. */
export function seekKeyDelta(key: string): number | "start" | "end" | null {
  switch (key) {
    case "ArrowRight":
    case "ArrowUp":
      return SEEK_STEP;
    case "ArrowLeft":
    case "ArrowDown":
      return -SEEK_STEP;
    case "PageUp":
      return SEEK_PAGE_STEP;
    case "PageDown":
      return -SEEK_PAGE_STEP;
    case "Home":
      return "start";
    case "End":
      return "end";
    default:
      return null;
  }
}

/**
 * Shared seek slider behaviour for the player bar and Now Playing. Pointer drags keep the draft until release
 * (change event). Keyboard seeks move the draft in larger steps and are committed once, 300 ms after the last
 * key press or when the key is released. While a draft exists the slider shows it instead of the live position.
 */
export function useSeek(options: { progress: () => number; duration: () => number; seekable: () => boolean; commit: (seconds: number) => void }) {
  const draft = ref<number | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;

  const clamp = (value: number) => Math.max(0, Math.min(value, options.duration() || 0));
  function clearTimer() {
    if (timer) clearTimeout(timer);
    timer = undefined;
  }
  function flush() {
    clearTimer();
    if (options.seekable() && draft.value !== null) options.commit(clamp(draft.value));
    draft.value = null;
  }
  function reset() {
    clearTimer();
    draft.value = null;
  }
  function onInput(event: Event) {
    draft.value = Number((event.target as HTMLInputElement).value);
  }
  function onKeydown(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey || !options.seekable()) return;
    const delta = seekKeyDelta(event.key);
    if (delta === null) return;
    event.preventDefault();
    const base = draft.value ?? options.progress();
    draft.value = clamp(delta === "start" ? 0 : delta === "end" ? options.duration() : base + delta);
    clearTimer();
    timer = setTimeout(flush, SEEK_COMMIT_DELAY);
  }
  function onKeyup(event: KeyboardEvent) {
    if (seekKeyDelta(event.key) !== null && timer) flush();
  }
  /** The native change event: fires on pointer release (keyboard changes are handled in onKeydown). */
  function onChange() {
    if (timer) return;
    flush();
  }
  onBeforeUnmount(clearTimer);
  return { draft, onInput, onKeydown, onKeyup, onChange, onBlur: flush, reset };
}
