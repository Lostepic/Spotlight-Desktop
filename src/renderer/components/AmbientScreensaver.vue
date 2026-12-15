<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { idleClockDue, normalizeIdleMinutes } from "~shared/palette";
import type { SmallDisplayPlayer } from "~shared/small-display";
import AmbientMode from "./AmbientMode.vue";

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

onMounted(() => {
  if (props.player.playing) pausedSince = null;
  timer = setInterval(check, 15_000);
});
onBeforeUnmount(() => {
  if (timer) clearInterval(timer);
});
</script>

<template>
  <AmbientMode v-if="showing" variant="idle" :player="player" :light="light" @close="dismiss" />
</template>
