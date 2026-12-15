<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { activeLineIndex, activeWordCount, LYRICS_ATTRIBUTION, plainLyricsLines, type LyricLine } from "~shared/lyrics";
import { canEnableLyrics, enableLyrics, refreshLyrics, seekTo, useLyricsState, usePlaybackClock } from "./LyricsBridge";

// Karaoke lyrics: the current line is large and lit, the view follows playback smoothly using the
// interpolated clock, tapping a line seeks there. Used by LyricsPanel (main window) and
// LyricsDisplay (Small Display).

const props = withDefaults(
  defineProps<{
    /** "panel": compact main-window panel. "display": Small Display (big text, touch). */
    variant?: "panel" | "display";
    /** Multiplies the text size (Small Display font scale). */
    fontScale?: number;
  }>(),
  { variant: "panel", fontScale: 1 }
);
const emit = defineEmits<{ seek: [positionMs: number] }>();

/** Show a line slightly before its timestamp so the highlight lands with the voice. */
const LEAD_MS = 180;
/** After the user scrolls, wait this long before following playback again. */
const MANUAL_SCROLL_HOLD_MS = 4000;

const lyrics = useLyricsState();
const clock = usePlaybackClock();
const scroller = ref<HTMLElement | null>(null);
const activeIndex = ref(-1);
const activeWords = ref(0);
const following = ref(true);
const reduceMotion = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
let frame = 0;
let holdTimer: ReturnType<typeof setTimeout> | undefined;

const synced = computed(() => lyrics.value.status === "synced" && lyrics.value.lines.length > 0);
const lines = computed<LyricLine[]>(() => (synced.value ? lyrics.value.lines : []));
const plainLines = computed(() => (lyrics.value.status === "plain" ? plainLyricsLines(lyrics.value.plain) : []));
const scale = computed(() => Math.max(0.6, Math.min(2.5, Number.isFinite(props.fontScale) ? props.fontScale : 1)));
const showAttribution = computed(() => synced.value || lyrics.value.status === "plain");

function tick() {
  frame = 0;
  if (!synced.value) return;
  const position = clock.positionMs() + LEAD_MS;
  const index = activeLineIndex(lines.value, position);
  if (index !== activeIndex.value) activeIndex.value = index;
  const words = activeWordCount(lines.value[index], position);
  if (words !== activeWords.value) activeWords.value = words;
  if (clock.playing.value) frame = requestAnimationFrame(tick);
}

function schedule() {
  if (frame) cancelAnimationFrame(frame);
  frame = requestAnimationFrame(tick);
}

function scrollToActive(smooth: boolean) {
  const container = scroller.value;
  if (!container || !following.value) return;
  const index = Math.max(0, activeIndex.value);
  const element = container.querySelector<HTMLElement>(`[data-line="${index}"]`);
  if (!element) return;
  // Keep the current line a little above the middle, like a lyric sheet being read.
  const anchor = props.variant === "display" ? 0.38 : 0.34;
  const top = element.offsetTop - container.clientHeight * anchor + element.offsetHeight / 2;
  container.scrollTo({ top: Math.max(0, top), behavior: smooth && !reduceMotion ? "smooth" : "auto" });
}

function holdFollowing() {
  following.value = false;
  if (holdTimer) clearTimeout(holdTimer);
  holdTimer = setTimeout(resumeFollowing, MANUAL_SCROLL_HOLD_MS);
}

function resumeFollowing() {
  if (holdTimer) clearTimeout(holdTimer);
  holdTimer = undefined;
  following.value = true;
  scrollToActive(true);
}

function onKey(event: KeyboardEvent) {
  if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) holdFollowing();
}

function seekLine(line: LyricLine) {
  seekTo(line.timeMs);
  emit("seek", line.timeMs);
  activeIndex.value = lines.value.indexOf(line);
  resumeFollowing();
}

watch(activeIndex, () => scrollToActive(true));
watch(
  () => [lyrics.value, clock.snapshot.value] as const,
  async ([state], [previous]) => {
    if (state !== previous) {
      activeIndex.value = -1;
      activeWords.value = 0;
      following.value = true;
      await nextTick();
      scroller.value?.scrollTo({ top: 0, behavior: "auto" });
    }
    schedule();
  }
);
watch(clock.playing, playing => playing && schedule());

onMounted(schedule);
onBeforeUnmount(() => {
  if (frame) cancelAnimationFrame(frame);
  if (holdTimer) clearTimeout(holdTimer);
});

function lineState(index: number): "past" | "active" | "next" | "future" {
  if (index === activeIndex.value) return "active";
  if (index < activeIndex.value) return "past";
  return index === activeIndex.value + 1 ? "next" : "future";
}

