<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { RepeatMode } from "~shared/playback";
import { deviceBadge, NEXT_REPEAT_MODE, type SmallDisplayCommand, type SmallDisplayPlayer } from "~shared/small-display";
import SleepTimerChip from "./SleepTimerChip.vue";
import { formatTime, useLiveProgress } from "./player-clock";

// Desktop player bar (Connect mode main window) and, with `compact`, the always-on-top mini-player.

const props = defineProps<{ player: SmallDisplayPlayer; compact?: boolean; queueOpen?: boolean }>();
const emit = defineEmits<{
  command: [command: SmallDisplayCommand, value?: number | string];
  devices: [];
  queue: [];
  nowPlaying: [];
  expand: [];
}>();
const failedArtwork = ref("");
const seekDraft = ref<number | null>(null);
const volumeDraft = ref<number | null>(null);
const liveProgress = useLiveProgress(() => props.player);
const progress = computed(() => seekDraft.value ?? liveProgress.value);
const volume = computed(() => volumeDraft.value ?? props.player.volume);
const seekable = computed(() => props.player.ready && props.player.duration > 0);
const badge = computed(() => deviceBadge(props.player));
const repeatLabel = computed(() => ({ off: "Repeat off", context: "Repeat all", track: "Repeat one" })[props.player.repeatMode] ?? "Repeat off");
watch(
  () => props.player.title,
  () => (seekDraft.value = null)
);
function seek() {
  if (seekable.value && seekDraft.value !== null) emit("command", "seekTo", Math.min(seekDraft.value, props.player.duration));
  seekDraft.value = null;
}
function changeVolume() {
  if (volumeDraft.value !== null) emit("command", "setVolume", volumeDraft.value);
  volumeDraft.value = null;
}
function wheelVolume(event: WheelEvent) {
  const next = Math.max(0, Math.min(100, Math.round(props.player.volume - Math.sign(event.deltaY) * 5)));
  if (next !== props.player.volume) emit("command", "setVolume", next);
}
</script>

