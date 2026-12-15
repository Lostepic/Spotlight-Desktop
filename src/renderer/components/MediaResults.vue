<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { MediaItem, MediaItemKind, MediaSection } from "~shared/playback";
import { formatDuration } from "~shared/small-display";
import { installDragScroll } from "../drag-scroll";

// Renders provider browse/search data. Track lists become a responsive grid of fixed-height rows; everything else
// becomes horizontal shelves of cards. Shelves hide their scrollbar, fade at the edge that has more, and (on the
// desktop) get previous/next buttons beside the section title. With `inline` the parent scrolls (main window:
// one scroll area per page); otherwise this component is its own scroll area (Small Display). Touch sizes stay
// at least 44 px.

const props = defineProps<{
  title?: string;
  sections: MediaSection[];
  loading?: boolean;
  /** Empty state (no sections and nothing loading). */
  emptyText?: string;
  emptyTitle?: string;
  emptyIcon?: string;
  /** Small Display touch layout: single-column rows and smaller cards. */
  touch?: boolean;
  /** The parent is the scroll area (no own vertical scroller). */
  inline?: boolean;
}>();
const emit = defineEmits<{ play: [item: MediaItem] }>();
const root = ref<HTMLElement>(null);
const failed = ref(new Set<string>());
/** Per shelf: [can scroll back, can scroll forward]. */
const shelfEdges = ref<Record<string, [boolean, boolean]>>({});
let removeDrag: (() => void) | undefined;
let resizeObserver: ResizeObserver | undefined;

const kindIcons: Record<MediaItemKind, string> = {
  track: "music_note",
  episode: "podcasts",
  album: "album",
  playlist: "queue_music",
  artist: "person",
  show: "mic"
};
const kindLabels: Record<MediaItemKind, string> = {
  track: "Song",
  episode: "Episode",
  album: "Album",
  playlist: "Playlist",
  artist: "Artist",
  show: "Podcast"
};