function distance(index: number): number {
  return Math.min(4, Math.abs(index - Math.max(0, activeIndex.value)));
}
</script>

<template>
  <section class="lyrics-view" :class="[variant, { following, reduced: reduceMotion }]" :style="{ '--lyrics-scale': String(scale) }" aria-label="Lyrics">
    <div v-if="synced" ref="scroller" class="lines" tabindex="0" role="list" @wheel.passive="holdFollowing" @touchmove.passive="holdFollowing" @keydown="onKey">
      <div class="spacer" aria-hidden="true"></div>
      <button
        v-for="(line, index) in lines"
        :key="`${index}-${line.timeMs}`"
        role="listitem"
        class="line"
        :class="[lineState(index), `d${distance(index)}`, { break: !line.text }]"
        :data-line="index"
        :aria-current="index === activeIndex ? 'true' : undefined"
        :aria-label="line.text ? `${line.text}. Play from here` : 'Instrumental. Play from here'"
        @click="seekLine(line)"
      >
        <template v-if="!line.text"
          ><span class="dots" aria-hidden="true"><i></i><i></i><i></i></span
        ></template>
        <template v-else-if="line.words && index === activeIndex">
          <span v-for="(word, w) in line.words" :key="w" class="word" :class="{ sung: w < activeWords }">{{ word.text }}</span>
        </template>
        <template v-else>{{ line.text }}</template>
      </button>
      <div class="spacer" aria-hidden="true"></div>
    </div>

    <div v-else-if="lyrics.status === 'plain'" class="lines plain" tabindex="0">
      <p class="note">These lyrics aren't synced to the song.</p>
      <p v-for="(text, index) in plainLines" :key="index" class="plain-line" :class="{ gap: !text }">{{ text }}</p>
    </div>

    <div v-else class="status" role="status">
      <template v-if="lyrics.status === 'loading'">
        <div class="skeleton" aria-hidden="true"><i></i><i></i><i></i></div>
        <p>Looking for lyrics…</p>
      </template>
      <template v-else-if="lyrics.status === 'instrumental'">
        <span class="material-symbols-outlined big" aria-hidden="true">music_note</span>
        <p>Instrumental, enjoy the music.</p>
      </template>
      <template v-else-if="lyrics.status === 'disabled'">
        <span class="material-symbols-outlined big" aria-hidden="true">lyrics</span>
        <template v-if="canEnableLyrics()">
          <p>Show synced lyrics from LRCLIB? The song's title, artist, album and length are sent to lrclib.net to find them.</p>
          <button class="retry" @click="enableLyrics()">Turn on lyrics</button>
        </template>
        <p v-else>Lyrics are turned off. Turn them on in Settings.</p>
      </template>
      <template v-else-if="lyrics.status === 'idle'">
        <span class="material-symbols-outlined big" aria-hidden="true">lyrics</span>
        <p>Play a song to see its lyrics.</p>
      </template>
      <template v-else>
        <span class="material-symbols-outlined big" aria-hidden="true">{{ lyrics.status === "error" ? "cloud_off" : "lyrics" }}</span>
        <p>{{ lyrics.message || "No lyrics found for this song." }}</p>
        <button class="retry" @click="refreshLyrics()">Try again</button>
      </template>
    </div>

    <button v-if="synced && !following" class="resume" @click="resumeFollowing">
      <span class="material-symbols-outlined" aria-hidden="true">my_location</span> Back to now
    </button>
    <footer v-if="showAttribution" class="attribution">{{ LYRICS_ATTRIBUTION }}</footer>
  </section>
</template>

