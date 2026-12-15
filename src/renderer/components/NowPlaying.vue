<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { deviceBadge, NEXT_REPEAT_MODE, type SmallDisplayCommand, type SmallDisplayPlayer } from "~shared/small-display";
import { RepeatMode } from "~shared/playback";
import { formatTime, useLiveProgress } from "./player-clock";
import { useSeek } from "./seek-input";
import SleepTimerChip from "./SleepTimerChip.vue";
import DevicePicker from "./DevicePicker.vue";
import { UiTruncate } from "./ui";

// Main window Now Playing. Artwork and text scale with the view (container query units), and every control sits
// with the track info so nothing is pushed off-screen: the stage is always exactly the view's size and never
// scrolls. Below ~640 px of width the artwork moves above the info. Nothing playing shows a call to action
// instead of disabled controls. (The Small Display keeps its own touch player, SmallDisplayPlayer.vue.)

const props = defineProps<{ player: SmallDisplayPlayer }>();
const emit = defineEmits<{ command: [command: SmallDisplayCommand, value?: number | string]; browse: [] }>();

const failedArtwork = ref("");
const volumeDraft = ref<number | null>(null);
const devicesOpen = ref(false);
const deviceButton = ref<HTMLButtonElement | null>(null);
const liveProgress = useLiveProgress(() => props.player);
const seekable = computed(() => props.player.ready && props.player.duration > 0);
const seeking = useSeek({
  progress: () => liveProgress.value,
  duration: () => props.player.duration,
  seekable: () => seekable.value,
  commit: seconds => emit("command", "seekTo", seconds)
});
const progress = computed(() => seeking.draft.value ?? liveProgress.value);
const volume = computed(() => volumeDraft.value ?? props.player.volume);
const badge = computed(() => deviceBadge(props.player));
const artwork = computed(() => (props.player.artwork && failedArtwork.value !== props.player.artwork ? props.player.artwork : ""));
const repeatLabels: Record<RepeatMode, string> = { [RepeatMode.Off]: "Repeat off", [RepeatMode.Context]: "Repeat all", [RepeatMode.Track]: "Repeat one" };
const repeatLabel = computed(() => repeatLabels[props.player.repeatMode] ?? "Repeat off");
const status = computed(() => {
  if (!props.player.ready) return "Nothing playing";
  if (props.player.buffering) return "Buffering";
  return props.player.playing ? "Now playing" : "Paused";
});

watch(
  () => props.player.title,
  () => seeking.reset()
);
function changeVolume() {
  if (volumeDraft.value !== null) emit("command", "setVolume", volumeDraft.value);
  volumeDraft.value = null;
}
</script>

