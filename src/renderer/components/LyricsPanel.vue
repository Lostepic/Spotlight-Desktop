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
        <p v-if="lyrics.title" :title="lyrics.artist ? `${lyrics.title} · ${lyrics.artist}` : lyrics.title">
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
/* Main window lyrics: a fixed header row (never over the lyrics) and the lyrics column, both centred with a
   comfortable line length on wide windows. The lyric lines are the only scroller (in LyricsView). */
.lyrics-panel {
  height: 100%;
  min-height: 0;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  background: linear-gradient(180deg, color-mix(in srgb, var(--wash) 45%, var(--bg)) 0%, var(--bg) 320px);
  color: var(--text);
}
header {
  width: 100%;
  max-width: 980px;
  margin-inline: auto;
  display: flex;
  align-items: center;
  gap: var(--space-4);
  padding: var(--space-5) var(--gutter) var(--space-3);
}
header > .material-symbols-outlined {
  flex: none;
  width: 40px;
  height: 40px;
  display: grid;
  place-items: center;
  border-radius: var(--radius-md);
  background: var(--accent-soft);
  color: var(--accent);
}
.heading {
  flex: 1;
  min-width: 0;
}
h2 {
  margin: 0;
  font-size: var(--text-xl);
  font-weight: 800;
  letter-spacing: -0.02em;
  line-height: 1.15;
}
.heading p {
  margin: 2px 0 0;
  color: var(--text-muted);
  font-size: var(--text-sm);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
button {
  flex: none;
  width: 40px;
  height: 40px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 50%;
  background: none;
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}
button:hover {
  background: var(--surface-hover);
  color: var(--text);
}
button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
</style>
