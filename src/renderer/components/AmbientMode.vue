<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { ambientPalette } from "~shared/palette";
import type { SmallDisplayCommand, SmallDisplayPlayer } from "~shared/small-display";
import { sampleArtwork } from "./artwork-color";
import { formatTime, useLiveProgress } from "./player-clock";
import { pageHidden } from "./page-visibility";

// Ambient mode: a full-window Now Playing with a slowly drifting, blurred gradient generated from
// the artwork's dominant colour, a large clock, the song and its progress. The "idle" variant is
// the Small Display screensaver: clock and the last artwork, dismissed by any touch or key.
// Motion stops under prefers-reduced-motion. Colours fall back to the theme variables.

const props = withDefaults(defineProps<{ player: SmallDisplayPlayer; variant?: "nowPlaying" | "idle"; light?: boolean }>(), {
  variant: "nowPlaying",
  light: false
});
const emit = defineEmits<{ close: []; command: [command: SmallDisplayCommand, value?: number | string] }>();

const root = ref<HTMLElement>(null);
const colors = ref<[string, string, string] | null>(null);
const now = ref(new Date());
const controlsVisible = ref(true);
const failedArtwork = ref("");
const progress = useLiveProgress(() => props.player);
let clockTimer: ReturnType<typeof setInterval> | undefined;
let stillTimer: ReturnType<typeof setTimeout> | undefined;
/** The idle clock stops drifting after a while: a static backdrop costs nothing on a screen that stays on all night. */
const still = ref(false);
const STILL_AFTER_MS = 20 * 60_000;
let hideTimer: ReturnType<typeof setTimeout> | undefined;
let generation = 0;

