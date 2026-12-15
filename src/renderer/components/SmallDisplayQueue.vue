<script setup lang="ts">
import { nextTick, onMounted, onBeforeUnmount, ref, watch } from "vue";
import { QUEUE_PAGE_SIZE, type SmallDisplayQueue } from "~shared/small-display";
import { installDragScroll } from "../drag-scroll";

const props = defineProps<{
  queue: SmallDisplayQueue;
  title: string;
  playing: boolean;
  disabled: boolean;
  /** Desktop (main window) view: the player bar below already shows the current track. */
  embedded?: boolean;
}>();
const emit = defineEmits<{ back: []; browse: []; play: [index: number, id: string]; toggle: []; page: [start: number] }>();
const list = ref<HTMLElement>(null);
const atStart = ref(true);
const atEnd = ref(true);
let positioned = false;
let removeDrag: (() => void) | undefined;
let observer: ResizeObserver;
function updateScroll() {
  if (!list.value) return;
  const { scrollTop, scrollHeight, clientHeight } = list.value;
  atStart.value = scrollTop < 2;
  atEnd.value = scrollTop + clientHeight >= scrollHeight - 2;
}
function page(direction: number) {
  list.value?.scrollBy({ top: direction * Math.max(64, list.value.clientHeight - 64), behavior: "instant" });
}
watch(
  () => props.queue,
  async (queue, previous) => {
    await nextTick();
    if (!positioned && props.queue.items.length) {
      positioned = true;
      list.value?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "start" });
    } else if (list.value && previous && previous.start !== queue.start) {
      list.value.scrollTop = previous.start < queue.start ? 0 : list.value.scrollHeight;
    }
    updateScroll();
  },
  { immediate: true }
);
onMounted(() => {
  removeDrag = installDragScroll(list.value, () => list.value);
  observer = new ResizeObserver(updateScroll);
  observer.observe(list.value);
});
onBeforeUnmount(() => {
  removeDrag?.();
  observer?.disconnect();
});
</script>

<template>
  <main class="queue-view" :class="{ embedded, paged: queue.items.length > 0 }" aria-label="Up Next">
    <header>
      <button aria-label="Back to now playing" @click="emit('back')"><span aria-hidden="true" class="material-symbols-outlined">arrow_back</span></button>
      <h1>Up Next</h1>
      <button class="browse" aria-label="Browse music" @click="emit('browse')">
        <span aria-hidden="true" class="material-symbols-outlined">library_music</span><span class="label">Browse</span>
      </button>
    </header>
    <div ref="list" class="queue-scroll" aria-label="Track list" tabindex="0" @scroll.passive="updateScroll">
      <button v-if="queue.start > 0" class="queue-page" @click="emit('page', queue.start - QUEUE_PAGE_SIZE)">
        <span aria-hidden="true" class="material-symbols-outlined">expand_less</span>Earlier tracks
      </button>
      <p v-if="!queue.items.length && !queue.start && !queue.hasMore" class="empty">
        <span class="material-symbols-outlined" aria-hidden="true">queue_music</span>Nothing queued yet. Browse music to start playing.
      </p>
      <button
        v-for="item in queue.items"
        :key="`${item.index}:${item.id}`"
        class="track"
        :aria-current="item.current ? 'true' : undefined"
        :disabled="disabled"
        @click="emit('play', item.index, item.id)"
      >
        <span class="cover"
          ><img v-if="item.artwork" :src="item.artwork" loading="lazy" alt="" referrerpolicy="no-referrer" draggable="false" /><span
            v-else
            aria-hidden="true"
            class="material-symbols-outlined"
            >music_note</span
          ></span
        >
        <span class="track-copy"
          ><strong :title="item.title">{{ item.title }}</strong
          ><span :title="item.artist">{{ item.artist }}</span></span
        >
        <span v-if="item.current" class="current">
          <span aria-hidden="true" class="material-symbols-outlined">{{ playing ? "graphic_eq" : "pause" }}</span><span class="current-label">Current</span>
        </span>
        <span v-else class="duration">{{ item.duration }}</span>
      </button>
      <button v-if="queue.hasMore" class="queue-page" @click="emit('page', queue.start + QUEUE_PAGE_SIZE)">
        <span aria-hidden="true" class="material-symbols-outlined">expand_more</span>More tracks
      </button>
    </div>
    <div v-if="queue.items.length" class="page-buttons" aria-label="Queue scrolling">
      <button aria-label="Scroll queue up" :disabled="atStart" @click="page(-1)">
        <span aria-hidden="true" class="material-symbols-outlined">keyboard_arrow_up</span>
      </button>
      <button aria-label="Scroll queue down" :disabled="atEnd" @click="page(1)">
        <span aria-hidden="true" class="material-symbols-outlined">keyboard_arrow_down</span>
      </button>
    </div>
    <footer v-if="!embedded">
      <button :aria-label="playing ? 'Pause' : 'Play'" :disabled="disabled" @click="emit('toggle')">
        <span aria-hidden="true" class="material-symbols-outlined">{{ playing ? "pause" : "play_arrow" }}</span></button
      ><span class="now-title" :title="title">{{ title }}</span>
    </footer>
  </main>