<template>
  <section class="now-view" :class="{ idle: !player.ready }" aria-label="Now playing">
    <div class="wash" aria-hidden="true">
      <img v-if="artwork" :src="artwork" alt="" referrerpolicy="no-referrer" draggable="false" />
    </div>

    <div class="stage">
      <div class="art">
        <img v-if="artwork" :src="artwork" alt="" referrerpolicy="no-referrer" draggable="false" @error="failedArtwork = player.artwork" />
        <span v-else class="material-symbols-outlined" aria-hidden="true">{{ player.ready ? "music_note" : "album" }}</span>
      </div>

      <div class="info">
        <p class="status" :class="{ live: player.playing }">
          <span v-if="player.playing" class="eq" aria-hidden="true"><i></i><i></i><i></i></span>{{ status }}
        </p>

        <template v-if="player.ready">
          <UiTruncate as="h1" class="title" :text="player.title" :lines="2" />
          <UiTruncate as="p" class="artist" :text="player.artist" marquee />
          <UiTruncate v-if="player.album" as="p" class="album" :text="player.album" />
        </template>
        <template v-else>
          <h1 class="title">Ready when you are</h1>
          <p class="hint">Start something from Home, Search or Your Library, or pick a device that is already playing.</p>
        </template>

        <button ref="deviceButton" class="device" :aria-label="`Playing on ${badge.label}. Choose where to play`" @click="devicesOpen = !devicesOpen">
          <span class="material-symbols-outlined" aria-hidden="true">{{ badge.icon }}</span>
          <span class="device-name">{{ badge.label }}</span>
          <span class="device-hint">{{ badge.hint }}</span>
          <span class="material-symbols-outlined chevron" aria-hidden="true">expand_more</span>
        </button>

        <template v-if="player.ready">
          <div class="seek">
            <input
              :value="progress"
              type="range"
              min="0"
              :max="player.duration || 1"
              step="1"
              aria-label="Playback position"
              :aria-valuetext="`${formatTime(progress)} of ${formatTime(player.duration)}`"
              :disabled="!seekable"
              :style="{ '--fill': (seekable ? (progress / player.duration) * 100 : 0) + '%' }"
              @input="seeking.onInput"
              @keydown="seeking.onKeydown"
              @keyup="seeking.onKeyup"
              @change="seeking.onChange"
              @pointercancel="seeking.reset"
              @blur="seeking.onBlur"
            />
            <span class="time">{{ formatTime(progress) }}</span>
            <span class="time end">{{ formatTime(player.duration) }}</span>
          </div>

          <div class="transport" aria-label="Playback controls">
            <button class="icon" aria-label="Shuffle" title="Shuffle" :aria-pressed="player.shuffle" @click="emit('command', 'shuffle')">
              <span class="material-symbols-outlined" aria-hidden="true">shuffle</span>
            </button>
            <button class="icon big" aria-label="Previous track" title="Previous" @click="emit('command', 'previous')">
              <span class="material-symbols-outlined filled" aria-hidden="true">skip_previous</span>
            </button>
            <button class="play" :aria-label="player.playing ? 'Pause' : 'Play'" @click="emit('command', 'playPause')">
              <span class="material-symbols-outlined filled" aria-hidden="true">{{ player.playing ? "pause" : "play_arrow" }}</span>
            </button>
            <button class="icon big" aria-label="Next track" title="Next" @click="emit('command', 'next')">
              <span class="material-symbols-outlined filled" aria-hidden="true">skip_next</span>
            </button>
            <button
              class="icon"
              :aria-label="repeatLabel"
              :title="repeatLabel"
              :aria-pressed="player.repeatMode !== RepeatMode.Off"
              @click="emit('command', 'repeatMode', NEXT_REPEAT_MODE[player.repeatMode] ?? RepeatMode.Off)"
            >
              <span class="material-symbols-outlined" aria-hidden="true">{{ player.repeatMode === RepeatMode.Track ? "repeat_one" : "repeat" }}</span>
            </button>
          </div>

          <div class="extras">
            <button
              class="icon like"
              aria-label="Liked Songs"
              :title="player.liked ? 'Remove from Liked Songs' : 'Save to Liked Songs'"
              :aria-pressed="player.liked"
              @click="emit('command', 'toggleLike')"
            >
              <span class="material-symbols-outlined" :class="{ filled: player.liked }" aria-hidden="true">favorite</span>
            </button>
            <SleepTimerChip class="sleep" />
            <div class="volume">
              <button
                class="icon"
                :aria-label="player.muted ? 'Unmute' : 'Mute'"
                :title="player.muted ? 'Unmute' : 'Mute'"
                @click="emit('command', player.muted ? 'unmute' : 'mute')"
              >
                <span class="material-symbols-outlined" aria-hidden="true">{{
                  player.muted || volume === 0 ? "volume_off" : volume < 50 ? "volume_down" : "volume_up"
                }}</span>
              </button>
              <input
                :value="volume"
                type="range"
                min="0"
                max="100"
                step="1"
                aria-label="Volume"
                :aria-valuetext="player.muted ? 'Muted' : `${Math.round(volume)}%`"
                :style="{ '--fill': (player.muted ? 0 : volume) + '%' }"
                @input="volumeDraft = Number(($event.target as HTMLInputElement).value)"
                @change="changeVolume"
                @pointercancel="volumeDraft = null"
                @blur="volumeDraft = null"
              />
            </div>
          </div>
        </template>
        <div v-else class="cta">
          <button class="btn primary" @click="emit('browse')"><span class="material-symbols-outlined" aria-hidden="true">home</span>Browse music</button>
          <button class="btn" @click="devicesOpen = true"><span class="material-symbols-outlined" aria-hidden="true">devices</span>Play on…</button>
        </div>
      </div>
    </div>
    <DevicePicker v-if="devicesOpen" :anchor="deviceButton" placement="bottom-start" @close="devicesOpen = false" />
  </section>
