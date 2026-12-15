<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { deviceBadge, NEXT_REPEAT_MODE, type PlaybackNotice, type SmallDisplayPlayer, type SmallDisplayCommand } from "~shared/small-display";
import { RepeatMode } from "~shared/playback";
import { formatTime as time, useLiveProgress } from "./player-clock";
import SleepTimerChip from "./SleepTimerChip.vue";
import { useSeek } from "./seek-input";

const props = defineProps<{
  player: SmallDisplayPlayer;
  fullscreen: boolean;
  /** Desktop (main window) Now Playing view: no Small Display header, larger artwork. */
  embedded?: boolean;
  /** Offline / built-in player starting (playbackNotice): replaces the status line. */
  notice?: PlaybackNotice | null;
}>();
const emit = defineEmits<{
  command: [command: SmallDisplayCommand, value?: number | string];
  browse: [];
  queue: [];
  lyrics: [];
  desktop: [];
  fullscreen: [];
  screen: [];
  devices: [];
}>();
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
const repeatLabels: Record<RepeatMode, string> = { [RepeatMode.Off]: "Repeat off", [RepeatMode.Context]: "Repeat all", [RepeatMode.Track]: "Repeat one" };
const repeatLabel = computed(() => repeatLabels[props.player.repeatMode] ?? "Repeat off");
const playbackStatus = computed(() => {
  if (props.player.buffering) return "BUFFERING";
  if (props.player.playing) return "NOW PLAYING";
  return props.player.ready ? "PAUSED" : "YOUR MUSIC, IN THE SPOTLIGHT";
});
watch([() => props.player.title], () => seeking.reset());
function changeVolume() {
  if (volumeDraft.value !== null) emit("command", "setVolume", volumeDraft.value);
  volumeDraft.value = null;
}
</script>

