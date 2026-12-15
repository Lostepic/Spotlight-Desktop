<script setup lang="ts">
import { computed, ref } from "vue";
import {
  SMALL_DISPLAY_QUERY_LIMIT,
  SMALL_DISPLAY_SEARCH_HEIGHT,
  SMALL_DISPLAY_TABS_HEIGHT,
  type SmallDisplayBrowsePage,
  type SmallDisplayPlayer
} from "~shared/small-display";
import type { BrowseResult, MediaItem } from "~shared/playback";
import MediaResults from "./MediaResults.vue";

// Provider results (browse pages and search) arrive as data and are rendered here.

const props = defineProps<{
  player: SmallDisplayPlayer;
  fullscreen: boolean;
  /** Browse data, null while nothing has been requested. */
  result?: BrowseResult;
  loading?: boolean;
  page?: SmallDisplayBrowsePage | "search" | null;
}>();
const emit = defineEmits<{
  back: [];
  search: [query: string];
  page: [page: SmallDisplayBrowsePage];
  player: [];
  toggle: [];
  fullscreen: [];
  play: [item: MediaItem];
  open: [item: MediaItem];
}>();
const query = defineModel<string>("query", { required: true });
const field = ref<HTMLInputElement | null>(null);
const connect = computed(() => props.player.provider === "connect");
const currentTitle = computed(() => (props.player.ready ? props.player.title : "Now playing"));
const tabs: { label: string; icon: string; page: SmallDisplayBrowsePage }[] = [
  { label: "Home", icon: "home", page: "home" },
  { label: "Search", icon: "search", page: "explore" },
  { label: "Library", icon: "library_music", page: "library" }
];
function submitSearch() {
  const term = query.value.trim();
  if (!term || term.length > SMALL_DISPLAY_QUERY_LIMIT) return;
  emit("search", term);
  field.value?.blur();
}
function openTab(page: SmallDisplayBrowsePage) {
  emit("page", page);
  if (page === "explore") field.value?.focus();
}
</script>

<template>
  <div class="browse-shell" :class="{ connect }">
    <header class="search-bar" :style="{ height: SMALL_DISPLAY_SEARCH_HEIGHT + 'px' }">
      <button type="button" class="utility" aria-label="Back in Browse" @click="emit('back')">
        <span class="material-symbols-outlined" aria-hidden="true">arrow_back</span>
      </button>
      <form role="search" @submit.prevent="submitSearch">
        <input
          ref="field"
          v-model="query"
          type="search"
          :maxlength="SMALL_DISPLAY_QUERY_LIMIT"
          placeholder="Songs, albums, artists…"
          aria-label="Search music"
          autocomplete="off"
          spellcheck="false"
          enterkeyhint="search"
        />
        <button class="search-submit" type="submit" aria-label="Submit search" :disabled="!query.trim()">
          <span class="material-symbols-outlined" aria-hidden="true">search</span>
        </button>
      </form>
      <button class="utility" :aria-label="fullscreen ? 'Leave fullscreen' : 'Enter fullscreen'" @click="emit('fullscreen')">
        <span class="material-symbols-outlined" aria-hidden="true">{{ fullscreen ? "fullscreen_exit" : "fullscreen" }}</span>
      </button>
    </header>
    <MediaResults
      v-if="connect"
      class="browse-results"
      touch
      :title="result?.title"
      :sections="result?.sections ?? []"
      :loading="loading"
      empty-text="Search, or pick Home or Library below."
      @play="emit('play', $event)"
      @open="emit('open', $event)"
    />
    <nav class="browse-toolbar" aria-label="Small display navigation" :style="{ height: SMALL_DISPLAY_TABS_HEIGHT + 'px' }">
      <button
        v-for="tab in tabs"
        :key="tab.page"
        :aria-label="tab.label"
        :aria-current="connect && page === tab.page ? 'page' : undefined"
        @click="openTab(tab.page)"
      >
        <span class="material-symbols-outlined" aria-hidden="true">{{ tab.icon }}</span><span>{{ tab.label }}</span>
      </button>
      <button class="now-tab" aria-label="Now playing" :title="currentTitle" @click="emit('player')">
        <span class="material-symbols-outlined" aria-hidden="true">graphic_eq</span><span>Now playing</span>
      </button>
      <button class="browse-play" :aria-label="player.playing ? 'Pause' : 'Play'" :disabled="!player.ready" @click="emit('toggle')">
        <span class="material-symbols-outlined" aria-hidden="true">{{ player.playing ? "pause" : "play_arrow" }}</span>
      </button>
    </nav>
  </div>
</template>

<style scoped>
.browse-shell {
  --panel: var(--bg-elevated);
  height: 100%;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  color: var(--text);
}
.browse-shell.connect {
  background: linear-gradient(180deg, color-mix(in srgb, var(--wash) 50%, var(--bg)), var(--bg) 220px);
}
.browse-results {
  flex: 1;
  min-height: 0;
}
/* Touch shelves scroll by swipe/drag: no desktop scrollbar under each row, and a soft fade at the right
   edge shows there is more. The end padding lets the last card scroll clear of the fade. */
.browse-shell .browse-results :deep(.shelf) {
  scrollbar-width: none;
  padding-inline-end: 28px;
  mask-image: linear-gradient(90deg, #000 calc(100% - 28px), transparent);
}
.browse-shell .browse-results :deep(.shelf::-webkit-scrollbar) {
  display: none;
}
.search-bar,
.browse-toolbar {
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 clamp(6px, 2vw, 16px);
  background: var(--panel);
  border-block-end: 1px solid var(--border);
}
.browse-toolbar {
  border-block-end: 0;
  border-block-start: 1px solid var(--border);
}
form {
  flex: 1;
  min-width: 0;
  display: flex;
  border: 1px solid var(--border-strong);
  border-radius: 25px;
  background: var(--surface);
}
form:focus-within {
  border-color: var(--accent);
}
input {
  flex: 1;
  width: 0;
  min-width: 0;
  background: transparent;
  border: none;
  outline: none;
  padding: 0 0 0 14px;
  color: inherit;
  font: inherit;
  font-size: 16px;
  min-height: 44px;
}
input::placeholder {
  color: var(--text-faint);
}
button {
  display: grid;
  place-content: center;
  justify-items: center;
  min-width: 44px;
  min-height: 44px;
  padding: 0;
  border: 0;
  border-radius: 12px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  touch-action: manipulation;
}
button:not(:disabled):hover {
  background: var(--surface-hover);
}
button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
button:disabled {
  opacity: 0.42;
  cursor: default;
}
button[aria-current="page"] {
  color: var(--accent);
}
.search-submit {
  border-radius: 50%;
}
.browse-toolbar button:not(.browse-play) {
  flex: 1;
  min-width: 0;
  gap: 2px;
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
}
.browse-toolbar button > span:last-child:not(.material-symbols-outlined) {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}
.now-tab,
.browse-play {
  color: var(--accent);
}
.browse-play {
  flex: none;
  width: 48px;
  height: 48px;
  border-radius: 50%;
  background: var(--surface);
}
.utility,
.search-submit {
  flex: none;
}
</style>