</template>

<style scoped>
.now-view {
  position: relative;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  container-type: size;
  color: var(--text);
  background: radial-gradient(ellipse at 15% 55%, var(--wash), transparent 65%), radial-gradient(ellipse at 95% 0%, var(--glow), transparent 50%), var(--bg);
  user-select: none;
}
.wash {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
}
.wash img {
  position: absolute;
  inset: -15%;
  width: 130%;
  height: 130%;
  object-fit: cover;
  filter: blur(90px) saturate(1.3);
  opacity: 0.22;
}
.stage {
  --art: min(62cqh, 42cqw, 640px);
  position: relative;
  height: 100%;
  max-width: 1440px;
  margin-inline: auto;
  display: grid;
  grid-template-columns: var(--art) minmax(0, 1fr);
  align-items: center;
  align-content: center;
  gap: clamp(24px, 4cqw, 72px);
  padding: clamp(16px, 5cqh, 56px) clamp(20px, 5cqw, 72px);
}
.art {
  width: var(--art);
  aspect-ratio: 1;
  display: grid;
  place-items: center;
  overflow: hidden;
  border-radius: clamp(12px, 2cqh, 24px);
  background: var(--surface-strong);
  color: var(--text-faint);
  box-shadow: var(--shadow-lg);
}
.art img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.art .material-symbols-outlined {
  font-size: calc(var(--art) * 0.32);
}
.info {
  min-width: 0;
  max-width: 720px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: clamp(6px, 1.4cqh, 14px);
}
.status {
  display: inline-flex;
  align-items: center;
  gap: var(--space-3);
  margin: 0;
  color: var(--text-muted);
  font-size: var(--text-xs);
  font-weight: var(--weight-bold, 700);
  letter-spacing: 0.14em;
  text-transform: uppercase;
}
.status.live {
  color: var(--accent);
}
.eq {
  display: inline-flex;
  align-items: flex-end;
  gap: 2px;
  height: 12px;
}
.eq i {
  width: 3px;
  height: 100%;
  border-radius: 1px;
  background: currentColor;
  transform-origin: bottom;
  animation: eq 1s ease-in-out infinite alternate;
}
.eq i:nth-child(2) {
  animation-delay: -0.4s;
}
.eq i:nth-child(3) {
  animation-delay: -0.7s;
}
@keyframes eq {
  from {
    transform: scaleY(0.3);
  }
  to {
    transform: scaleY(1);
  }
}
.title {
  width: 100%;
  margin: 0;
  font-size: clamp(26px, min(7cqh, 4.6cqw), 64px);
  font-weight: 800;
  line-height: 1.08;
  letter-spacing: -0.025em;
}
.artist {
  width: 100%;
  margin: 0;
  color: var(--text);
  opacity: 0.86;
  font-size: clamp(15px, min(3cqh, 2cqw), 24px);
  font-weight: 600;
}
.album {
  width: 100%;
  margin: -2px 0 0;
  color: var(--text-muted);
  font-size: clamp(13px, min(2.2cqh, 1.5cqw), 17px);
}
.hint {
  max-width: 46ch;
  margin: 0;
  color: var(--text-muted);
  font-size: var(--text-md);
  line-height: 1.5;
}
.device {
  display: inline-flex;
  align-items: center;
  gap: var(--space-3);
  max-width: 100%;
  min-height: 32px;
  margin-top: var(--space-1);
  padding: 0 var(--space-3) 0 var(--space-4);
  border: 1px solid var(--accent-line);
  border-radius: var(--radius-pill);
  background: var(--accent-soft);
  color: var(--accent);
  font-size: var(--text-sm);
  cursor: pointer;
  transition: background var(--duration-fast) var(--ease-standard);
}
.device:hover {
  background: color-mix(in srgb, var(--accent) 22%, transparent);
}
.device .material-symbols-outlined {
  font-size: 18px;
}
.device-name {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  color: var(--text);
  font-weight: 650;
}
.device-hint {
  flex: none;
  color: var(--accent);
  font-size: var(--text-xs);
  white-space: nowrap;
}
.chevron {
  color: var(--text-muted);
}
.seek {
  width: 100%;
  display: grid;
  grid-template-columns: auto 1fr auto;
  grid-template-areas: "bar bar bar" "now . end";
  row-gap: 2px;
  margin-top: clamp(4px, 1.6cqh, 16px);
}
.seek input {
  grid-area: bar;
}
.time {
  grid-area: now;
  color: var(--text-muted);
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
}
.time.end {
  grid-area: end;
}
input[type="range"] {
  --fill: 0%;
  width: 100%;
  min-width: 0;
  height: 20px;
  margin: 0;
  background: transparent;
  appearance: none;
  cursor: pointer;
}
input[type="range"]::-webkit-slider-runnable-track {
  height: 5px;
  border-radius: 3px;
  background: linear-gradient(90deg, var(--accent) var(--fill), var(--surface-strong) var(--fill));
}
input[type="range"]::-webkit-slider-thumb {
  appearance: none;
  width: 14px;
  height: 14px;
  margin-top: -4.5px;
  border-radius: 50%;
  background: var(--text);
  box-shadow: 0 1px 6px #0006;
  opacity: 0;
  transition: opacity var(--duration-fast) var(--ease-standard);
}
input[type="range"]:hover::-webkit-slider-thumb,
input[type="range"]:focus-visible::-webkit-slider-thumb {
  opacity: 1;
}
input[type="range"]:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 4px;
  border-radius: 4px;
}
input[type="range"]:disabled {
  opacity: 0.45;
  cursor: default;
}
button {
  font: inherit;
}
button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.transport {
  display: flex;
  align-items: center;
  gap: clamp(6px, 1.4cqw, 16px);
}
.icon {
  width: 40px;
  height: 40px;
  display: inline-grid;
  place-items: center;
  flex: none;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}
