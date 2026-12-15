<script setup lang="ts">
import { nextTick, onMounted, onBeforeUnmount, ref, watch } from "vue";
import { QUEUE_PAGE_SIZE, type SmallDisplayQueue } from "~shared/small-display";
import { installDragScroll } from "../drag-scroll";

const props = defineProps<{
  queue: SmallDisplayQueue;
  title: string;
  playing: boolean;
  disabled: boolean;
  /** Desktop (Connect mode) view: the player bar below already shows the current track. */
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
  <main class="queue-view" :class="{ embedded }" aria-label="Up Next">
    <header>
      <button aria-label="Back to now playing" @click="emit('back')"><span aria-hidden="true" class="material-symbols-outlined">arrow_back</span></button>
      <h1>Up Next</h1>
      <button aria-label="Browse music" @click="emit('browse')"><span aria-hidden="true" class="material-symbols-outlined">library_music</span> Browse</button>
    </header>
    <div class="queue-content">
      <div ref="list" class="queue-scroll" aria-label="Track list" tabindex="0" @scroll.passive="updateScroll">
        <button v-if="queue.start > 0" class="queue-page" @click="emit('page', queue.start - QUEUE_PAGE_SIZE)">Earlier tracks</button>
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
            ><strong>{{ item.title }}</strong
            ><span>{{ item.artist }}</span></span
          >
          <span v-if="item.current" class="current">Current</span><span v-else class="duration">{{ item.duration }}</span>
        </button>
        <button v-if="queue.hasMore" class="queue-page" @click="emit('page', queue.start + QUEUE_PAGE_SIZE)">More tracks</button>
      </div>
      <div v-if="queue.items.length" class="page-buttons" aria-label="Queue scrolling">
        <button aria-label="Scroll queue up" :disabled="atStart" @click="page(-1)">
          <span aria-hidden="true" class="material-symbols-outlined">keyboard_arrow_up</span>
        </button>
        <button aria-label="Scroll queue down" :disabled="atEnd" @click="page(1)">
          <span aria-hidden="true" class="material-symbols-outlined">keyboard_arrow_down</span>
        </button>
      </div>
    </div>
    <footer v-if="!embedded">
      <button :aria-label="playing ? 'Pause' : 'Play'" :disabled="disabled" @click="emit('toggle')">
        <span aria-hidden="true" class="material-symbols-outlined">{{ playing ? "pause" : "play_arrow" }}</span></button
      ><span>{{ title }}</span>
    </footer>
  </main>
</template>

<style scoped>
.queue-view {
  height: 100%;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  gap: 8px;
  padding: 8px 14px;
  background: linear-gradient(180deg, color-mix(in srgb, var(--wash) 55%, var(--bg)) 0%, var(--bg) 160px);
  color: var(--text);
}
.queue-view.embedded {
  grid-template-rows: auto minmax(0, 1fr);
  padding: 16px clamp(16px, 3vw, 32px);
}
header,
footer {
  display: flex;
  align-items: center;
  gap: 10px;
}
h1 {
  font-size: clamp(20px, 3vw, 30px);
  letter-spacing: -0.02em;
  margin: 0;
  flex: 1;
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
  cursor: pointer;
  touch-action: manipulation;
}
button:hover:not(:disabled) {
  background: var(--surface-hover);
}
button:disabled {
  opacity: 0.4;
  cursor: default;
}
.queue-content {
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
}
.queue-scroll {
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-width: auto;
  scrollbar-color: var(--border-strong) transparent;
  touch-action: pan-y;
  padding: 2px 5px 2px 2px;
  user-select: none;
}
.queue-page {
  width: 100%;
  margin-bottom: 4px;
}
.track {
  display: flex;
  width: 100%;
  text-align: left;
  min-height: 58px;
  margin: 0 0 4px;
  padding: 5px 8px;
  border-color: transparent;
  background: transparent;
  touch-action: pan-y;
}
.track[aria-current="true"] {
  background: var(--accent-soft);
  border-color: var(--accent-line);
}
.cover {
  width: 42px;
  height: 42px;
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
.track-copy span,
.duration,
.empty {
  color: var(--text-muted);
  font-size: 12px;
}
.duration {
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
  color: var(--accent);
  font-size: 12px;
  font-weight: 600;
}
.page-buttons {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 8px;
}
footer {
  border-top: 1px solid var(--border);
  padding-top: 6px;
}
footer span:last-child {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
