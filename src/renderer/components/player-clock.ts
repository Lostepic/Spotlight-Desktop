import { computed, onBeforeUnmount, ref, watch, type ComputedRef } from "vue";
import type { SmallDisplayPlayer } from "~shared/small-display";
import { pageHidden } from "./page-visibility";

/**
 * Advances the displayed position between snapshots while playing. Playback state is polled from the Web API,
 * so updates can be seconds apart; the next snapshot always wins. The 250 ms ticker stops while the window is hidden.
 */
export function useLiveProgress(player: () => SmallDisplayPlayer): ComputedRef<number> {
  const base = ref({ progress: 0, at: performance.now() });
  const now = ref(performance.now());
  let timer: ReturnType<typeof setInterval> | undefined;
  const stop = () => {
    if (timer) clearInterval(timer);
    timer = undefined;
  };
  watch(
    () => [player().progress, player().playing, player().title, pageHidden.value] as const,
    ([progress, playing, title, hidden], previous) => {
      // A new snapshot rebases the position; coming back from hidden only restarts the ticker (the time keeps counting).
      if (!previous || progress !== previous[0] || playing !== previous[1] || previous[2] !== title) {
        base.value = { progress, at: performance.now() };
      }
      now.value = performance.now();
      if (playing && !hidden && !timer) timer = setInterval(() => (now.value = performance.now()), 250);
      else if (!playing || hidden) stop();
    },
    { immediate: true }
  );
  onBeforeUnmount(stop);
  return computed(() => {
    const current = player();
    const elapsed = current.playing ? (now.value - base.value.at) / 1000 : 0;
    const value = base.value.progress + Math.max(0, elapsed);
    return current.duration > 0 ? Math.min(value, current.duration) : value;
  });
}

export function formatTime(value: number): string {
  const seconds = Math.max(0, Math.floor(Number.isFinite(value) ? value : 0));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = String(seconds % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}
