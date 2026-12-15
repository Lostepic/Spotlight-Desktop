<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import type { MediaItem, MediaItemKind, MediaSection } from "~shared/playback";
import { formatDuration } from "~shared/small-display";
import { installDragScroll } from "../drag-scroll";

// Renders provider browse/search data (Connect mode). Track lists become rows, everything else
// becomes horizontally scrolling shelves of cards. Touch sizes stay at least 44px.

defineProps<{
  title?: string;
  sections: MediaSection[];
  loading?: boolean;
  /** Shown when there are no sections and nothing is loading. */
  emptyText?: string;
  /** Small Display touch layout: single-column rows and smaller cards. */
  touch?: boolean;
}>();
const emit = defineEmits<{ play: [item: MediaItem] }>();
const root = ref<HTMLElement>(null);
const failed = ref(new Set<string>());
let removeDrag: (() => void) | undefined;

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

onMounted(() => {
  removeDrag = installDragScroll(root.value, (event, axis) => {
    const target = event.target instanceof Element ? event.target : null;
    if (axis === "x") return (target?.closest(".shelf") as HTMLElement | null) ?? null;
    return root.value;
  });
});
onBeforeUnmount(() => removeDrag?.());
defineExpose({ scrollToTop: () => root.value?.scrollTo({ top: 0 }) });
</script>

<template>
  <div ref="root" class="media-results" :class="{ touch }" :aria-busy="loading ? 'true' : 'false'">
    <h2 v-if="title" class="results-title">{{ title }}</h2>
    <div v-if="loading && !sections.length" class="placeholder" aria-label="Loading">
      <span v-for="n in 6" :key="n" class="skeleton"></span>
    </div>
    <p v-else-if="!sections.length" class="empty">
      <span class="material-symbols-outlined" aria-hidden="true">search_off</span>{{ emptyText ?? "Nothing to show yet." }}
    </p>
    <section v-for="section in sections" :key="section.title" class="section" :aria-label="section.title">
      <h3>{{ section.title }}</h3>
      <div v-if="isTrackList(section)" class="rows">
        <button v-for="item in section.items" :key="item.uri" class="row" :aria-label="label(item)" @click="emit('play', item)">
          <span class="thumb"
            ><img
              v-if="artwork(item)"
              :src="artwork(item)"
              loading="lazy"
              alt=""
              referrerpolicy="no-referrer"
              draggable="false"
              @error="markFailed(item.artworkUrl)"
            /><span v-else aria-hidden="true" class="material-symbols-outlined">{{ kindIcons[item.kind] }}</span></span
          >
          <span class="copy"
            ><strong>{{ item.title }}</strong
            ><span>{{ item.subtitle }}</span></span
          >
          <span class="meta">{{ formatDuration(item.durationMs ?? 0) }}</span>
          <span class="material-symbols-outlined play-icon" aria-hidden="true">play_arrow</span>
        </button>
      </div>
      <div v-else class="shelf">
        <button v-for="item in section.items" :key="item.uri" class="card" :class="item.kind" :aria-label="label(item)" @click="emit('play', item)">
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
  height: 100%;
  overflow: auto;
  overscroll-behavior: contain;
  padding: 16px clamp(16px, 3vw, 32px) 24px;
  color: var(--text);
  scrollbar-color: var(--border-strong) transparent;
  touch-action: pan-y;
  user-select: none;
}
.media-results.touch {
  padding: 10px 12px 14px;
}
.results-title {
  margin: 0 0 8px;
  font-size: clamp(22px, 3vw, 32px);
  letter-spacing: -0.03em;
}
.section {
  margin-top: 18px;
}
.touch .section {
  margin-top: 10px;
}
h3 {
  margin: 0 0 10px;
  font-size: 17px;
  font-weight: 650;
  letter-spacing: -0.01em;
}
.touch h3 {
  font-size: 15px;
  margin-bottom: 6px;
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
.rows {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 320px), 1fr));
  gap: 4px 12px;
}
.touch .rows {
  grid-template-columns: minmax(0, 1fr);
}
.row {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 56px;
  padding: 6px 8px;
  border-radius: 10px;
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
  width: 44px;
  height: 44px;
  flex: none;
  border-radius: 6px;
}
.thumb img,
.cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.copy {
  display: grid;
  gap: 2px;
  min-width: 0;
  flex: 1;
}
.copy > *,
.card strong,
.card > span:last-child {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.copy span,
.card > span:last-child {
  color: var(--text-muted);
  font-size: 12.5px;
}
.meta {
  color: var(--text-faint);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.play-icon {
  color: var(--accent);
  opacity: 0;
  transition: opacity 0.15s ease;
}
.row:hover .play-icon,
.row:focus-visible .play-icon {
  opacity: 1;
}
.shelf {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: 164px;
  gap: 14px;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  padding-bottom: 8px;
  scrollbar-width: thin;
  scrollbar-color: var(--border-strong) transparent;
  touch-action: pan-x pan-y;
}
.touch .shelf {
  grid-auto-columns: 124px;
  gap: 10px;
}
.card {
  display: grid;
  gap: 4px;
  min-width: 0;
  padding: 8px;
  border-radius: 12px;
  align-content: start;
  touch-action: pan-x pan-y;
}
.card:hover {
  background: var(--surface);
}
.cover {
  position: relative;
  width: 100%;
  aspect-ratio: 1;
  border-radius: 8px;
  margin-bottom: 4px;
  box-shadow: 0 8px 22px #0000004d;
}
.cover > .material-symbols-outlined:not(.card-play) {
  font-size: 40px;
}
.artist .cover {
  border-radius: 50%;
}
.card-play {
  position: absolute;
  right: 8px;
  bottom: 8px;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  background: var(--accent);
  color: var(--accent-ink);
  font-size: 26px;
  opacity: 0;
  transform: translateY(6px);
  transition:
    opacity 0.15s ease,
    transform 0.15s ease;
}
.card:hover .card-play,
.card:focus-visible .card-play {
  opacity: 1;
  transform: none;
}
.touch .card-play {
  opacity: 0.92;
  transform: none;
  width: 34px;
  height: 34px;
  font-size: 22px;
}
.empty {
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--text-muted);
}
.placeholder {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
  gap: 14px;
  margin-top: 16px;
}
.skeleton {
  aspect-ratio: 1;
  border-radius: 10px;
  background: linear-gradient(100deg, var(--surface) 30%, var(--surface-strong) 50%, var(--surface) 70%);
  background-size: 300% 100%;
  animation: shimmer 1.4s ease-in-out infinite;
}
@keyframes shimmer {
  from {
    background-position: 100% 0;
  }
  to {
    background-position: 0 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .skeleton {
    animation: none;
  }
}
</style>
