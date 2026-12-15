<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { QUEUE_PAGE_SIZE, type SmallDisplayQueue } from "~shared/small-display";
import { UiScrollArea } from "./ui";

// Main window Up Next: one scroll area with a sticky header, fixed-height rows that truncate, the current track
// highlighted and brought into view when the queue first arrives, and paging rows for very long queues.
// (The Small Display keeps its own touch queue, SmallDisplayQueue.vue.)

const props = defineProps<{ queue: SmallDisplayQueue; playing: boolean; disabled: boolean }>();
const emit = defineEmits<{ play: [index: number, id: string]; page: [start: number]; browse: [] }>();

const scroller = ref<InstanceType<typeof UiScrollArea> | null>(null);
const current = computed(() => props.queue.items.find(item => item.current));
const upcoming = computed(() => {
  const index = current.value?.index ?? -1;
  return props.queue.items.filter(item => item.index > index).length;
});
let positioned = false;

watch(
  () => props.queue,
  async (queue, previous) => {
    await nextTick();
    const el = scroller.value?.el;
    if (!el) return;
    if (!positioned && queue.items.length) {
      positioned = true;
      el.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "start" });
    } else if (previous && previous.start !== queue.start) {
      el.scrollTop = previous.start < queue.start ? 0 : el.scrollHeight;
    }
  },
  { immediate: true }
);
</script>

<template>
  <UiScrollArea ref="scroller" as="section" class="up-next" aria-labelledby="up-next-title">
    <header class="sticky-header translucent head">
      <div class="head-inner">
        <div class="heading">
          <h1 id="up-next-title">Up Next</h1>
          <p v-if="queue.items.length" class="sub">
            {{ upcoming ? `${upcoming}${queue.hasMore ? "+" : ""} ${upcoming === 1 ? "song" : "songs"} after this one` : "Last song in the queue" }}
          </p>
        </div>
        <button class="btn" @click="emit('browse')"><span class="material-symbols-outlined" aria-hidden="true">library_music</span>Browse</button>
      </div>
    </header>

    <div class="list-wrap">
      <div v-if="!queue.items.length && !queue.start && !queue.hasMore" class="state-panel">
        <span class="material-symbols-outlined" aria-hidden="true">queue_music</span>
        <h2>Nothing queued yet</h2>
        <p>Play an album, playlist or song and the songs that follow show up here.</p>
        <button class="btn primary" @click="emit('browse')"><span class="material-symbols-outlined" aria-hidden="true">home</span>Browse music</button>
      </div>

      <ol v-else class="list" aria-label="Queue">
        <li v-if="queue.start > 0">
          <button class="pager" @click="emit('page', Math.max(0, queue.start - QUEUE_PAGE_SIZE))">
            <span class="material-symbols-outlined" aria-hidden="true">expand_less</span>Earlier songs
          </button>
        </li>
        <li v-for="item in queue.items" :key="`${item.index}:${item.id}`">
          <button
            class="track"
            :class="{ past: current && item.index < current.index }"
            :aria-current="item.current ? 'true' : undefined"
            :disabled="disabled"
            :title="`${item.title} · ${item.artist}`"
            @click="emit('play', item.index, item.id)"
          >
            <span class="num" aria-hidden="true">
              <span v-if="item.current" class="material-symbols-outlined">{{ playing ? "graphic_eq" : "pause" }}</span>
              <template v-else>{{ item.index + 1 }}</template>
            </span>
            <span class="cover"
              ><img v-if="item.artwork" :src="item.artwork" loading="lazy" alt="" referrerpolicy="no-referrer" draggable="false" /><span
                v-else
                class="material-symbols-outlined"
                aria-hidden="true"
                >music_note</span
              ></span
            >
            <span class="copy">
              <strong>{{ item.title }}</strong>
              <span>{{ item.artist }}</span>
            </span>
            <span v-if="item.current" class="now-tag">Now playing</span>
            <span v-else class="duration">{{ item.duration }}</span>
          </button>
        </li>
        <li v-if="queue.hasMore">
          <button class="pager" @click="emit('page', queue.start + QUEUE_PAGE_SIZE)">
            <span class="material-symbols-outlined" aria-hidden="true">expand_more</span>More songs
          </button>
        </li>
      </ol>
    </div>
  </UiScrollArea>