<template>
  <main class="small-player" :class="{ embedded, connect: player.provider === 'connect' }" aria-label="Small display music player">
    <header v-if="!embedded" class="display-header">
      <span class="display-label">SPOTLIGHT <span> / SMALL DISPLAY</span></span>
      <nav aria-label="Display mode">
        <button aria-label="Choose display" title="Choose display" @click="emit('screen')">
          <span class="material-symbols-outlined" aria-hidden="true">display_settings</span>
        </button>
        <button class="browse" aria-label="Browse music" @click="emit('browse')">
          <span class="material-symbols-outlined" aria-hidden="true">library_music</span><span>Browse music</span>
        </button>
        <button aria-label="Up Next" title="Up Next" @click="emit('queue')">
          <span class="material-symbols-outlined" aria-hidden="true">queue_music</span><span class="queue-label">Up Next</span>
        </button>
        <button aria-label="Lyrics" title="Lyrics" @click="emit('lyrics')">
          <span class="material-symbols-outlined" aria-hidden="true">lyrics</span>
        </button>
        <button
          :aria-label="fullscreen ? 'Leave fullscreen' : 'Enter fullscreen'"
          :title="fullscreen ? 'Leave fullscreen' : 'Enter fullscreen'"
          @click="emit('fullscreen')"
        >
          <span class="material-symbols-outlined" aria-hidden="true">{{ fullscreen ? "fullscreen_exit" : "fullscreen" }}</span>
        </button>
        <button aria-label="Return to desktop layout" title="Return to desktop layout" @click="emit('desktop')">
          <span class="material-symbols-outlined" aria-hidden="true">desktop_windows</span>
        </button>
      </nav>
    </header>

    <section class="now-playing" aria-label="Now playing">
      <div class="artwork">
        <img
          v-if="player.artwork && failedArtwork !== player.artwork"
          :src="player.artwork"
          alt=""
          referrerpolicy="no-referrer"
          draggable="false"
          @error="failedArtwork = player.artwork"
        />
        <span v-else class="material-symbols-outlined artwork-placeholder" aria-hidden="true">music_note</span>
      </div>
      <div class="track-panel">
        <span class="playback-status" :class="{ notice: !!notice }" :role="notice ? 'status' : undefined"
          ><template v-if="notice"
            ><span class="material-symbols-outlined" aria-hidden="true">{{ notice.icon }}</span
            ><span class="notice-text">{{ notice.text }}</span></template
          ><template v-else>{{ playbackStatus }}</template></span
        >
        <h1 :title="player.title">{{ player.title }}</h1>
        <p class="artist" :title="player.artist">{{ player.artist }}</p>
        <p v-if="player.album" class="album" :title="player.album">{{ player.album }}</p>
        <p class="device-badge" :title="`${badge.label} — ${badge.hint}`">
          <span class="material-symbols-outlined" aria-hidden="true">{{ badge.icon }}</span><span class="device-name">{{ badge.label }}</span
          ><span v-if="player.ready || embedded" class="device-hint">{{ badge.hint }}</span>
        </p>
        <div v-if="!player.ready && !embedded" class="empty-actions">
          <button class="primary-action" @click="emit('browse')">
            <span class="material-symbols-outlined" aria-hidden="true">library_music</span><span>Browse music</span>
          </button>
          <button v-if="player.provider === 'connect'" @click="emit('devices')">
            <span class="material-symbols-outlined" aria-hidden="true">devices</span><span>Play on…</span>
          </button>
        </div>
        <div v-else class="transport" aria-label="Playback controls">
          <button aria-label="Previous track" :disabled="!player.ready" @click="emit('command', 'previous')">
            <span class="material-symbols-outlined" aria-hidden="true">skip_previous</span>
          </button>
          <button class="play" :aria-label="player.playing ? 'Pause' : 'Play'" :disabled="!player.ready" @click="emit('command', 'playPause')">
            <span class="material-symbols-outlined" aria-hidden="true">{{ player.playing ? "pause" : "play_arrow" }}</span>
          </button>
          <button aria-label="Next track" :disabled="!player.ready" @click="emit('command', 'next')">
            <span class="material-symbols-outlined" aria-hidden="true">skip_next</span>
          </button>
          <button
            class="like"
            aria-label="Liked Songs"
            :title="player.liked ? 'Remove from Liked Songs' : 'Save to Liked Songs'"
            :aria-pressed="player.liked"
            :disabled="!player.ready"
            @click="emit('command', 'toggleLike')"
          >
            <span class="material-symbols-outlined" aria-hidden="true">favorite</span>
          </button>
        </div>
      </div>
    </section>

    <div class="seek-row">
      <span>{{ time(progress) }}</span>
      <input
        :value="progress"
        type="range"
        min="0"
        :max="player.duration || 1"
        step="1"
        aria-label="Playback position"
        :disabled="!seekable"
        :style="{ '--fill': (seekable ? (progress / player.duration) * 100 : 0) + '%' }"
        @input="seeking.onInput"
        @keydown="seeking.onKeydown"
        @keyup="seeking.onKeyup"
        @change="seeking.onChange"
        @pointercancel="seeking.reset"
        @blur="seeking.onBlur"
      />
      <span>{{ time(player.duration) }}</span>
    </div>
    <footer class="utility-row">
      <button aria-label="Shuffle queue" :aria-pressed="player.shuffle" :disabled="!player.ready" @click="emit('command', 'shuffle')">
        <span class="material-symbols-outlined" aria-hidden="true">shuffle</span>
      </button>
      <button
        :aria-label="repeatLabel"
        :aria-pressed="player.repeatMode !== RepeatMode.Off"
        :disabled="!player.ready"
        @click="emit('command', 'repeatMode', NEXT_REPEAT_MODE[player.repeatMode] ?? RepeatMode.Off)"
      >
        <span class="material-symbols-outlined" aria-hidden="true">{{ player.repeatMode === RepeatMode.Track ? "repeat_one" : "repeat" }}</span>
      </button>
      <button v-if="player.provider === 'connect'" aria-label="Play on" title="Play on: choose a device" @click="emit('devices')">
        <span class="material-symbols-outlined" aria-hidden="true">devices</span>
      </button>
      <SleepTimerChip large />
      <div class="volume-control">
        <button :aria-label="player.muted ? 'Unmute' : 'Mute'" @click="emit('command', player.muted ? 'unmute' : 'mute')">
          <span class="material-symbols-outlined" aria-hidden="true">{{ player.muted || volume === 0 ? "volume_off" : "volume_up" }}</span>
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
          @pointercancel="volumeDraft = null"
          @blur="volumeDraft = null"
        />
        <output>{{ player.muted ? "Muted" : Math.round(volume) + "%" }}</output>
      </div>
    </footer>
  </main>
</template>

