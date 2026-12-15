<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { MediaItem, MediaItemKind, MediaSection } from "~shared/playback";
import { formatDuration, opensDetailPage } from "~shared/small-display";
import { installDragScroll } from "../drag-scroll";
import ItemMenu from "./ItemMenu.vue";
import { ensureSaved, isSavable, libraryAvailable, savedState, setSaved } from "./library-state";
import { notify } from "./notify";
import { rovingKeydown } from "./roving";

// Renders provider browse/search data. Track lists become a responsive grid of fixed-height rows; everything else
// becomes horizontal shelves of cards. Shelves hide their scrollbar, fade at the edge that has more, and (on the
// desktop) get previous/next buttons beside the section title. With `inline` the parent scrolls (main window:
// one scroll area per page); otherwise this component is its own scroll area (Small Display). Touch sizes stay
// at least 44 px.
// Every row and card has an actions menu (right click, the Menu key or Shift+F10, the More button): play, open,
// add to queue, save, add to playlist, copy link, open in Spotify. Songs and albums show a heart once the library
// can be checked. Arrow keys, J/K, Home and End move between rows and cards. Albums, playlists and artists open
// their page when clicked (their play button plays them); everything else plays.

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
  /** Track rows show their position (trackNumber, else the row number) instead of artwork: album and playlist pages. */
  numbered?: boolean;
}>();
const emit = defineEmits<{ play: [item: MediaItem]; open: [item: MediaItem] }>();
const hearts = libraryAvailable;
const menuOpen = ref(false);
const menuItem = ref<MediaItem | null>(null);
const menuAnchor = ref<HTMLElement | null>(null);
const menuReturn = ref<HTMLElement | null>(null);
const pointAnchor = ref<HTMLElement | null>(null);
const pointAt = ref({ x: 0, y: 0 });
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