<template>
  <section class="player-bar" :class="{ compact }" aria-label="Player">
    <div class="track">
      <button class="art" :aria-label="compact ? 'Artwork' : 'Open Now Playing'" :tabindex="compact ? -1 : 0" @click="!compact && emit('nowPlaying')">
        <img
          v-if="player.artwork && failedArtwork !== player.artwork"
          :src="player.artwork"
          alt=""
          referrerpolicy="no-referrer"
          draggable="false"
          @error="failedArtwork = player.artwork"
        />
        <span v-else class="material-symbols-outlined" aria-hidden="true">music_note</span>
      </button>
      <div class="copy">
        <strong :title="player.title">{{ player.title }}</strong>
        <span :title="player.artist">{{ player.artist }}</span>
        <span v-if="compact" class="device" :title="badge.hint"
          ><span class="material-symbols-outlined" aria-hidden="true">{{ badge.icon }}</span
          >{{ badge.label }}</span
        >
      </div>
      <button
        v-if="!compact"
        class="icon like"
        aria-label="Like track"
        :aria-pressed="player.liked"
        :disabled="!player.ready"
        @click="emit('command', 'toggleLike')"
      >
        <span class="material-symbols-outlined" aria-hidden="true">favorite</span>
      </button>
    </div>

    <div class="center">
      <div class="transport">
        <button
          v-if="!compact"
          class="icon"
          aria-label="Shuffle queue"
          :aria-pressed="player.shuffle"
          :disabled="!player.ready"
          @click="emit('command', 'shuffle')"
        >
          <span class="material-symbols-outlined" aria-hidden="true">shuffle</span>
        </button>
        <button class="icon" aria-label="Previous track" :disabled="!player.ready" @click="emit('command', 'previous')">
          <span class="material-symbols-outlined filled" aria-hidden="true">skip_previous</span>
        </button>
        <button class="play" :aria-label="player.playing ? 'Pause' : 'Play'" :disabled="!player.ready" @click="emit('command', 'playPause')">
          <span class="material-symbols-outlined filled" aria-hidden="true">{{ player.playing ? "pause" : "play_arrow" }}</span>
        </button>
        <button class="icon" aria-label="Next track" :disabled="!player.ready" @click="emit('command', 'next')">
          <span class="material-symbols-outlined filled" aria-hidden="true">skip_next</span>
        </button>
        <button
          v-if="!compact"
          class="icon"
          :aria-label="repeatLabel"
          :aria-pressed="player.repeatMode !== RepeatMode.Off"
          :disabled="!player.ready"
          @click="emit('command', 'repeatMode', NEXT_REPEAT_MODE[player.repeatMode] ?? RepeatMode.Off)"
        >
          <span class="material-symbols-outlined" aria-hidden="true">{{ player.repeatMode === RepeatMode.Track ? "repeat_one" : "repeat" }}</span>
        </button>
        <template v-if="compact">
          <button class="icon" aria-label="Like track" :aria-pressed="player.liked" :disabled="!player.ready" @click="emit('command', 'toggleLike')">
            <span class="material-symbols-outlined" aria-hidden="true">favorite</span>
          </button>
          <button class="icon" aria-label="Leave mini-player" title="Leave mini-player" @click="emit('expand')">
            <span class="material-symbols-outlined" aria-hidden="true">open_in_full</span>
          </button>
          <SleepTimerChip :idle-button="false" />
        </template>
      </div>
      <div class="seek">
        <span v-if="!compact">{{ formatTime(progress) }}</span>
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
          @input="seekDraft = Number(($event.target as HTMLInputElement).value)"
          @change="seek"
          @blur="seekDraft = null"
        />
        <span v-if="!compact">{{ formatTime(player.duration) }}</span>
      </div>
    </div>

    <div v-if="!compact" class="extras">
      <button class="device-button" :title="badge.hint" :aria-label="`Playback device: ${badge.label}`" @click="emit('devices')">
        <span class="material-symbols-outlined" aria-hidden="true">{{ badge.icon }}</span>
        <span class="device-copy"
          ><span>{{ badge.label }}</span
          ><small>{{ badge.hint }}</small></span
        >
      </button>
      <SleepTimerChip />
      <button class="icon" aria-label="Up Next" :aria-pressed="queueOpen" @click="emit('queue')">
        <span class="material-symbols-outlined" aria-hidden="true">queue_music</span>
      </button>
      <div class="volume" @wheel.prevent="wheelVolume">
        <button class="icon" :aria-label="player.muted ? 'Unmute' : 'Mute'" @click="emit('command', player.muted ? 'unmute' : 'mute')">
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
          :style="{ '--fill': (player.muted ? 0 : volume) + '%' }"
          @input="volumeDraft = Number(($event.target as HTMLInputElement).value)"
          @change="changeVolume"
          @blur="volumeDraft = null"
        />
      </div>
    </div>
  </section>
</template>

