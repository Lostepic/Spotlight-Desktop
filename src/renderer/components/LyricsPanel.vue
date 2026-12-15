<script setup lang="ts">
import LyricsView from "./LyricsView.vue";
import { refreshLyrics, useLyricsState } from "./LyricsBridge";

// Compact lyrics panel for the main window (a tab or side panel next to Now Playing).

withDefaults(defineProps<{ closable?: boolean; fontScale?: number }>(), { closable: false, fontScale: 1 });
const emit = defineEmits<{ close: [] }>();
const lyrics = useLyricsState();
</script>

<template>
  <aside class="lyrics-panel" aria-label="Lyrics panel">
    <header>
      <span class="material-symbols-outlined" aria-hidden="true">lyrics</span>
      <div class="heading">
        <h2>Lyrics</h2>
        <p v-if="lyrics.title">
          {{ lyrics.title }}<template v-if="lyrics.artist"> · {{ lyrics.artist }}</template>
        </p>
      </div>
      <button aria-label="Look up lyrics again" title="Look up lyrics again" @click="refreshLyrics()">
        <span class="material-symbols-outlined" aria-hidden="true">refresh</span>
      </button>
      <button v-if="closable" aria-label="Close lyrics" title="Close lyrics" @click="emit('close')">
        <span class="material-symbols-outlined" aria-hidden="true">close</span>
      </button>
    </header>
    <LyricsView variant="panel" :font-scale="fontScale" />
  </aside>
</template>

<style scoped>
.lyrics-panel {
  height: 100%;
  min-height: 0;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  background: linear-gradient(180deg, color-mix(in srgb, var(--wash) 45%, var(--bg)) 0%, var(--bg) 220px);
  color: var(--text);
}
header {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 16px 6px;
}
.heading {
  flex: 1;
  min-width: 0;
}
h2 {
  margin: 0;
  font-size: 18px;
  letter-spacing: -0.01em;
}
.heading p {
  margin: 2px 0 0;
  color: var(--text-muted);
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
button {
  min-width: 36px;
  min-height: 36px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 50%;
  background: none;
  color: var(--text-muted);
  cursor: pointer;
}
button:hover {
  background: var(--surface-hover);
  color: var(--text);
}
</style>
