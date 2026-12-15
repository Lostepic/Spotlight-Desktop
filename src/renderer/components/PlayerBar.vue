<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { RepeatMode } from "~shared/playback";
import { deviceBadge, NEXT_REPEAT_MODE, type SmallDisplayCommand, type SmallDisplayPlayer } from "~shared/small-display";
import SleepTimerChip from "./SleepTimerChip.vue";
import DevicePicker from "./DevicePicker.vue";
import UiTruncate from "./ui/UiTruncate.vue";
import { formatTime, useLiveProgress } from "./player-clock";
import { useSeek } from "./seek-input";

// Desktop player bar (main window) and, with `compact`, the always-on-top mini-player.
// Desktop: three columns (track | transport + seek | extras). The side columns share the leftover width equally so
// the transport stays centred; the extras collapse with container queries (device label, then the volume slider)
// instead of wrapping or truncating to one letter. "Play on" opens its picker as a popover above the button.

const props = defineProps<{ player: SmallDisplayPlayer; compact?: boolean; queueOpen?: boolean; lyricsOpen?: boolean }>();
const emit = defineEmits<{
  command: [command: SmallDisplayCommand, value?: number | string];
  devices: [];
  queue: [];
  lyrics: [];
  nowPlaying: [];
  expand: [];
}>();
const devicesOpen = ref(false);
const deviceButton = ref<HTMLButtonElement | null>(null);
const title = computed(() => (props.player.ready ? props.player.title : "Nothing playing"));
const artist = computed(() => (props.player.ready ? props.player.artist : props.compact ? "Start something in Spotlight" : "Pick something to play"));
const failedArtwork = ref("");
const volumeDraft = ref<number | null>(null);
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
const repeatLabel = computed(() => ({ off: "Repeat off", context: "Repeat all", track: "Repeat one" })[props.player.repeatMode] ?? "Repeat off");
watch(
  () => props.player.title,
  () => seeking.reset()
);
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
  <section class="player-bar" :class="{ compact, idle: !player.ready }" aria-label="Player">
    <div class="track">
      <button
        class="art"
        :aria-label="compact ? 'Artwork' : 'Open Now Playing'"
        :title="compact ? undefined : 'Open Now Playing'"
        :tabindex="compact ? -1 : 0"
        @click="!compact && emit('nowPlaying')"
      >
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
        <UiTruncate class="title" :text="title" marquee="hover" />
        <UiTruncate class="artist" :text="artist" />
        <span v-if="compact && player.ready" class="device" :title="badge.hint"
          ><span class="material-symbols-outlined" aria-hidden="true">{{ badge.icon }}</span
          ><span class="device-name">{{ badge.label }}</span></span
        >
      </div>
      <button
        v-if="!compact"
        class="icon like fill-pressed"
        aria-label="Liked Songs"
        :title="player.liked ? 'Remove from Liked Songs' : 'Save to Liked Songs'"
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
          title="Shuffle"
          :aria-pressed="player.shuffle"
          :disabled="!player.ready"
          @click="emit('command', 'shuffle')"
        >
          <span class="material-symbols-outlined" aria-hidden="true">shuffle</span>
        </button>
        <button class="icon" aria-label="Previous track" title="Previous" :disabled="!player.ready" @click="emit('command', 'previous')">
          <span class="material-symbols-outlined filled" aria-hidden="true">skip_previous</span>
        </button>
        <button
          class="play"
          :aria-label="player.playing ? 'Pause' : 'Play'"
          :title="player.playing ? 'Pause' : 'Play'"
          :disabled="!player.ready"
          @click="emit('command', 'playPause')"
        >
          <span class="material-symbols-outlined filled" aria-hidden="true">{{ player.playing ? "pause" : "play_arrow" }}</span>
        </button>
        <button class="icon" aria-label="Next track" title="Next" :disabled="!player.ready" @click="emit('command', 'next')">
          <span class="material-symbols-outlined filled" aria-hidden="true">skip_next</span>
        </button>
        <button
          v-if="!compact"
          class="icon"
          :aria-label="repeatLabel"
          :title="repeatLabel"
          :aria-pressed="player.repeatMode !== RepeatMode.Off"
          :disabled="!player.ready"
          @click="emit('command', 'repeatMode', NEXT_REPEAT_MODE[player.repeatMode] ?? RepeatMode.Off)"
        >
          <span class="material-symbols-outlined" aria-hidden="true">{{ player.repeatMode === RepeatMode.Track ? "repeat_one" : "repeat" }}</span>
        </button>
        <template v-if="compact">
          <span class="spacer" aria-hidden="true"></span>
          <button
            class="icon fill-pressed"
            aria-label="Liked Songs"
            :title="player.liked ? 'Remove from Liked Songs' : 'Save to Liked Songs'"
            :aria-pressed="player.liked"
            :disabled="!player.ready"
            @click="emit('command', 'toggleLike')"
          >
            <span class="material-symbols-outlined" aria-hidden="true">favorite</span>
          </button>
          <SleepTimerChip :idle-button="false" />
          <button class="icon" aria-label="Leave mini-player" title="Leave mini-player" @click="emit('expand')">
            <span class="material-symbols-outlined" aria-hidden="true">open_in_full</span>
          </button>
        </template>
      </div>
      <div class="seek">
        <span v-if="!compact" class="time">{{ formatTime(progress) }}</span>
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
          @blur="seeking.onBlur"
        />
        <span v-if="!compact" class="time">{{ formatTime(player.duration) }}</span>
      </div>
    </div>

    <div v-if="!compact" class="extras">
      <button class="icon lyrics-button" aria-label="Lyrics" title="Lyrics" :aria-pressed="!!lyricsOpen" @click="emit('lyrics')">
        <span class="material-symbols-outlined" aria-hidden="true">lyrics</span>
      </button>
      <button class="icon" aria-label="Up Next" title="Up Next" :aria-pressed="!!queueOpen" @click="emit('queue')">
        <span class="material-symbols-outlined" aria-hidden="true">queue_music</span>
      </button>
      <button
        ref="deviceButton"
        class="device-button"
        :class="{ remote: player.device && !player.engine }"
        :title="`Play on… (${badge.label} · ${badge.hint})`"
        :aria-label="`Play on: ${badge.label}`"
        aria-haspopup="dialog"
        :aria-expanded="devicesOpen"
        @click="devicesOpen = !devicesOpen"
      >
        <span class="material-symbols-outlined" aria-hidden="true">{{ badge.icon }}</span>
        <span class="device-copy"
          ><span>{{ badge.label }}</span
          ><small>{{ badge.hint }}</small></span
        >
      </button>
      <SleepTimerChip />
      <div class="volume" @wheel.prevent="wheelVolume">
        <button
          class="icon"
          :aria-label="player.muted ? 'Unmute' : 'Mute'"
          :title="player.muted ? 'Unmute' : `Mute (volume ${volume}%)`"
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
          :style="{ '--fill': (player.muted ? 0 : volume) + '%' }"
          @input="volumeDraft = Number(($event.target as HTMLInputElement).value)"
          @change="changeVolume"
          @blur="volumeDraft = null"
        />
      </div>
      <DevicePicker v-if="devicesOpen" :anchor="deviceButton" placement="top-end" @close="devicesOpen = false" />
    </div>
  </section>