</template>

<style scoped>
/* One scroll area (the track list). Header, paging buttons and the footer are fixed grid rows, so
   nothing scrolls behind them. The paging buttons sit beside the list on wide panels and join the
   footer row on narrow ones; they page the same list that swipe/drag scrolls. */
.queue-view {
  height: 100%;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto minmax(0, 1fr) auto;
  grid-template-areas: "head" "list" "foot";
  gap: 8px;
  padding: 8px 14px 10px;
  overflow: hidden;
  background: linear-gradient(180deg, color-mix(in srgb, var(--wash) 55%, var(--bg)) 0%, var(--bg) 160px);
  color: var(--text);
}
.queue-view.paged {
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-areas: "head head" "list pager" "foot foot";
}
.queue-view.embedded {
  grid-template-rows: auto minmax(0, 1fr);
  grid-template-areas: "head" "list";
  padding: 16px clamp(16px, 3vw, 32px);
}
.queue-view.embedded.paged {
  grid-template-areas: "head head" "list pager";
}
header {
  grid-area: head;
}
.queue-scroll {
  grid-area: list;
}
.page-buttons {
  grid-area: pager;
}
footer {
  grid-area: foot;
}
header,
footer {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
h1 {
  font-size: clamp(20px, 3vw, 30px);
  letter-spacing: -0.02em;
  margin: 0;
  flex: 1;
  min-width: 0;
}
button {
  color: var(--text);
  min-height: 44px;
  min-width: 44px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 0 10px;
  font: inherit;
  cursor: pointer;
  touch-action: manipulation;
  transition: background-color var(--duration-fast, 0.15s) ease;
}
button:hover:not(:disabled) {
  background: var(--surface-hover);
}
button:focus-visible,
.queue-scroll:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
button:disabled {
  opacity: 0.4;
  cursor: default;
}
.queue-scroll {
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  touch-action: pan-y;
  padding: 2px;
  scroll-padding-block: 4px;
  user-select: none;
  border-radius: 12px;
}
.queue-page {
  width: 100%;
  margin-bottom: 4px;
  color: var(--text-muted);
}
.track {
  display: flex;
  width: 100%;
  min-width: 0;
  text-align: left;
  min-height: 60px;
  margin: 0 0 4px;
  padding: 6px 10px 6px 8px;
  gap: 12px;
  border-color: transparent;
  background: transparent;
  touch-action: pan-y;
}
.track[aria-current="true"] {
  background: var(--accent-soft);
  border-color: var(--accent-line);
}
.cover {
  width: 44px;
  height: 44px;
  flex: none;
  background: var(--surface-strong);
  border-radius: 8px;
  display: grid;
  place-items: center;
  overflow: hidden;
}
.cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.track-copy {
  display: grid;
  min-width: 0;
  flex: 1;
  gap: 2px;
}
.track-copy > * {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.track-copy strong {
  font-size: 15px;
}
.track-copy span,
.duration,
.empty {
  color: var(--text-muted);
  font-size: 12px;
}
.duration {
  flex: none;
  font-variant-numeric: tabular-nums;
}
.empty {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 16px 8px;
  font-size: 14px;
}
.current {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--accent);
  font-size: 12px;
  font-weight: 600;
}
.current .material-symbols-outlined {
  font-size: 18px;
}
.page-buttons {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 8px;
}
.page-buttons button {
  width: 52px;
  min-height: 52px;
}
footer {
  border-top: 1px solid var(--border);
  padding-top: 8px;
}
.now-title {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
/* Narrow panels: the list takes the full width and the paging buttons move into the footer row. */
@media (max-width: 520px) {
  .queue-view:not(.embedded) {
    padding: 6px 10px 8px;
    gap: 6px;
  }
  .queue-view.paged:not(.embedded) {
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas: "head head" "list list" "foot pager";
  }
  .queue-view:not(.embedded) .page-buttons {
    flex-direction: row;
    align-items: center;
    border-top: 1px solid var(--border);
    padding-top: 8px;
  }
  .queue-view:not(.embedded) .page-buttons button {
    width: 48px;
    min-height: 48px;
  }
  .browse .label,
  .current-label {
    display: none;
  }
  .track {
    padding-inline: 6px;
    gap: 10px;
  }
}
</style>