const idle = computed(() => props.variant === "idle");
const artwork = computed(() => (props.player.artwork && failedArtwork.value !== props.player.artwork ? props.player.artwork : ""));
const time = computed(() => new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(now.value));
const date = computed(() => new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" }).format(now.value));
const percent = computed(() => (props.player.duration > 0 ? Math.min(100, (progress.value / props.player.duration) * 100) : 0));
const style = computed(() =>
  colors.value
    ? { "--ambient-1": colors.value[0], "--ambient-2": colors.value[1], "--ambient-3": colors.value[2] }
    : { "--ambient-1": "var(--wash)", "--ambient-2": "var(--glow)", "--ambient-3": "var(--bg-elevated)" }
);

watch(
  () => [props.player.artwork, props.light] as const,
  async ([url, light]) => {
    const current = ++generation;
    if (!url) return (colors.value = null);
    const color = await sampleArtwork(url);
    if (current === generation) colors.value = ambientPalette(color, light);
  },
  { immediate: true }
);

function wake() {
  controlsVisible.value = true;
  if (hideTimer) clearTimeout(hideTimer);
  hideTimer = setTimeout(() => (controlsVisible.value = false), 3500);
}
function pointer() {
  if (idle.value) emit("close");
  else wake();
}
function keydown(event: KeyboardEvent) {
  if (idle.value || event.key === "Escape") {
    event.preventDefault();
    return emit("close");
  }
  if (event.key === " " && (event.target as HTMLElement)?.tagName !== "BUTTON") {
    event.preventDefault();
    emit("command", "playPause");
  }
  wake();
}

// The clock shows minutes only: tick every few seconds, and not at all while the window is hidden.
watch(
  pageHidden,
  hidden => {
    if (clockTimer) clearInterval(clockTimer);
    clockTimer = undefined;
    if (hidden) return;
    now.value = new Date();
    clockTimer = setInterval(() => (now.value = new Date()), 5000);
  },
  { immediate: true }
);

onMounted(() => {
  if (idle.value) stillTimer = setTimeout(() => (still.value = true), STILL_AFTER_MS);
  window.addEventListener("keydown", keydown);
  wake();
  void nextTick(() => root.value?.focus());
});
onBeforeUnmount(() => {
  if (clockTimer) clearInterval(clockTimer);
  if (stillTimer) clearTimeout(stillTimer);
  if (hideTimer) clearTimeout(hideTimer);
  window.removeEventListener("keydown", keydown);
});
</script>

<template>
  <section
    ref="root"
    class="ambient"
    :class="{ idle, 'hide-cursor': !controlsVisible && !idle, light, still }"
    :style="style"
    role="dialog"
    aria-modal="true"
    :aria-label="idle ? 'Clock' : 'Ambient Now Playing'"
    tabindex="-1"
    @pointermove="!idle && wake()"
    @pointerdown="pointer"
  >
    <div class="backdrop" aria-hidden="true">
      <img v-if="artwork" class="art-wash" :src="artwork" alt="" referrerpolicy="no-referrer" draggable="false" @error="failedArtwork = player.artwork" />
      <span class="blob one"></span>
      <span class="blob two"></span>
      <span class="blob three"></span>
      <span class="veil"></span>
    </div>

    <div class="content">
      <div class="clock">
        <time class="time" :datetime="now.toISOString()">{{ time }}</time>
        <span class="date">{{ date }}</span>
      </div>

      <div class="track" :class="{ dim: idle }">
        <img v-if="artwork" class="cover" :src="artwork" alt="" referrerpolicy="no-referrer" draggable="false" />
        <div class="copy">
          <span v-if="idle" class="eyebrow">{{ player.ready ? "Last played" : "Nothing playing" }}</span>
          <strong class="title" :title="player.title">{{ player.title }}</strong>
          <span class="artist" :title="player.artist">{{ player.artist }}</span>
          <div v-if="!idle && player.duration > 0" class="progress">
            <div
              class="bar"
              role="progressbar"
              aria-label="Song progress"
              :aria-valuemin="0"
              :aria-valuemax="Math.round(player.duration)"
              :aria-valuenow="Math.round(progress)"
              :aria-valuetext="`${formatTime(progress)} of ${formatTime(player.duration)}`"
            >
              <span :style="{ width: `${percent}%` }"></span>
            </div>
            <span class="times"
              ><span>{{ formatTime(progress) }}</span
              ><span>{{ formatTime(player.duration) }}</span></span
            >
          </div>
        </div>
      </div>
    </div>

    <div v-if="!idle" class="controls" :class="{ visible: controlsVisible }">
      <button aria-label="Previous" :disabled="!player.ready" @click="emit('command', 'previous')">
        <span class="material-symbols-outlined" aria-hidden="true">skip_previous</span>
      </button>
      <button class="primary" :aria-label="player.playing ? 'Pause' : 'Play'" :disabled="!player.ready" @click="emit('command', 'playPause')">
        <span class="material-symbols-outlined" aria-hidden="true">{{ player.playing ? "pause" : "play_arrow" }}</span>
      </button>
      <button aria-label="Next" :disabled="!player.ready" @click="emit('command', 'next')">
        <span class="material-symbols-outlined" aria-hidden="true">skip_next</span>
      </button>
      <button class="close" aria-label="Leave ambient mode" @click="emit('close')">
        <span class="material-symbols-outlined" aria-hidden="true">close_fullscreen</span>
      </button>
    </div>
  </section>
</template>

<style scoped>
.ambient {
  position: fixed;
  inset: 0;
  z-index: var(--z-overlay);
  overflow: hidden;
  color: #fff;
  background: var(--bg);
  outline: none;
  user-select: none;
  container-type: size;
}
.ambient.light {
  color: #111;
}
.hide-cursor {
  cursor: none;
}
.backdrop {
  position: absolute;
  inset: 0;
  /* The blurred artwork and blobs are larger than the window on purpose: clip them here. */
  overflow: hidden;
  contain: paint;
  background: radial-gradient(circle at 30% 30%, var(--ambient-1), transparent 70%), var(--ambient-3);
  transition: background 1.2s ease;
}
.art-wash {
  position: absolute;
  inset: -20%;
  width: 140%;
  height: 140%;
  object-fit: cover;
  filter: blur(80px) saturate(1.4);
  opacity: 0.55;
  transform: scale(1.1);
}
.blob {
  position: absolute;
  width: 70vmax;
  height: 70vmax;
  border-radius: 50%;
  filter: blur(90px);
  opacity: 0.75;
  mix-blend-mode: screen;
  will-change: transform;
  transition: background 1.5s ease;
}
.light .blob {
  mix-blend-mode: multiply;
  opacity: 0.5;
}
.blob.one {
  background: var(--ambient-1);
  top: -25vmax;
  left: -20vmax;
  animation: drift-one 38s ease-in-out infinite alternate;
}
.blob.two {
  background: var(--ambient-2);
  bottom: -30vmax;
  right: -20vmax;
  animation: drift-two 46s ease-in-out infinite alternate;
}
.blob.three {
  background: var(--ambient-3);
  top: 20vmax;
  left: 30vmax;
  width: 50vmax;
  height: 50vmax;
  animation: drift-three 54s ease-in-out infinite alternate;
}
@keyframes drift-one {
  to {
    transform: translate(18vmax, 12vmax) scale(1.15);
  }
}
@keyframes drift-two {
  to {
    transform: translate(-16vmax, -10vmax) scale(0.9);
  }
}
@keyframes drift-three {
  to {
    transform: translate(-20vmax, 8vmax) scale(1.2);
  }
}
.veil {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, #0000002e 0%, #00000059 100%);
}
.light .veil {
  background: linear-gradient(180deg, #ffffff1f 0%, #ffffff47 100%);
}
.idle .veil {
  background: #0000008c;
}
.content {
  position: relative;
  height: 100%;
  display: grid;
  grid-template-rows: auto 1fr;
  gap: 4vh;
  padding: max(24px, 6cqh) max(20px, 6cqw);
  box-sizing: border-box;
  min-width: 0;
}
.clock {
  display: grid;
  gap: 4px;
  min-width: 0;
  max-width: 100%;
}
.time {
  font-size: clamp(40px, min(16cqh, 22cqw), 168px);
  white-space: nowrap;
  font-weight: 300;
  line-height: 1;
  letter-spacing: -0.02em;
  font-variant-numeric: tabular-nums;
  text-shadow: 0 4px 30px #0000004d;
}
.date {
  font-size: clamp(14px, min(3.2cqh, 4.4cqw), 28px);
  opacity: 0.8;
}
.idle .content {
  place-items: center;
  text-align: center;
  grid-template-rows: 1fr auto;
}
.idle .clock {
  align-self: end;
}
.idle .time {
  /* Width-limited too, so a portrait screen never cuts the clock. */
  font-size: clamp(44px, min(24cqh, 26cqw), 240px);
}
.track {
  align-self: end;
  display: flex;
  align-items: flex-end;
  gap: clamp(16px, 3cqw, 40px);
  min-width: 0;
  max-width: min(100%, 1280px);
}
.track.dim {
  opacity: 0.7;
  align-self: start;
  align-items: center;
  justify-self: center;
  max-width: min(100%, 560px);
}
.cover {
  width: clamp(72px, min(32cqh, 28cqw), 360px);
  aspect-ratio: 1;
  border-radius: 14px;
  object-fit: cover;
  box-shadow: 0 24px 60px #00000066;
  flex: none;
}
.idle .cover {
  width: clamp(56px, min(16cqh, 20cqw), 180px);
  border-radius: 10px;
}
.copy {
  min-width: 0;
  flex: 1;
  display: grid;
  gap: 6px;
  text-align: left;
}
.eyebrow {
  font-size: 12px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  opacity: 0.7;
}
.title {
  font-size: clamp(20px, min(6cqh, 5.5cqw), 56px);
  font-weight: 700;
  line-height: 1.1;
  overflow-wrap: anywhere;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.artist {
  font-size: clamp(14px, min(3.4cqh, 3.6cqw), 30px);
  opacity: 0.85;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.idle .title {
  font-size: clamp(16px, 3.6cqh, 28px);
}
.idle .artist {
  font-size: clamp(13px, 2.6cqh, 20px);
}
.progress {
  margin-top: 10px;
  max-width: 720px;
}
.bar {
  height: 5px;
  border-radius: 3px;
  background: #ffffff38;
  overflow: hidden;
}
.light .bar {
  background: #0000002b;
}
.bar span {
  display: block;
  height: 100%;
  background: currentColor;
  border-radius: inherit;
  transition: width 0.25s linear;
}
.times {
  display: flex;
  justify-content: space-between;
  margin-top: 6px;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  opacity: 0.75;
}
.controls {
  position: absolute;
  top: max(12px, 2cqh);
  right: max(12px, 2cqw);
  display: flex;
  gap: 6px;
  opacity: 0;
  transition: opacity var(--duration-slow) var(--ease-standard);
}
.controls.visible,
.controls:focus-within {
  opacity: 1;
}
.controls button {
  width: 48px;
  height: 48px;
  border: 0;
  border-radius: 50%;
  background: #00000040;
  color: inherit;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  backdrop-filter: blur(10px);
  transition: background var(--duration-fast) var(--ease-standard);
}
.controls button:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: 2px;
}
.light .controls button {
  background: #ffffff66;
}
.controls button:hover:not(:disabled) {
  background: #ffffff2e;
}
.controls button:disabled {
  opacity: 0.4;
  cursor: default;
}
.controls .primary {
  background: var(--accent);
  color: var(--accent-ink);
}
.controls .close {
  margin-left: 10px;
}
@media (prefers-reduced-motion: reduce) {
  .blob {
    animation: none !important;
  }
  .backdrop,
  .blob,
  .controls,
  .bar span {
    transition: none;
  }
}
/* After a long idle period (and whenever the window is hidden, see app.css) the backdrop stops drifting. */
.ambient.still .blob {
  animation-play-state: paused;
}
</style>