</template>

<style scoped>
.player-bar {
  container: player-bar / inline-size;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(280px, 1.35fr) minmax(0, 1fr);
  align-items: center;
  gap: var(--space-5);
  height: var(--player-bar-height);
  min-width: 0;
  padding: 0 var(--space-5);
  border-top: 1px solid var(--border);
  background: color-mix(in srgb, var(--bg-elevated) 92%, var(--wash));
  color: var(--text);
  user-select: none;
}
button {
  flex: none;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font: inherit;
  transition:
    background var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard),
    transform var(--duration-fast) var(--ease-standard);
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
  border-radius: var(--radius-pill);
  color: var(--text-muted);
}
.icon .material-symbols-outlined {
  font-size: 22px;
}
.icon:hover:not(:disabled) {
  color: var(--text);
  background: var(--surface-hover);
}
.icon[aria-pressed="true"]:not(:disabled) {
  color: var(--accent);
}
.icon[aria-pressed="true"]:not(.fill-pressed, :disabled)::after {
  content: "";
  position: absolute;
  bottom: 3px;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: currentColor;
}
.icon {
  position: relative;
}
.icon[aria-pressed="true"]:is(.like, .fill-pressed) .material-symbols-outlined {
  font-variation-settings: "FILL" 1;
}

/* Track column. */
.track {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  min-width: 0;
}
.art {
  width: 56px;
  height: 56px;
  border-radius: var(--radius-md);
  overflow: hidden;
  background: var(--surface-strong);
  color: var(--text-faint);
  box-shadow: var(--shadow-sm);
}
.art:not([tabindex="-1"]):hover {
  transform: scale(1.03);
}
.art img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.copy {
  flex: 0 1 auto;
  display: grid;
  gap: var(--space-1);
  min-width: 0;
}
.copy .title {
  font-size: var(--text-md);
  font-weight: var(--weight-semibold);
}
.copy .artist {
  font-size: var(--text-sm);
  color: var(--text-muted);
}
.idle .copy .title {
  color: var(--text-muted);
}
.idle .copy .artist {
  color: var(--text-faint);
}
.like {
  margin-left: calc(-1 * var(--space-2));
}

/* Transport + seek. */
.center {
  display: grid;
  gap: var(--space-1);
  justify-items: center;
  width: 100%;
  max-width: 680px;
  min-width: 0;
  justify-self: center;
}
.transport {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}
.play {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  background: var(--text);
  color: var(--bg);
}
.play .material-symbols-outlined {
  font-size: 28px;
}
.play:hover:not(:disabled) {
  transform: scale(1.06);
  background: var(--accent);
  color: var(--accent-ink);
}
.seek {
  display: grid;
  grid-template-columns: 40px minmax(0, 1fr) 40px;
  align-items: center;
  gap: var(--space-3);
  width: 100%;
  font-size: var(--text-xs);
  color: var(--text-faint);
  font-variant-numeric: tabular-nums;
}
.seek .time:first-child {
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
  transition: opacity var(--duration-fast) var(--ease-standard);
}
input[type="range"]:hover::-webkit-slider-thumb,
input[type="range"]:focus-visible::-webkit-slider-thumb {
  opacity: 1;
}
input[type="range"]:disabled {
  cursor: default;
}
input[type="range"]:disabled::-webkit-slider-runnable-track {
  background: var(--surface-strong);
}