</template>

<style scoped>
.up-next {
  --head-height: 84px;
  height: 100%;
  scroll-padding-top: calc(var(--head-height) + var(--space-3));
  background: linear-gradient(180deg, color-mix(in srgb, var(--wash) 55%, var(--bg)) 0%, var(--bg) 280px);
  color: var(--text);
}
.head {
  /* Same colour as the top of the page gradient, slightly see-through: content blurs as it passes under. */
  background: color-mix(in srgb, color-mix(in srgb, var(--wash) 55%, var(--bg)) 84%, transparent);
}
.head-inner,
.list-wrap {
  width: 100%;
  max-width: 1120px;
  margin-inline: auto;
  padding-inline: var(--gutter);
}
.head-inner {
  min-height: var(--head-height);
  display: flex;
  align-items: center;
  gap: var(--space-5);
  padding-block: var(--space-5) var(--space-4);
}
.heading {
  flex: 1;
  min-width: 0;
}
h1 {
  margin: 0;
  font-size: var(--text-2xl);
  font-weight: 800;
  letter-spacing: -0.025em;
  line-height: 1.1;
}
.sub {
  margin: var(--space-1) 0 0;
  color: var(--text-muted);
  font-size: var(--text-sm);
}
.btn {
  flex: none;
  min-height: 36px;
}
.btn .material-symbols-outlined {
  font-size: 20px;
}
.list {
  display: grid;
  gap: 2px;
  margin: 0;
  padding: var(--space-2) 0 0;
  list-style: none;
}
.track,
.pager {
  width: 100%;
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background var(--duration-fast) var(--ease-standard);
}
.track {
  height: 60px;
  display: grid;
  grid-template-columns: 36px 44px minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--space-4);
  padding: 0 var(--space-4) 0 var(--space-2);
}
.track:hover:not(:disabled),
.pager:hover {
  background: var(--surface-hover);
}
.track:focus-visible,
.pager:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.track:disabled {
  cursor: default;
}
.track[aria-current="true"] {
  background: var(--accent-soft);
  box-shadow: inset 0 0 0 1px var(--accent-line);
}
.track.past {
  opacity: 0.55;
}
.num {
  display: grid;
  place-items: center;
  color: var(--text-faint);
  font-size: var(--text-sm);
  font-variant-numeric: tabular-nums;
}
.num .material-symbols-outlined {
  color: var(--accent);
  font-size: 22px;
}
.cover {
  width: 44px;
  height: 44px;
  display: grid;
  place-items: center;
  overflow: hidden;
  border-radius: var(--radius-sm);
  background: var(--surface-strong);
  color: var(--text-faint);
}
.cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.copy {
  min-width: 0;
  display: grid;
  gap: 2px;
}
.copy > * {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.copy strong {
  font-size: var(--text-md);
  font-weight: 650;
}
.track[aria-current="true"] .copy strong {
  color: var(--accent);
}
.copy span {
  color: var(--text-muted);
  font-size: var(--text-sm);
}
.duration {
  color: var(--text-faint);
  font-size: var(--text-sm);
  font-variant-numeric: tabular-nums;
}
.now-tag {
  padding: 2px 10px;
  border-radius: var(--radius-pill);
  background: var(--accent);
  color: var(--accent-ink);
  font-size: var(--text-xs);
  font-weight: 700;
  white-space: nowrap;
}
.pager {
  height: 48px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-3);
  color: var(--text-muted);
  font-weight: 600;
}
.state-panel {
  min-height: 320px;
}
.state-panel .btn {
  margin-top: var(--space-3);
}
</style>