<style scoped>
.queue-label {
  display: none;
  font-size: 13px;
}
@media (min-width: 720px) {
  .queue-label {
    display: inline;
  }
}
/* With the Lyrics button the header needs the Browse label's room below 720 px. */
@media (max-width: 719px) {
  .browse > span:last-child {
    display: none;
  }
}
.small-player {
  height: 100%;
  min-height: 0;
  padding: 12px 24px 14px;
  display: grid;
  grid-template-rows: 44px minmax(130px, 1fr) 44px 44px;
  gap: 10px;
  overflow: auto;
  background: radial-gradient(ellipse at 12% 60%, var(--wash), transparent 65%), radial-gradient(ellipse at 95% 0%, var(--glow), transparent 45%), var(--bg);
  color: var(--text);
  user-select: none;
}
.small-player.embedded {
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: minmax(160px, 1fr) 44px 44px;
  padding: clamp(16px, 4vh, 40px) clamp(20px, 5vw, 64px);
  gap: 12px;
}
/* Large desktop windows: keep the composition centred and bounded instead of spreading edge to edge. */
.small-player.embedded > * {
  width: 100%;
  max-width: 1680px;
  justify-self: center;
}
button {
  min-width: 44px;
  min-height: 44px;
  border: 1px solid var(--border);
  border-radius: 14px;
  background: var(--surface);
  color: inherit;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 0 12px;
  touch-action: manipulation;
  cursor: pointer;
  transition:
    background-color 0.15s ease,
    transform 0.1s ease;
}
button:hover:not(:disabled) {
  background: var(--surface-hover);
}
button:active:not(:disabled) {
  background: var(--surface-strong);
  transform: scale(0.97);
}
button:disabled {
  opacity: 0.35;
  cursor: default;
}
button:focus-visible,
input:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
button[aria-pressed="true"] {
  color: var(--accent);
  background: var(--accent-soft);
  border-color: var(--accent-line);
}
.display-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}
.display-label {
  font-size: 13px;
  font-weight: 650;
  letter-spacing: 0.08em;
  white-space: nowrap;
}
.display-label span {
  font-size: 10px;
  color: var(--text-faint);
  letter-spacing: 0.12em;
}
nav {
  display: flex;
  gap: 8px;
}
.browse {
  font-size: 13px;
}
.now-playing {
  display: grid;
  grid-template-columns: minmax(90px, 0.65fr) minmax(0, 1.35fr);
  grid-template-rows: minmax(0, 1fr);
  gap: 28px;
  min-height: 0;
  align-items: center;
}
.artwork {
  height: 100%;
  max-height: 300px;
  max-width: 100%;
  aspect-ratio: 1;
  align-self: center;
  justify-self: center;
  border-radius: 18px;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(140deg, var(--surface-strong), var(--surface));
  border: 1px solid var(--border);
  box-shadow: 0 18px 48px color-mix(in srgb, var(--wash) 70%, #0000 30%);
}
.embedded .artwork {
  width: min(100%, 58vh, 680px);
  height: auto;
  max-height: none;
  border-radius: 22px;
}
.artwork img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.artwork-placeholder {
  font-size: 64px;
  color: var(--accent);
}
.track-panel {
  min-width: 0;
}
.playback-status {
  color: var(--accent);
  font-size: 10px;
  font-weight: 650;
  letter-spacing: 0.15em;
}
h1 {
  margin: 7px 0;
  font-size: clamp(20px, 3.9vw, 36px);
  line-height: 1.12;
  font-weight: 650;
  letter-spacing: -0.035em;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow-wrap: anywhere;
}
.embedded h1 {
  font-size: clamp(24px, 3vw, 64px);
}
.embedded .artist {
  font-size: clamp(15px, 1.5vw, 26px);
}
.embedded .album {
  font-size: clamp(12px, 0.9vw, 16px);
}
@media (min-width: 1800px) and (min-height: 1000px) {
  .embedded .device-badge {
    font-size: 14px;
  }
  .embedded .transport {
    gap: 16px;
    margin-top: 22px;
  }
  .embedded .transport button {
    width: 64px;
    height: 64px;
  }
  .embedded .transport .play {
    width: 88px;
    height: 88px;
  }
  .embedded .transport .play .material-symbols-outlined {
    font-size: 50px;
  }
}
.artist,
.album {
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
  margin: 5px 0;
}
.artist {
  color: var(--text-muted);
  font-size: clamp(14px, 2.1vw, 19px);
}
.album {
  color: var(--text-faint);
  font-size: 12px;
}
.device-badge {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 8px 0 0;
  max-width: 100%;
  min-width: 0;
  font-size: 12px;
  color: var(--text-muted);
  white-space: nowrap;
}
.device-badge .material-symbols-outlined {
  font-size: 16px;
  color: var(--accent);
}
.device-name {
  overflow: hidden;
  text-overflow: ellipsis;
  font-weight: 600;
}
.device-hint {
  flex: none;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--accent-line);
  color: var(--accent);
  font-size: 10.5px;
  letter-spacing: 0.02em;
}
.transport {
  display: flex;
  gap: 12px;
  align-items: center;
  margin-top: 14px;
}
.transport button {
  width: 56px;
  height: 56px;
  padding: 0;
  border-radius: 50%;
}
.transport .material-symbols-outlined {
  font-size: 32px;
}
.transport .play {
  width: 72px;
  height: 72px;
  color: var(--accent-ink);
  background: var(--accent);
  border: 0;
  box-shadow: 0 10px 28px color-mix(in srgb, var(--accent) 30%, transparent);
}
.transport .play:hover:not(:disabled) {
  background: color-mix(in srgb, var(--accent) 88%, white);
}
.transport .play .material-symbols-outlined {
  font-size: 42px;
  font-variation-settings: "FILL" 1;
}
.transport .like {
  margin-left: 8px;
  width: 48px;
  height: 48px;
}
.like[aria-pressed="true"] .material-symbols-outlined {
  font-variation-settings: "FILL" 1;
}
/* Nothing playing: say what to do next instead of a row of disabled controls. */
.empty-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 14px;
}
.empty-actions button {
  min-height: 52px;
  padding: 0 20px;
  border-radius: var(--radius-pill, 999px);
  font: inherit;
  font-size: 15px;
  font-weight: 600;
}
.empty-actions .primary-action {
  color: var(--accent-ink);
  background: var(--accent);
  border-color: transparent;
}
.empty-actions .primary-action:hover:not(:disabled) {
  background: color-mix(in srgb, var(--accent) 88%, white);
}
.seek-row {
  display: grid;
  grid-template-columns: 46px minmax(0, 1fr) 46px;
  align-items: center;
  gap: 10px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--text-muted);
}
.seek-row span:last-child {
  text-align: right;
}
input[type="range"] {
  --fill: 0%;
  margin: 0;
  width: 100%;
  height: 44px;
  min-width: 0;
  background: transparent;
  appearance: none;
  cursor: pointer;
  touch-action: pan-y;
}
input[type="range"]::-webkit-slider-runnable-track {
  height: 6px;
  border-radius: 3px;
  background: linear-gradient(90deg, var(--accent) var(--fill), var(--surface-strong) var(--fill));
}
input[type="range"]::-webkit-slider-thumb {
  appearance: none;
  width: 18px;
  height: 18px;
  margin-top: -6px;
  border-radius: 50%;
  background: var(--text);
  box-shadow: 0 1px 6px #0006;
}
input[type="range"]:disabled {
  opacity: 0.45;
  cursor: default;
}
.utility-row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
/* The sleep timer matches the other touch buttons in this row (its menu is a teleported UiMenu). */
.utility-row :deep(.sleep-timer .chip) {
  border: 1px solid var(--border);
  border-radius: 14px;
  background: var(--surface);
  color: var(--text);
}
.utility-row :deep(.sleep-timer .chip:hover) {
  background: var(--surface-hover);
}
.utility-row :deep(.sleep-timer .chip.active) {
  background: var(--accent-soft);
  border-color: var(--accent-line);
  color: var(--accent);
}
.volume-control {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 12px;
  width: min(56%, 360px);
  min-width: 0;
}
.volume-control output {
  width: 44px;
  flex-shrink: 0;
  text-align: right;
  font-size: 12px;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}
