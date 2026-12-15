<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { QUEUE_PAGE_SIZE, type SmallDisplayQueue, type SmallDisplayQueueItem } from "~shared/small-display";
import type { MediaItem } from "~shared/playback";
import { UiScrollArea } from "./ui";
import ItemMenu from "./ItemMenu.vue";
import { rovingKeydown } from "./roving";

// Main window Up Next: one scroll area with a sticky header, fixed-height rows that truncate, the current track
// highlighted and brought into view when the queue first arrives, and paging rows for very long queues.
// Each row has an actions menu (right click, Menu key / Shift+F10, More): play now, play this next / add again,
// save, add to playlist, copy link, open in Spotify. Arrow keys, J/K, Home and End move between rows.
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

const menuOpen = ref(false);
const menuAnchor = ref<HTMLElement | null>(null);
const menuReturn = ref<HTMLElement | null>(null);
const menuQueueItem = ref<SmallDisplayQueueItem | null>(null);
const pointAnchor = ref<HTMLElement | null>(null);
const pointAt = ref({ x: 0, y: 0 });
const toMedia = (item: SmallDisplayQueueItem): MediaItem => ({
  uri: item.id,
  kind: item.id.startsWith("spotify:episode:") ? "episode" : "track",
  title: item.title,
  subtitle: item.artist,
  artworkUrl: item.artwork || undefined
});
const menuMedia = computed(() => (menuQueueItem.value ? toMedia(menuQueueItem.value) : null));
const menuPlayed = computed(() => !!menuQueueItem.value && !!current.value && menuQueueItem.value.index <= current.value.index);
function showMenu(item: SmallDisplayQueueItem, anchor: HTMLElement, returnTo: HTMLElement | null) {
  menuQueueItem.value = item;
  menuAnchor.value = anchor;
  menuReturn.value = returnTo;
  menuOpen.value = true;
}
function contextMenu(event: MouseEvent, item: SmallDisplayQueueItem) {
  const row = (event.currentTarget as HTMLElement).querySelector<HTMLElement>("[data-roving-item]");
  pointAt.value = { x: event.clientX, y: event.clientY };
  void nextTick(() => pointAnchor.value && showMenu(item, pointAnchor.value, row));
}
function moreMenu(event: MouseEvent, item: SmallDisplayQueueItem) {
  const button = event.currentTarget as HTMLElement;
  showMenu(item, button, button.parentElement?.querySelector<HTMLElement>("[data-roving-item]") ?? button);
}
function rowKeydown(event: KeyboardEvent, item: SmallDisplayQueueItem) {
  if (event.key !== "ContextMenu" && !(event.key === "F10" && event.shiftKey)) return;
  event.preventDefault();
  const element = event.currentTarget as HTMLElement;
  const rect = element.getBoundingClientRect();
  pointAt.value = { x: rect.left + Math.min(rect.width / 2, 160), y: rect.bottom - 8 };
  void nextTick(() => pointAnchor.value && showMenu(item, pointAnchor.value, element));
}
function playFromMenu() {
  const item = menuQueueItem.value;
  if (item && !props.disabled) emit("play", item.index, item.id);
}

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
      <p v-if="queue.items.length" class="limits">
        <span class="material-symbols-outlined" aria-hidden="true">info</span>
        <span
          >Spotify lets Spotlight add songs to the end of your queue and jump to a song. It cannot reorder or remove songs, and it only reports the next part of
          a long queue.</span
        >
      </p>
      <div v-if="!queue.items.length && !queue.start && !queue.hasMore" class="state-panel">
        <span class="material-symbols-outlined" aria-hidden="true">queue_music</span>
        <h2>Nothing queued yet</h2>
        <p>Play an album, playlist or song and the songs that follow show up here.</p>
        <button class="btn primary" @click="emit('browse')"><span class="material-symbols-outlined" aria-hidden="true">home</span>Browse music</button>
      </div>

      <ol v-else class="list" aria-label="Queue" data-roving="y" @keydown="rovingKeydown">
        <li v-if="queue.start > 0">
          <button class="pager" @click="emit('page', Math.max(0, queue.start - QUEUE_PAGE_SIZE))">
            <span class="material-symbols-outlined" aria-hidden="true">expand_less</span>Earlier songs
          </button>
        </li>
        <li v-for="item in queue.items" :key="`${item.index}:${item.id}`" class="queue-row" @contextmenu.prevent="contextMenu($event, item)">
          <button
            class="track"
            data-roving-item
            :class="{ past: current && item.index < current.index }"
            :aria-current="item.current ? 'true' : undefined"
            :disabled="disabled"
            :title="`${item.title} · ${item.artist}`"
            @click="emit('play', item.index, item.id)"
            @keydown="rowKeydown($event, item)"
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
          <button
            class="row-more"
            tabindex="-1"
            :aria-label="`More actions for ${item.title}`"
            title="More actions"
            aria-haspopup="menu"
            @click.stop="moreMenu($event, item)"
          >
            <span class="material-symbols-outlined" aria-hidden="true">more_horiz</span>
          </button>
        </li>
        <li v-if="queue.hasMore">
          <button class="pager" @click="emit('page', queue.start + QUEUE_PAGE_SIZE)">
            <span class="material-symbols-outlined" aria-hidden="true">expand_more</span>More songs
          </button>
        </li>
      </ol>
    </div>
    <span ref="pointAnchor" class="point-anchor" :style="{ left: pointAt.x + 'px', top: pointAt.y + 'px' }" aria-hidden="true"></span>
    <ItemMenu v-model:open="menuOpen" :anchor="menuAnchor" :item="menuMedia" queue :played="menuPlayed" :return-focus="menuReturn" @play="playFromMenu" />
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
.limits {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
  margin: var(--space-3) 0 var(--space-1);
  color: var(--text-muted);
  font-size: var(--text-xs);
  line-height: 1.5;
}
.limits .material-symbols-outlined {
  flex: none;
  font-size: 16px;
  margin-top: 1px;
}
.queue-row {
  position: relative;
}
.row-more {
  position: absolute;
  top: 14px;
  right: var(--space-3);
  width: 32px;
  height: 32px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
  opacity: 0;
  cursor: pointer;
}
.row-more .material-symbols-outlined {
  font-size: 20px;
}
.queue-row:hover .row-more,
.queue-row:focus-within .row-more {
  opacity: 1;
  background: var(--surface-strong);
  color: var(--text);
}
.queue-row:hover .duration,
.queue-row:focus-within .duration,
.queue-row:hover .now-tag,
.queue-row:focus-within .now-tag {
  opacity: 0;
}
.point-anchor {
  position: fixed;
  width: 1px;
  height: 1px;
  pointer-events: none;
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

/* Forced colors (high contrast): the current row is a Highlight row, the badge is outlined. */
@media (forced-colors: active) {
  .head {
    border-bottom: 1px solid CanvasText;
  }
  .track[aria-current="true"] .copy strong,
  .track[aria-current="true"] .copy span,
  .track[aria-current="true"] .num,
  .track[aria-current="true"] .num .material-symbols-outlined {
    color: HighlightText;
  }
  .track[aria-current="true"] .now-tag {
    background: HighlightText;
    color: Highlight;
    border: 1px solid HighlightText;
  }
  .track.past {
    opacity: 1;
  }
  .track:hover:not(:disabled, [aria-current="true"]) {
    outline: 1px solid Highlight;
    outline-offset: -1px;
  }
}
</style>