.icon:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.icon .material-symbols-outlined {
  font-size: 24px;
}
.icon.big {
  width: 48px;
  height: 48px;
  color: var(--text);
}
.icon.big .material-symbols-outlined {
  font-size: 34px;
}
.icon[aria-pressed="true"] {
  position: relative;
  color: var(--accent);
}
.icon[aria-pressed="true"]::after {
  content: "";
  position: absolute;
  bottom: 3px;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: currentColor;
}
.like[aria-pressed="true"]::after {
  display: none;
}
.play {
  width: clamp(56px, 9cqh, 72px);
  height: clamp(56px, 9cqh, 72px);
  display: inline-grid;
  place-items: center;
  flex: none;
  border: 0;
  border-radius: 50%;
  background: var(--accent);
  color: var(--accent-ink);
  box-shadow: 0 10px 30px color-mix(in srgb, var(--accent) 35%, transparent);
  cursor: pointer;
  transition: transform var(--duration-fast) var(--ease-standard);
}
.play:hover {
  transform: scale(1.04);
}
.play:active {
  transform: scale(0.97);
}
.play .material-symbols-outlined {
  font-size: clamp(32px, 5cqh, 42px);
}
.extras {
  width: 100%;
  display: flex;
  align-items: center;
  gap: var(--space-3);
}
.sleep :deep(.chip) {
  height: 40px;
  min-width: 40px;
}
.volume {
  flex: 0 1 220px;
  min-width: 120px;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin-left: auto;
}
.cta {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  margin-top: var(--space-3);
}
.cta .btn {
  min-height: 40px;
}
.cta .material-symbols-outlined {
  font-size: 20px;
}
.idle .art {
  box-shadow: none;
  border: 1px dashed var(--border-strong);
  background: var(--surface);
}

/* Narrow or short views: artwork above the info, both centred. */
@container (max-width: 640px) {
  .stage {
    --art: min(34cqh, 60cqw, 320px);
    grid-template-columns: minmax(0, 1fr);
    justify-items: center;
    gap: var(--space-5);
  }
  .info {
    align-items: center;
    text-align: center;
    width: 100%;
  }
  .extras {
    justify-content: center;
  }
  .volume {
    margin-left: 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .eq i {
    animation: none;
    transform: scaleY(0.7);
  }
}

/* Forced colors (high contrast). */
@media (forced-colors: active) {
  .play,
  .art,
  .device {
    border: 1px solid ButtonText;
    forced-color-adjust: none;
    background: ButtonFace;
    color: ButtonText;
  }
  .wash {
    display: none;
  }
  .eq i {
    background: CanvasText;
  }
  .status.live {
    color: Highlight;
  }
}
</style>
