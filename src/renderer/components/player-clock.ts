import { computed, onBeforeUnmount, ref, watch, type ComputedRef } from "vue";
import type { SmallDisplayPlayer } from "~shared/small-display";

/**
 * Advances the displayed position between snapshots while playing. Playback state is polled from the Web API,
 * so updates can be seconds apart; the next snapshot always wins.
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
    () => [player().progress, player().playing, player().title] as const,
    ([progress, playing]) => {
      base.value = { progress, at: performance.now() };
      now.value = base.value.at;
      if (playing && !timer) timer = setInterval(() => (now.value = performance.now()), 250);
      else if (!playing) stop();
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