<style scoped>
.lyrics-view {
  --line-size: calc(22px * var(--lyrics-scale));
  --active-size: calc(28px * var(--lyrics-scale));
  position: relative;
  height: 100%;
  min-height: 0;
  display: grid;
  grid-template-rows: minmax(0, 1fr) auto;
  color: var(--text);
}
.lyrics-view.display {
  --line-size: calc(clamp(26px, 6.2vh, 44px) * var(--lyrics-scale));
  --active-size: calc(clamp(34px, 8.6vh, 60px) * var(--lyrics-scale));
}
.lines {
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-width: none;
  padding: 0 clamp(12px, 3vw, 40px);
  outline: none;
  mask-image: linear-gradient(180deg, transparent 0, #000 14%, #000 80%, transparent 100%);
}
.lines::-webkit-scrollbar {
  display: none;
}
.spacer {
  height: 40%;
}
.line {
  display: block;
  width: 100%;
  margin: 0;
  padding: 0.22em 0.2em;
  border: 0;
  border-radius: 10px;
  background: none;
  color: var(--text);
  font: inherit;
  font-size: var(--active-size);
  font-weight: 700;
  line-height: 1.22;
  letter-spacing: -0.015em;
  text-align: left;
  cursor: pointer;
  opacity: 0.32;
  transform-origin: left center;
  /* Every line is laid out at the active size and scaled down, so the layout never reflows. */
  transform: scale(0.8);
  filter: blur(0.6px);
  transition:
    opacity 360ms ease,
    transform 420ms cubic-bezier(0.2, 0.8, 0.2, 1),
    filter 360ms ease,
    color 360ms ease;
}
.display .line {
  text-align: center;
  transform-origin: center;
  padding: 0.18em 0.4em;
}
.line.d2,
.line.d3,
.line.d4 {
  filter: blur(1.4px);
}
.line.d4 {
  opacity: 0.2;
}
.line.past {
  opacity: 0.26;
}
.line.next {
  opacity: 0.5;
  filter: none;
}
.line.active {
  opacity: 1;
  filter: none;
  transform: scale(1);
  color: var(--text);
  text-shadow: 0 0 24px color-mix(in srgb, var(--accent) 35%, transparent);
}
.line:hover {
  opacity: 0.85;
  filter: none;
  background: color-mix(in srgb, var(--text) 6%, transparent);
}
.line:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.word {
  opacity: 0.45;
  transition: opacity 160ms linear;
}
.word.sung {
  opacity: 1;
}
.dots {
  display: inline-flex;
  gap: 0.25em;
  padding: 0.25em 0;
}
.dots i {
  width: 0.32em;
  height: 0.32em;
  border-radius: 50%;
  background: currentColor;
}
.line.active .dots i {
  animation: breathe 1.6s ease-in-out infinite;
}
.line.active .dots i:nth-child(2) {
  animation-delay: 0.2s;
}
.line.active .dots i:nth-child(3) {
  animation-delay: 0.4s;
}
@keyframes breathe {
  0%,
  100% {
    opacity: 0.35;
    transform: scale(0.8);
  }
  50% {
    opacity: 1;
    transform: scale(1.15);
  }
}
.plain {
  padding-top: 12px;
  padding-bottom: 24px;
  mask-image: none;
}
.plain-line {
  margin: 0;
  font-size: calc(var(--line-size) * 0.8);
  font-weight: 600;
  line-height: 1.45;
}
.display .plain-line {
  text-align: center;
}
.plain-line.gap {
  height: 0.8em;
}
.note {
  margin: 0 0 12px;
  color: var(--text-muted);
  font-size: 13px;
}
.status {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 24px;
  text-align: center;
  color: var(--text-muted);
}
.status p {
  margin: 0;
  font-size: calc(15px * var(--lyrics-scale));
}
.display .status p {
  font-size: calc(clamp(18px, 4vh, 26px) * var(--lyrics-scale));
}
.big {
  font-size: calc(40px * var(--lyrics-scale));
  color: var(--text-faint);
}
.retry,
.resume {
  min-height: 40px;
  padding: 0 16px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface);
  color: var(--text);
  font: inherit;
  cursor: pointer;
}
.retry:hover,
.resume:hover {
  background: var(--surface-hover);
}
.resume {
  position: absolute;
  right: 16px;
  bottom: 40px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  box-shadow: 0 6px 20px rgb(0 0 0 / 30%);
}
.display .resume {
  min-height: 48px;
}
.skeleton {
  display: grid;
  gap: 10px;
  width: min(320px, 70%);
}
.skeleton i {
  height: 18px;
  border-radius: 9px;
  background: linear-gradient(90deg, var(--surface) 0%, var(--surface-hover) 50%, var(--surface) 100%);
  background-size: 200% 100%;
  animation: shimmer 1.4s linear infinite;
}
.skeleton i:nth-child(2) {
  width: 80%;
}
.skeleton i:nth-child(3) {
  width: 60%;
}
@keyframes shimmer {
  from {
    background-position: 200% 0;
  }
  to {
    background-position: -200% 0;
  }
}
.attribution {
  padding: 6px 12px;
  color: var(--text-faint);
  font-size: 11px;
  text-align: right;
}
.display .attribution {
  text-align: center;
  font-size: 12px;
}
/* Main window panel: a centred column with a readable line length; the attribution sits under the column. */
.panel .lines {
  padding-inline: max(var(--gutter, 24px), calc((100% - 900px) / 2));
}
.panel .attribution {
  width: 100%;
  max-width: 900px;
  margin-inline: auto;
  padding: var(--space-3, 8px) var(--gutter, 24px) var(--space-4, 12px);
}
.panel .resume {
  right: max(var(--gutter, 24px), calc((100% - 900px) / 2));
  bottom: 48px;
}
.reduced .line,
.reduced .word {
  transition: none;
}
.reduced .dots i,
.reduced .skeleton i {
  animation: none;
}
</style>
