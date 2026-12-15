import { ref } from "vue";

// Messages for the main window: short toasts for what just happened (added to queue, a command that failed) and one
// polite live region that screen readers hear. Toasts are not interactive; the live region carries the same text.

export type Toast = { id: number; text: string; tone: "info" | "error" };

export const toasts = ref<Toast[]>([]);
/** The text of the live region (see NoticeHost.vue). */
export const liveMessage = ref("");

const MAX_TOASTS = 3;
const ANNOUNCE_DELAY = 350;
let sequence = 0;
let announceTimer: ReturnType<typeof setTimeout> | undefined;

/** Speaks a message through the live region. Rapid calls are debounced so only the latest is read. */
export function announce(text: string): void {
  if (announceTimer) clearTimeout(announceTimer);
  announceTimer = setTimeout(() => {
    // Clearing first makes a repeated message (the same song title twice) be read again.
    liveMessage.value = "";
    queueMicrotask(() => (liveMessage.value = text.slice(0, 240)));
  }, ANNOUNCE_DELAY);
}

/** Shows a toast and announces it. Errors stay a little longer. */
export function notify(text: string, tone: Toast["tone"] = "info"): void {
  const message = text.trim().slice(0, 200);
  if (!message) return;
  const existing = toasts.value.find(toast => toast.text === message);
  if (existing) return;
  const id = ++sequence;
  toasts.value = [...toasts.value, { id, text: message, tone }].slice(-MAX_TOASTS);
  announce(message);
  setTimeout(() => dismiss(id), tone === "error" ? 6500 : 3500);
}

export function dismiss(id: number): void {
  toasts.value = toasts.value.filter(toast => toast.id !== id);
}
