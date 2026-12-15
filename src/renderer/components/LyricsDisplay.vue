<script setup lang="ts">
import { ref, watch } from "vue";
import LyricsView from "./LyricsView.vue";
import { useLyricsState } from "./LyricsBridge";

// Small Display lyrics page: big, centred, touch-friendly text that stays readable at 960x480
// (e.g. an Echo Show 5 through spacedesk). Text size buttons change the scale; bind
// v-model:font-scale to persist it (e.g. in a setting), otherwise it is kept locally.

const props = withDefaults(defineProps<{ fontScale?: number; artwork?: string }>(), { fontScale: 1, artwork: "" });
const emit = defineEmits<{ "back": []; "update:fontScale": [value: number] }>();
const lyrics = useLyricsState();
const scale = ref(props.fontScale);
watch(
  () => props.fontScale,
  value => (scale.value = value)
);
const SCALES = [0.8, 1, 1.2, 1.4];
function step(direction: number) {
  const index = SCALES.findIndex(value => value >= scale.value - 0.001);
  const next = SCALES[Math.max(0, Math.min(SCALES.length - 1, (index < 0 ? 1 : index) + direction))];
  scale.value = next;
  emit("update:fontScale", next);
}
</script>

<template>
  <main class="lyrics-display" aria-label="Lyrics">
    <div v-if="artwork" class="backdrop" :style="{ backgroundImage: `url(${JSON.stringify(artwork)})` }" aria-hidden="true"></div>
    <header>
      <button aria-label="Back to now playing" @click="emit('back')"><span class="material-symbols-outlined" aria-hidden="true">arrow_back</span></button>
      <div class="heading">
        <h1>{{ lyrics.title || "Lyrics" }}</h1>
        <p v-if="lyrics.artist">{{ lyrics.artist }}</p>
      </div>
      <button aria-label="Smaller text" title="Smaller text" :disabled="scale <= SCALES[0]" @click="step(-1)">
        <span class="material-symbols-outlined" aria-hidden="true">text_decrease</span>
      </button>
      <button aria-label="Larger text" title="Larger text" :disabled="scale >= SCALES[SCALES.length - 1]" @click="step(1)">
        <span class="material-symbols-outlined" aria-hidden="true">text_increase</span>
      </button>
    </header>
    <LyricsView variant="display" :font-scale="scale" />
  </main>
</template>

<style scoped>
.lyrics-display {
  position: relative;
  height: 100%;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto minmax(0, 1fr);
  gap: 4px;
  overflow: hidden;
  padding: 6px 10px 0;
  background: linear-gradient(180deg, color-mix(in srgb, var(--wash) 60%, var(--bg)) 0%, var(--bg) 70%);
  color: var(--text);
}
.backdrop {
  position: absolute;
  inset: -40px;
  background-size: cover;
  background-position: center;
  filter: blur(60px) saturate(1.3);
  opacity: 0.28;
  pointer-events: none;
}
header,
.lyrics-display > :deep(.lyrics-view) {
  position: relative;
}
/* The header is its own grid row, so lyric lines never scroll underneath it. */
header {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  z-index: var(--z-raised, 1);
}
.heading {
  flex: 1;
  min-width: 0;
}
h1 {
  margin: 0;
  font-size: clamp(18px, 4.4vh, 26px);
  letter-spacing: -0.02em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.heading p {
  margin: 0;
  color: var(--text-muted);
  font-size: clamp(13px, 3vh, 17px);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
button {
  flex: none;
  min-width: 48px;
  min-height: 48px;
  padding: 0;
  font: inherit;
  display: grid;
  place-items: center;
  border: 1px solid var(--border);
  border-radius: 14px;
  background: var(--surface);
  color: var(--text);
  cursor: pointer;
}
button:hover:not(:disabled) {
  background: var(--surface-hover);
}
button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
button:disabled {
  opacity: 0.4;
  cursor: default;
}
@media (max-width: 420px) {
  .lyrics-display {
    padding: 4px 8px 0;
  }
  header {
    gap: 6px;
  }
  button {
    min-width: 44px;
    min-height: 44px;
  }
  h1 {
    font-size: 17px;
  }
  .heading p {
    font-size: 13px;
  }
}
</style>