@media (max-width: 600px) {
  .small-player {
    padding: 8px 12px;
    gap: 6px;
  }
  .display-label span,
  .browse > span:last-child {
    display: none;
  }
  .now-playing {
    grid-template-columns: minmax(76px, 0.6fr) minmax(0, 1.4fr);
    gap: 16px;
  }
  .transport {
    gap: 6px;
    flex-wrap: wrap;
    margin-top: 10px;
  }
  .transport button,
  .transport .play,
  .transport .like {
    width: 44px;
    height: 44px;
    min-width: 44px;
    margin: 0;
  }
  .transport .material-symbols-outlined,
  .transport .play .material-symbols-outlined {
    font-size: 28px;
  }
  .volume-control {
    flex: 1;
    width: auto;
    gap: 6px;
  }
  /* The slider shows the level; the percentage would squeeze the slider out of the row. */
  .volume-control output {
    display: none;
  }
  .volume-control input[type="range"] {
    min-width: 64px;
  }
  .utility-row {
    gap: 6px;
  }
  .album,
  .device-hint {
    display: none;
  }
  nav {
    gap: 4px;
  }
  nav button {
    padding: 0 4px;
  }
}
@media (max-width: 420px) {
  .display-header {
    justify-content: flex-end;
  }
  /* Room for the sleep timer button: the slider itself shows the level. */
  .volume-control output {
    display: none;
  }
  .display-label {
    display: none;
  }
}
/* Narrow panels (320-420 px): the artwork becomes a thumbnail beside the title and the transport gets
   its own full-width row, instead of squeezing the cover into a thin strip. Taller portrait panels use
   the stacked portrait layout below. */