<style scoped>
.player-bar {
  display: grid;
  grid-template-columns: minmax(180px, 1fr) minmax(300px, 1.4fr) minmax(180px, 1fr);
  align-items: center;
  gap: 16px;
  height: 88px;
  padding: 0 16px;
  border-top: 1px solid var(--border);
  background: color-mix(in srgb, var(--bg-elevated) 92%, var(--wash));
  color: var(--text);
  user-select: none;
}
button {
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font: inherit;
}
button:disabled {
  opacity: 0.4;
  cursor: default;
}
button:focus-visible,
input:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.icon {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  color: var(--text-muted);
}
.icon:hover:not(:disabled) {
  color: var(--text);
  background: var(--surface-hover);
}
.icon[aria-pressed="true"] {
  color: var(--accent);
}
.like[aria-pressed="true"] .material-symbols-outlined,
.icon[aria-label="Like track"][aria-pressed="true"] .material-symbols-outlined {
  font-variation-settings: "FILL" 1;
}
.track {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.art {
  width: 56px;
  height: 56px;
  flex: none;
  padding: 0;
  border-radius: 8px;
  overflow: hidden;
  background: var(--surface-strong);
  color: var(--text-faint);
}
.art img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.copy {
  display: grid;
  gap: 2px;
  min-width: 0;
}
.copy > * {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.copy strong {
  font-size: 14px;
  font-weight: 600;
}
.copy span {
  font-size: 12.5px;
  color: var(--text-muted);
}
.center {
  display: grid;
  gap: 2px;
  justify-items: center;
  min-width: 0;
}
.transport {
  display: flex;
  align-items: center;
  gap: 8px;
}
.play {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  background: var(--accent);
  color: var(--accent-ink);
  transition: transform 0.1s ease;
}
.play:hover:not(:disabled) {
  transform: scale(1.06);
}
.play .material-symbols-outlined {
  font-size: 28px;
}
.seek {
  display: grid;
  grid-template-columns: 40px minmax(0, 1fr) 40px;
  align-items: center;
  gap: 8px;
  width: 100%;
  font-size: 11px;
  color: var(--text-faint);
  font-variant-numeric: tabular-nums;
}
.seek span:first-child {
  text-align: right;
}
input[type="range"] {
  --fill: 0%;
  width: 100%;
  min-width: 0;
  height: 16px;
  margin: 0;
  appearance: none;
  background: transparent;
  cursor: pointer;
}
input[type="range"]::-webkit-slider-runnable-track {
  height: 4px;
  border-radius: 2px;
  background: linear-gradient(90deg, var(--text) var(--fill), var(--surface-strong) var(--fill));
}
input[type="range"]:hover::-webkit-slider-runnable-track {
  background: linear-gradient(90deg, var(--accent) var(--fill), var(--surface-strong) var(--fill));
}
input[type="range"]::-webkit-slider-thumb {
  appearance: none;
  width: 12px;
  height: 12px;
  margin-top: -4px;
  border-radius: 50%;
  background: var(--text);
  opacity: 0;
}
input[type="range"]:hover::-webkit-slider-thumb,
input[type="range"]:focus-visible::-webkit-slider-thumb {
  opacity: 1;
}
input[type="range"]:disabled {
  cursor: default;
}
.extras {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  min-width: 0;
}
.device-button {
  gap: 8px;
  min-width: 0;
  max-width: 200px;
  height: 40px;
  padding: 0 10px;
  border-radius: 10px;
  color: var(--accent);
}
.device-button:hover {
  background: var(--surface-hover);
}
.device-copy {
  display: grid;
  min-width: 0;
  text-align: left;
}
.device-copy > * {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.device-copy span {
  font-size: 12px;
  font-weight: 600;
  color: var(--text);
}
.device-copy small {
  font-size: 10.5px;
  color: var(--accent);
}
.volume {
  display: flex;
  align-items: center;
  gap: 4px;
  width: 140px;
  flex: none;
}

/* Compact mini-player (430 x 165 window, 36px title bar). */
.player-bar.compact {
  height: 100%;
  grid-template-columns: auto minmax(0, 1fr);
  grid-template-rows: auto auto;
  gap: 4px 12px;
  padding: 8px 12px 6px;
  border-top: 0;
  background: radial-gradient(ellipse at 0% 50%, var(--wash), transparent 70%), var(--bg);
}
.compact .track {
  display: contents;
}
.compact .art {
  grid-row: 1 / span 2;
  width: 96px;
  height: 96px;
  border-radius: 10px;
  align-self: center;
}
.compact .copy {
  align-self: end;
}
.compact .copy strong {
  font-size: 15px;
}
.compact .device {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  color: var(--accent);
}
.compact .device .material-symbols-outlined {
  font-size: 14px;
}
.compact .center {
  justify-items: stretch;
  align-self: start;
}
.compact .transport {
  gap: 4px;
}
.compact .icon {
  width: 34px;
  height: 34px;
}
.compact .play {
  width: 36px;
  height: 36px;
}
.compact .seek {
  grid-template-columns: minmax(0, 1fr);
}
@media (max-width: 900px) {
  .player-bar:not(.compact) {
    grid-template-columns: minmax(140px, 1fr) minmax(260px, 1.4fr) auto;
  }
  .device-copy {
    display: none;
  }
  .volume {
    width: 110px;
  }
}
</style>