const isTrackList = (section: MediaSection) => section.items.length > 0 && section.items.every(item => item.kind === "track" || item.kind === "episode");
const artwork = (item: MediaItem) => (item.artworkUrl && /^https:\/\//.test(item.artworkUrl) && !failed.value.has(item.artworkUrl) ? item.artworkUrl : "");
function markFailed(url?: string) {
  if (!url) return;
  failed.value = new Set(failed.value).add(url);
}
function label(item: MediaItem) {
  return `Play ${kindLabels[item.kind] ?? "item"}: ${item.title}${item.subtitle ? ", " + item.subtitle : ""}`;
}
function sectionKey(section: MediaSection, index: number) {
  return `${index}:${section.title}`;
}

function measureShelf(shelf: HTMLElement) {
  const key = shelf.dataset.shelf;
  if (!key) return;
  const back = shelf.scrollLeft > 2;
  const forward = shelf.scrollLeft + shelf.clientWidth < shelf.scrollWidth - 2;
  const current = shelfEdges.value[key];
  if (!current || current[0] !== back || current[1] !== forward) shelfEdges.value = { ...shelfEdges.value, [key]: [back, forward] };
}
function measureAll() {
  root.value?.querySelectorAll<HTMLElement>(".shelf").forEach(measureShelf);
}
function scrollShelf(key: string, direction: number) {
  const shelf = root.value?.querySelector<HTMLElement>(`.shelf[data-shelf="${CSS.escape(key)}"]`);
  if (!shelf) return;
  // Page by whole cards: the visible width minus one card, so the last visible card becomes the first.
  const card = shelf.querySelector<HTMLElement>(".card");
  const step = Math.max(card?.offsetWidth ?? 160, shelf.clientWidth - (card?.offsetWidth ?? 0));
  shelf.scrollBy({ left: direction * step, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

watch(
  () => props.sections,
  () => void nextTick(measureAll)
);

onMounted(() => {
  removeDrag = installDragScroll(root.value, (event, axis) => {
    const target = event.target instanceof Element ? event.target : null;
    if (axis === "x") return (target?.closest(".shelf") as HTMLElement | null) ?? null;
    return props.inline ? (root.value?.closest(".scroll-area") as HTMLElement | null) : root.value;
  });
  resizeObserver = new ResizeObserver(measureAll);
  resizeObserver.observe(root.value);
  measureAll();
});
onBeforeUnmount(() => {
  removeDrag?.();
  resizeObserver?.disconnect();
});
defineExpose({ scrollToTop: () => (props.inline ? root.value?.closest(".scroll-area") : root.value)?.scrollTo({ top: 0 }) });
</script>

<template>
  <div ref="root" class="media-results" :class="{ touch, inline }" :aria-busy="loading ? 'true' : 'false'">
    <h2 v-if="title" class="results-title">{{ title }}</h2>
    <div v-if="loading && !sections.length" class="placeholder" role="status" aria-label="Loading">
      <div v-for="n in 2" :key="n" class="placeholder-section">
        <span class="skeleton heading"></span>
        <div class="placeholder-row">
          <span v-for="m in 8" :key="m" class="placeholder-card"><span class="skeleton cover-sk"></span><span class="skeleton line"></span></span>
        </div>
      </div>
    </div>
    <div v-else-if="!sections.length" class="state-panel empty">
      <span class="material-symbols-outlined" aria-hidden="true">{{ emptyIcon ?? "search_off" }}</span>
      <h2 v-if="emptyTitle">{{ emptyTitle }}</h2>
      <p>{{ emptyText ?? "Nothing to show yet." }}</p>
    </div>
    <!-- Shelves and row hover backgrounds bleed into the page gutters on purpose, so artwork lines up with the
         section title (shelves scroll out to the window edge under a fade). -->
    <section v-for="(section, index) in sections" :key="sectionKey(section, index)" class="section" :aria-label="section.title" data-ui-allow-overflow>
      <header class="section-head">
        <h3>{{ section.title }}</h3>
        <div v-if="!touch && !isTrackList(section)" class="shelf-nav">
          <button
            :aria-label="`Scroll ${section.title} back`"
            title="Back"
            :disabled="!shelfEdges[sectionKey(section, index)]?.[0]"
            @click="scrollShelf(sectionKey(section, index), -1)"
          >
            <span class="material-symbols-outlined" aria-hidden="true">chevron_left</span>
          </button>
          <button
            :aria-label="`Scroll ${section.title} forward`"
            title="More"
            :disabled="!shelfEdges[sectionKey(section, index)]?.[1]"
            @click="scrollShelf(sectionKey(section, index), 1)"
          >
            <span class="material-symbols-outlined" aria-hidden="true">chevron_right</span>
          </button>
        </div>
      </header>
      <div v-if="isTrackList(section)" class="rows">
        <button
          v-for="item in section.items"
          :key="item.uri"
          class="row"
          :aria-label="label(item)"
          :title="`${item.title} · ${item.subtitle}`"
          @click="emit('play', item)"
        >
          <span class="thumb"
            ><img
              v-if="artwork(item)"
              :src="artwork(item)"
              loading="lazy"
              alt=""
              referrerpolicy="no-referrer"
              draggable="false"
              @error="markFailed(item.artworkUrl)"
            /><span v-else aria-hidden="true" class="material-symbols-outlined">{{ kindIcons[item.kind] }}</span
            ><span class="material-symbols-outlined filled row-play" aria-hidden="true">play_arrow</span></span
          >
          <span class="copy"
            ><strong>{{ item.title }}</strong
            ><span>{{ item.subtitle }}</span></span
          >
          <span class="meta">{{ formatDuration(item.durationMs ?? 0) }}</span>
        </button>
      </div>
      <div
        v-else
        class="shelf"
        :class="{ 'more-back': shelfEdges[sectionKey(section, index)]?.[0], 'more-forward': shelfEdges[sectionKey(section, index)]?.[1] }"
        :data-shelf="sectionKey(section, index)"
        data-ui-allow-overflow
        @scroll.passive="measureShelf($event.currentTarget as HTMLElement)"
      >
        <button
          v-for="item in section.items"
          :key="item.uri"
          class="card"
          :class="item.kind"
          :aria-label="label(item)"
          :title="item.subtitle ? `${item.title} · ${item.subtitle}` : item.title"
          @click="emit('play', item)"
        >
          <span class="cover"
            ><img
              v-if="artwork(item)"
              :src="artwork(item)"
              loading="lazy"
              alt=""
              referrerpolicy="no-referrer"
              draggable="false"
              @error="markFailed(item.artworkUrl)"
            /><span v-else aria-hidden="true" class="material-symbols-outlined">{{ kindIcons[item.kind] }}</span
            ><span class="card-play material-symbols-outlined filled" aria-hidden="true">play_arrow</span></span
          >
          <strong>{{ item.title }}</strong>
          <span>{{ item.subtitle || kindLabels[item.kind] }}</span>
        </button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.media-results {
  --card-width: clamp(148px, 11vw, 196px);
  --pad-x: var(--gutter);
  height: 100%;
  min-width: 0;
  overflow: auto;
  overscroll-behavior: contain;
  padding: var(--space-4) var(--pad-x) var(--space-7);
  color: var(--text);
  touch-action: pan-y;
  user-select: none;
}
.media-results.inline {
  height: auto;
  overflow: visible;
  padding-top: var(--space-2);
}
.media-results.touch {
  --card-width: 124px;
  --pad-x: 12px;
  padding: 10px var(--pad-x) 14px;
}
.results-title {
  margin: 0 0 var(--space-3);
  font-size: var(--text-2xl);
  letter-spacing: -0.03em;
}
.section + .section {
  margin-top: var(--space-7);
}
.touch .section + .section {
  margin-top: var(--space-4);
}
.section-head {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-height: 32px;
  margin-bottom: var(--space-3);
}
h3 {
  flex: 1;
  min-width: 0;
  margin: 0;
  font-size: var(--text-lg);
  font-weight: 700;
  letter-spacing: -0.01em;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.touch h3 {
  font-size: 15px;
}
.touch .section-head {
  margin-bottom: var(--space-2);
}
button {
  color: inherit;
  font: inherit;
  border: 1px solid transparent;
  background: transparent;
  cursor: pointer;
  touch-action: pan-y;
  text-align: left;
}
button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.shelf-nav {
  display: flex;
  gap: var(--space-1);
  flex: none;
}
.shelf-nav button {
  width: 32px;
  height: 32px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: var(--surface);
  color: var(--text);
  transition:
    background var(--duration-fast) var(--ease-standard),
    opacity var(--duration-fast) var(--ease-standard);
}
.shelf-nav button:hover:not(:disabled) {
  background: var(--surface-hover);
}
.shelf-nav button:disabled {
  opacity: 0.3;
  cursor: default;
}
.rows {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 340px), 1fr));
  gap: 2px var(--space-5);
  margin-inline: calc(-1 * var(--space-3));
}
.touch .rows {
  grid-template-columns: minmax(0, 1fr);
}
.row {
  height: 60px;
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--space-4);
  min-width: 0;
  padding: 0 var(--space-3);
  border-radius: var(--radius-md);
  transition: background var(--duration-fast) var(--ease-standard);
}
.row:hover {
  background: var(--surface-hover);
}
.thumb,
.cover {
  display: grid;
  place-items: center;
  overflow: hidden;
  background: var(--surface-strong);
  color: var(--text-faint);
}
.thumb {
  position: relative;
  width: 44px;
  height: 44px;
  border-radius: var(--radius-sm);
}
.thumb img,
.cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.row-play {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  background: #0000008c;
  color: #fff;
  font-size: 26px;
  opacity: 0;
  transition: opacity var(--duration-fast) var(--ease-standard);
}
.row:hover .row-play,
.row:focus-visible .row-play {
  opacity: 1;
}
.copy {
  display: grid;
  gap: 2px;
  min-width: 0;
}
.copy > *,
.card strong,
.card > span:last-child {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.copy strong {
  font-weight: 600;
}
.copy span,
.card > span:last-child {
  color: var(--text-muted);
  font-size: var(--text-sm);
}
.meta {
  color: var(--text-faint);
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
}
/* Horizontal shelf: bleeds to the page edges (so cards scroll out under the gutter rather than being cut
   mid-gutter), no visible scrollbar, edge fades while there is more that way. */
.shelf {
  --fade: 48px;
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: var(--card-width);
  gap: var(--space-4);
  /* Cards have inner padding: pull them out by it so artwork lines up with the section title. */
  margin-inline: calc(-1 * var(--pad-x));
  padding: 2px calc(var(--pad-x) - var(--space-3)) var(--space-2);
  scroll-padding-inline: calc(var(--pad-x) - var(--space-3));
  overflow-x: auto;
  overflow-y: hidden;
  overscroll-behavior-x: contain;
  scroll-snap-type: x proximity;
  scrollbar-width: none;
  touch-action: pan-x pan-y;
}
.shelf::-webkit-scrollbar {
  display: none;
}
.shelf.more-forward {
  mask-image: linear-gradient(to right, #000 calc(100% - var(--fade)), transparent);
}
.shelf.more-back {
  mask-image: linear-gradient(to right, transparent, #000 var(--fade));
}
.shelf.more-back.more-forward {
  mask-image: linear-gradient(to right, transparent, #000 var(--fade), #000 calc(100% - var(--fade)), transparent);
}
.touch .shelf {
  --fade: 24px;
  gap: 4px;
  padding-inline: calc(var(--pad-x) - 6px);
  scroll-padding-inline: calc(var(--pad-x) - 6px);
}
.card {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
  padding: var(--space-3);
  border-radius: var(--radius-lg);
  align-content: start;
  scroll-snap-align: start;
  touch-action: pan-x pan-y;
  transition: background var(--duration-fast) var(--ease-standard);
}
.card:hover {
  background: var(--surface);
}
.card strong {
  margin-top: var(--space-2);
  font-weight: 650;
}
.cover {
  position: relative;
  width: 100%;
  aspect-ratio: 1;
  border-radius: var(--radius-sm);
  box-shadow: var(--shadow-md);
}
.cover > .material-symbols-outlined:not(.card-play) {
  font-size: 40px;
}
.artist .cover {
  border-radius: 50%;
}
.artist strong,
.artist > span:last-child {
  text-align: center;
}
.card-play {
  position: absolute;
  right: 8px;
  bottom: 8px;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  background: var(--accent);
  color: var(--accent-ink);
  font-size: 28px;
  box-shadow: var(--shadow-md);
  opacity: 0;
  transform: translateY(6px);
  transition:
    opacity var(--duration-fast) var(--ease-standard),
    transform var(--duration-normal) var(--ease-emphasized);
}
.card:hover .card-play,
.card:focus-visible .card-play {
  opacity: 1;
  transform: none;
}
.touch .card {
  padding: 6px;
}
.touch .card-play {
  opacity: 0.92;
  transform: none;
  width: 34px;
  height: 34px;
  font-size: 22px;
}
.empty {
  min-height: 280px;
}
.touch .empty {
  min-height: 160px;
}
.placeholder {
  display: grid;
  gap: var(--space-7);
  overflow: hidden;
}
.placeholder-section {
  display: grid;
  gap: var(--space-4);
  min-width: 0;
}
.skeleton.heading {
  width: 180px;
  height: 20px;
}
.placeholder-row {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: var(--card-width);
  gap: var(--space-4);
  overflow: hidden;
  mask-image: linear-gradient(to right, #000 70%, transparent);
}
.placeholder-card {
  display: grid;
  gap: var(--space-3);
  padding: var(--space-3);
}
.cover-sk {
  aspect-ratio: 1;
  border-radius: var(--radius-sm);
}
.skeleton.line {
  width: 70%;
  height: 12px;
}
</style>