@media (max-width: 420px) and (max-height: 479px) {
  .now-playing {
    grid-template-columns: 84px minmax(0, 1fr);
    grid-template-rows: auto auto auto;
    column-gap: 14px;
    row-gap: 2px;
    align-content: center;
  }
  .track-panel {
    display: contents;
  }
  .artwork {
    grid-column: 1;
    grid-row: 1 / span 3;
    width: 84px;
    height: 84px;
    border-radius: 14px;
  }
  .artwork-placeholder {
    font-size: 40px;
  }
  .playback-status,
  h1,
  .artist,
  .device-badge {
    grid-column: 2;
  }
  .playback-status {
    display: none;
  }
  h1 {
    font-size: 19px;
    margin: 0;
  }
  .artist {
    font-size: 14px;
    margin: 0;
  }
  .device-badge {
    margin: 2px 0 0;
  }
  .transport,
  .empty-actions {
    grid-column: 1 / -1;
    justify-content: center;
    flex-wrap: nowrap;
    margin-top: 8px;
  }
  .empty-actions button {
    min-height: 48px;
    padding: 0 14px;
    font-size: 14px;
  }
}
/* Phones and 320 px panels: tighter spacing keeps the volume slider a usable touch target next to Play on. */
@media (max-width: 380px) {
  .utility-row,
  .volume-control {
    gap: 2px;
  }
  /* No room for both: the slider still reaches 0, and media keys still mute. */
  .volume-control > button {
    display: none;
  }
}
/* A two-line title must leave space between the touch controls and the
   timeline, including with the desktop title bar visible. */
@media (min-width: 601px) and (min-height: 401px) and (max-height: 480px) {
  h1 {
    font-size: clamp(23px, 6.5vh, 31px);
    margin: 4px 0;
  }
  .album {
    display: none;
  }
  .device-badge {
    margin-top: 4px;
  }
  .transport {
    margin-top: 10px;
  }
  .transport .play {
    width: 64px;
    height: 64px;
  }
}
@media (max-height: 400px) {
  .small-player {
    padding-top: 6px;
    padding-bottom: 6px;
    gap: 4px;
  }
  h1 {
    font-size: clamp(18px, 3.2vw, 26px);
    margin: 4px 0;
  }
  .album,
  .playback-status,
  .device-badge {
    display: none;
  }
  .transport {
    margin-top: 8px;
  }
  .transport button,
  .transport .play {
    height: 48px;
    width: 48px;
  }
  .transport .play {
    height: 64px;
    width: 64px;
  }
  .transport .play .material-symbols-outlined {
    font-size: 32px;
  }
}
@media (max-width: 600px) and (max-height: 400px) {
  .transport button,
  .transport .play,
  .transport .like {
    height: 44px;
    width: 44px;
  }
}
@media (max-width: 600px) and (min-height: 480px) and (orientation: portrait) {
  .small-player {
    grid-template-rows: 44px minmax(250px, 1fr) 44px 44px;
    padding: 12px 16px 16px;
    gap: 8px;
    background: radial-gradient(ellipse at 50% 28%, var(--wash), transparent 72%), var(--bg);
  }
  .now-playing {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr) auto;
    gap: 12px;
  }
  .artwork {
    min-height: 0;
    max-height: 330px;
    max-width: min(100%, 330px);
  }
  .track-panel {
    text-align: center;
  }
  .device-badge {
    justify-content: center;
  }
  h1 {
    font-size: clamp(22px, 6vw, 32px);
  }
  .transport {
    justify-content: center;
    gap: 12px;
    flex-wrap: nowrap;
  }
  .transport .play {
    width: 64px;
    height: 64px;
  }
  .transport .play .material-symbols-outlined {
    font-size: 36px;
  }
}
/* A notice (offline, built-in player starting) takes the place of the status line, and stays visible in the short layouts. */
.playback-status.notice {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0;
}
.playback-status.notice .material-symbols-outlined {
  flex: none;
  font-size: 16px;
}
.notice-text {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
</style>