/** Albums, playlists and artists have a page; their cards open it. */
const opens = (item: MediaItem) => item.kind === "artist" || opensDetailPage(item.uri);
function activate(item: MediaItem) {
  if (opens(item)) emit("open", item);
  else emit("play", item);
}
function showMenu(item: MediaItem, anchor: HTMLElement, returnTo: HTMLElement | null) {
  menuItem.value = item;
  menuAnchor.value = anchor;
  menuReturn.value = returnTo;
  menuOpen.value = true;
}
function contextMenu(event: MouseEvent, item: MediaItem) {
  const row = (event.currentTarget as HTMLElement).querySelector<HTMLElement>("[data-roving-item]");
  pointAt.value = { x: event.clientX, y: event.clientY };
  void nextTick(() => pointAnchor.value && showMenu(item, pointAnchor.value, row));
}
function moreMenu(event: MouseEvent, item: MediaItem) {
  const button = event.currentTarget as HTMLElement;
  showMenu(item, button, button.parentElement?.querySelector<HTMLElement>("[data-roving-item]") ?? button);
}
function itemKeydown(event: KeyboardEvent, item: MediaItem) {
  if (event.key !== "ContextMenu" && !(event.key === "F10" && event.shiftKey)) return;
  event.preventDefault();
  const element = event.currentTarget as HTMLElement;
  const rect = element.getBoundingClientRect();
  pointAt.value = { x: rect.left + Math.min(rect.width / 2, 120), y: rect.bottom - 8 };
  void nextTick(() => pointAnchor.value && showMenu(item, pointAnchor.value, element));
}
async function toggleSaved(item: MediaItem) {
  const next = savedState.value[item.uri] !== true;
  const result = await setSaved(item.uri, next);
  const place = item.kind === "track" || item.kind === "episode" ? "Liked Songs" : "Your Library";
  notify(
    result.ok ? (next ? `Saved to ${place}.` : `Removed from ${place}.`) : (result.message ?? "That did not work. Try again."),
    result.ok ? "info" : "error"
  );
}
const savedLabel = (item: MediaItem) => (savedState.value[item.uri] ? `Remove ${item.title} from your library` : `Save ${item.title} to your library`);
const rowNumber = (item: MediaItem, index: number) => item.trackNumber ?? index + 1;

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
  sections => {
    void nextTick(measureAll);
    const uris = sections.flatMap(section => section.items.map(item => item.uri).filter(isSavable));
    if (uris.length) void ensureSaved(uris.slice(0, 160));
  },
  { immediate: true }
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
  <div ref="root" class="media-results" :class="{ touch, inline }" :aria-busy="loading ? 'true' : 'false'" @keydown="rovingKeydown">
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
      <div v-if="isTrackList(section)" class="rows" data-roving="y">
        <div v-for="(item, rowIndex) in section.items" :key="item.uri" class="row" @contextmenu.prevent="contextMenu($event, item)">
          <button
            class="row-main"
            data-roving-item
            :aria-label="label(item)"
            :title="`${item.title} · ${item.subtitle}`"
            @click="emit('play', item)"
            @keydown="itemKeydown($event, item)"
          >
            <span v-if="numbered" class="num tabular" aria-hidden="true"
              ><span class="num-text">{{ rowNumber(item, rowIndex) }}</span
              ><span class="material-symbols-outlined filled row-play" aria-hidden="true">play_arrow</span></span
            >
            <span v-else class="thumb"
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
          </button>
          <button
            v-if="!touch && hearts !== false && isSavable(item.uri)"
            class="row-btn heart"
            :class="{ on: savedState[item.uri] }"
            tabindex="-1"
            :aria-label="savedLabel(item)"
            :title="savedState[item.uri] ? 'Remove from your library' : 'Save to your library'"
            :aria-pressed="savedState[item.uri] === true"
            @click.stop="toggleSaved(item)"
          >
            <span class="material-symbols-outlined" aria-hidden="true">favorite</span>
          </button>
          <span class="meta">{{ formatDuration(item.durationMs ?? 0) }}</span>
          <button
            v-if="!touch"
            class="row-btn more"
            tabindex="-1"
            :aria-label="`More actions for ${item.title}`"
            title="More actions"
            aria-haspopup="menu"
            @click.stop="moreMenu($event, item)"
          >
            <span class="material-symbols-outlined" aria-hidden="true">more_horiz</span>
          </button>
        </div>
      </div>
      <div
        v-else
        class="shelf"
        :class="{ 'more-back': shelfEdges[sectionKey(section, index)]?.[0], 'more-forward': shelfEdges[sectionKey(section, index)]?.[1] }"
        :data-shelf="sectionKey(section, index)"
        data-ui-allow-overflow
        data-roving="x"
        @scroll.passive="measureShelf($event.currentTarget as HTMLElement)"
      >
        <div v-for="item in section.items" :key="item.uri" class="card-wrap" :class="item.kind" @contextmenu.prevent="contextMenu($event, item)">
          <!-- The artwork is a mouse convenience (click = the title's action); keyboard users have the title button. -->
          <div class="cover" @click="activate(item)">
            <img
              v-if="artwork(item)"
              :src="artwork(item)"
              loading="lazy"
              alt=""
              referrerpolicy="no-referrer"
              draggable="false"
              @error="markFailed(item.artworkUrl)"
            />
            <span v-else aria-hidden="true" class="material-symbols-outlined">{{ kindIcons[item.kind] }}</span>
            <button class="card-play" tabindex="-1" :aria-label="label(item)" title="Play" @click.stop="emit('play', item)">
              <span class="material-symbols-outlined filled" aria-hidden="true">play_arrow</span>
            </button>
            <button
              v-if="!touch"
              class="card-more"
              tabindex="-1"
              :aria-label="`More actions for ${item.title}`"
              title="More actions"
              aria-haspopup="menu"
              @click.stop="moreMenu($event, item)"
            >
              <span class="material-symbols-outlined" aria-hidden="true">more_horiz</span>
            </button>
          </div>
          <button
            class="card"
            data-roving-item
            :aria-label="opens(item) ? `Open ${kindLabels[item.kind].toLowerCase()}: ${item.title}${item.subtitle ? ', ' + item.subtitle : ''}` : label(item)"
            :title="item.subtitle ? `${item.title} · ${item.subtitle}` : item.title"
            @click="activate(item)"
            @keydown="itemKeydown($event, item)"
          >
            <strong>{{ item.title }}</strong>
            <span>{{ item.subtitle || kindLabels[item.kind] }}</span>
          </button>
        </div>
      </div>
    </section>
    <span ref="pointAnchor" class="point-anchor" :style="{ left: pointAt.x + 'px', top: pointAt.y + 'px' }" aria-hidden="true"></span>
    <ItemMenu
      v-model:open="menuOpen"
      :anchor="menuAnchor"
      :item="menuItem"
      :can-open="!!menuItem && opens(menuItem)"
      :return-focus="menuReturn"
      :touch="touch"
      @play="emit('play', $event)"
      @open="emit('open', $event)"
    />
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
  grid-template-columns: minmax(0, 1fr) auto auto auto;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  padding: 0 var(--space-2) 0 0;
  border-radius: var(--radius-md);
  transition: background var(--duration-fast) var(--ease-standard);
}
.row:hover,
.row:focus-within {
  background: var(--surface-hover);
}
/* The main button holds the artwork (or number) and the text; the heart and More button sit beside it. */
.row-main {
  height: 100%;
  min-width: 0;
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr);
  align-items: center;
  gap: var(--space-4);
  padding: 0 var(--space-3);
  border-radius: var(--radius-md);
}
.row-main:focus-visible {
  outline-offset: -2px;
}
.touch .row {
  grid-template-columns: minmax(0, 1fr) auto;
  padding-right: var(--space-3);
}
.row-btn {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  color: var(--text-muted);
}
.row-btn .material-symbols-outlined {
  font-size: 20px;
}
.row-btn:hover {
  background: var(--surface-strong);
  color: var(--text);
}
/* Hearts and More stay out of the way until the row is hovered or focused; a saved heart always shows. */
.row-btn.more,
.row-btn.heart:not(.on) {
  opacity: 0;
}
.row:hover .row-btn,
.row:focus-within .row-btn {
  opacity: 1;
}
.row-btn.heart.on {
  color: var(--accent);
}
.row-btn.heart.on .material-symbols-outlined {
  font-variation-settings: "FILL" 1;
}
.num {
  position: relative;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  color: var(--text-faint);
  font-size: var(--text-sm);
}
.num .row-play {
  background: transparent;
  color: var(--text);
  font-size: 24px;
}
.row:hover .num-text,
.row-main:focus-visible .num-text {
  opacity: 0;
}
.point-anchor {
  position: fixed;
  width: 1px;
  height: 1px;
  pointer-events: none;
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
.row-main:focus-visible .row-play {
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
.card-wrap {
  display: grid;
  align-content: start;
  gap: var(--space-1);
  min-width: 0;
  padding: var(--space-3);
  border-radius: var(--radius-lg);
  scroll-snap-align: start;
  touch-action: pan-x pan-y;
  transition: background var(--duration-fast) var(--ease-standard);
}
.card-wrap:hover,
.card-wrap:focus-within {
  background: var(--surface);
}
.card {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
  padding: var(--space-2) 0 0;
  border: 0;
  border-radius: var(--radius-sm);
  touch-action: pan-x pan-y;
}
.card-more {
  position: absolute;
  top: var(--space-3);
  right: var(--space-3);
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: #0000008c;
  color: #fff;
  opacity: 0;
}
.card-more .material-symbols-outlined {
  font-size: 20px;
}
.card-wrap:hover .card-more,
.card-wrap:focus-within .card-more {
  opacity: 1;
}
.card strong {
  font-weight: 650;
}
.cover {
  position: relative;
  cursor: pointer;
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
.artist .card > span:last-child {
  text-align: center;
}
.card-play {
  position: absolute;
  right: 8px;
  bottom: 8px;
  display: grid;
  place-items: center;
  border: 0;
  padding: 0;
  width: 44px;
  height: 44px;
  border-radius: 50%;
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
.card-play .material-symbols-outlined {
  font-size: inherit;
}
.card-wrap:hover .card-play,
.card-wrap:focus-within .card-play,
.card-play:focus-visible {
  opacity: 1;
  transform: none;
}
.touch .card-wrap {
  padding: 6px;
}
.touch .card-play {
  opacity: 0.92;
  transform: none;
  right: 4px;
  bottom: 4px;
  width: 40px;
  height: 40px;
  font-size: 24px;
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
