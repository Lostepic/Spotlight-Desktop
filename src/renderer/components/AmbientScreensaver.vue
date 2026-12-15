<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { idleClockDue, normalizeIdleMinutes } from "~shared/palette";
import type { SmallDisplayPlayer } from "~shared/small-display";
import AmbientMode from "./AmbientMode.vue";
import { pageHidden } from "./page-visibility";

// Small Display idle clock: after `idleMinutes` (setting ambient.idleMinutes, 0 = off) without
// playback, shows the clock and the last played artwork. Any touch or key dismisses it until the
// next idle period; it also closes as soon as playback starts.

const props = withDefaults(defineProps<{ player: SmallDisplayPlayer; idleMinutes?: number; light?: boolean }>(), { idleMinutes: 10, light: false });

const showing = ref(false);
/** When playback last stopped (or the screensaver was dismissed); null while playing. */
let pausedSince: number | null = Date.now();
let timer: ReturnType<typeof setInterval> | undefined;

function check() {
  showing.value =
    showing.value || idleClockDue({ playing: props.player.playing, pausedSince, idleMinutes: normalizeIdleMinutes(props.idleMinutes), now: Date.now() });
}

watch(
  () => props.player.playing || props.player.buffering,
  playing => {
    pausedSince = playing ? null : Date.now();
    if (playing) showing.value = false;
  }
);
watch(
  () => props.idleMinutes,
  () => {
    if (normalizeIdleMinutes(props.idleMinutes) === 0) showing.value = false;
  }
);

function dismiss() {
  showing.value = false;
  if (!props.player.playing) pausedSince = Date.now();
}

// The idle check only needs to run while the window is visible.
watch(
  pageHidden,
  hidden => {
    if (hidden && timer) {
      clearInterval(timer);
      timer = undefined;
    } else if (!hidden && !timer) {
      check();
      timer = setInterval(check, 15_000);
    }
  },
  { immediate: true }
);

onMounted(() => {
  if (props.player.playing) pausedSince = null;
});
onBeforeUnmount(() => {
  if (timer) clearInterval(timer);
});
</script>

<template>
  <AmbientMode v-if="showing" variant="idle" :player="player" :light="light" @close="dismiss" />
</template>

<style scoped>
/* Small Display idle clock fitting: AmbientMode sizes the clock by height only, which overflows narrow
   and portrait panels. Here the clock also scales with the width, the content column can shrink, and
   the "last played" card stays inside the screen. The selectors include this component's root scope,
   so they win over AmbientMode's own rules without touching the desktop ambient view. */
.ambient.idle :deep(.backdrop) {
  overflow: hidden;
}
.ambient.idle :deep(.content) {
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto auto;
  align-content: center;
  gap: clamp(12px, 4cqh, 32px);
  padding: clamp(16px, 6cqh, 48px) clamp(16px, 6cqw, 64px);
}
.ambient.idle :deep(.clock) {
  max-width: 100%;
  align-self: auto;
}
.ambient.idle :deep(.time) {
  font-size: clamp(56px, min(24cqh, 30cqw), 240px);
}
.ambient.idle :deep(.track) {
  max-width: min(100%, 640px);
  gap: clamp(12px, 3cqw, 32px);
}
.ambient.idle :deep(.cover) {
  width: clamp(56px, 16cqh, 180px);
}
/* Daylight-style themes: a light veil keeps the dark clock readable. */
.ambient.idle.light :deep(.veil) {
  background: #ffffff9e;
}
.ambient.idle.light :deep(.time) {
  text-shadow: none;
}
@container (max-height: 300px) {
  .ambient.idle :deep(.cover) {
    display: none;
  }
}
</style>