/* Extras: collapse in steps instead of wrapping. */
.extras {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-2);
  min-width: 0;
}
.device-button {
  gap: var(--space-3);
  min-width: 36px;
  height: 36px;
  padding: 0 var(--space-3);
  border-radius: var(--radius-pill);
  color: var(--text-muted);
}
.device-button.remote {
  color: var(--accent);
}
.device-button:hover,
.device-button[aria-expanded="true"] {
  background: var(--surface-hover);
  color: var(--text);
}
.device-button.remote:hover {
  color: var(--accent);
}
.device-button .material-symbols-outlined {
  font-size: 22px;
}
.device-copy {
  display: none;
  min-width: 0;
  max-width: 170px;
  text-align: left;
  line-height: 1.2;
}
.device-copy > * {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.device-copy span {
  font-size: var(--text-xs);
  font-weight: var(--weight-semibold);
  color: var(--text);
}
.device-copy small {
  font-size: 10.5px;
  color: var(--accent);
}
.volume {
  flex: 0 1 auto;
  display: flex;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
}
.volume input {
  width: clamp(64px, 8vw, 120px);
}
/* Narrow bars: Lyrics is in the sidebar too, so it goes first. */
.lyrics-button {
  display: none;
}
@container player-bar (min-width: 960px) {
  .lyrics-button {
    display: inline-flex;
  }
}
@container player-bar (min-width: 1560px) {
  .device-button {
    padding: 0 var(--space-4) 0 var(--space-3);
    height: 40px;
  }
  .device-copy {
    display: grid;
  }
}

/* Compact mini-player (430 x 165 window, minimum 390 x 145). The artwork follows the window height so the three
   rows (title + artist, transport, seek) always fit; the device line only shows when there is room. */
.player-bar.compact {
  --art: clamp(56px, calc(100vh - var(--titlebar-height) - 16px), 112px);
  height: 100%;
  grid-template-columns: var(--art) minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr) auto auto;
  align-items: stretch;
  gap: 0 var(--space-4);
  padding: var(--space-3) var(--space-4);
  border-top: 0;
  background: radial-gradient(ellipse at 0% 50%, var(--wash), transparent 70%), var(--bg);
}
.compact .track {
  display: contents;
}
.compact .art {
  grid-row: 1 / -1;
  grid-column: 1;
  width: var(--art);
  height: var(--art);
  align-self: center;
}
.compact .copy {
  grid-row: 1;
  grid-column: 2;
  align-self: end;
  gap: 0;
}
.compact .copy .title {
  font-size: var(--text-md);
}
.compact .copy .artist {
  font-size: var(--text-xs);
}
.compact .device {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  margin-top: var(--space-1);
  font-size: 11px;
  color: var(--accent);
}
.compact .device .material-symbols-outlined {
  font-size: 14px;
}
.device-name {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.compact .center {
  display: contents;
}
.compact .transport {
  grid-row: 2;
  grid-column: 2;
  justify-self: stretch;
  gap: var(--space-1);
  margin-top: var(--space-2);
  min-width: 0;
}
.compact .spacer {
  flex: 1 1 0;
}
.compact .icon {
  width: 32px;
  height: 32px;
}
.compact .icon .material-symbols-outlined {
  font-size: 20px;
}
.compact .play {
  width: 36px;
  height: 36px;
  background: var(--accent);
  color: var(--accent-ink);
}
.compact .play .material-symbols-outlined {
  font-size: 26px;
}
.compact .seek {
  grid-row: 3;
  grid-column: 2;
  grid-template-columns: minmax(0, 1fr);
}
.compact .seek input {
  height: 14px;
}
@media (max-height: 156px) {
  .compact .device {
    display: none;
  }
}

/* Forced colors (high contrast): borders replace tints and shadows; the play button is an outlined disc. */
@media (forced-colors: active) {
  .player-bar {
    border-top: 1px solid CanvasText;
  }
  .play,
  .art {
    border: 1px solid ButtonText;
    forced-color-adjust: none;
    background: ButtonFace;
    color: ButtonText;
  }
  .play:hover:not(:disabled) {
    background: Highlight;
    color: HighlightText;
  }
  .device-button,
  .device-button.remote {
    border: 1px solid ButtonText;
    color: ButtonText;
  }
  .device-copy small,
  .device-copy span,
  .idle .copy .artist {
    color: ButtonText;
  }
  .icon[aria-pressed="true"]:not(.fill-pressed, :disabled)::after {
    background: HighlightText;
  }
}
</style>
