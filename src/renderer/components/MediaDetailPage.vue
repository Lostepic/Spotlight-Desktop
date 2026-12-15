<script setup lang="ts">
import { computed, ref } from "vue";
import type { MediaItem } from "~shared/playback";
import type { MediaDetail } from "~shared/small-display";
import { UiScrollArea } from "./ui";
import MediaResults from "./MediaResults.vue";
import ItemMenu from "./ItemMenu.vue";
import { ensureSaved, isSavable, libraryAvailable, savedState, setSaved } from "./library-state";
import { notify } from "./notify";

// An album, playlist, artist or Liked Songs page: header with Play, then the tracks (or an artist's albums).
// Tracks play from the clicked song inside this album or playlist. Back returns to where you came from.

const props = defineProps<{
  item: MediaItem;
  detail: MediaDetail | null;
  loading: boolean;
  loadingMore: boolean;
  failed: boolean;
}>();
const emit = defineEmits<{ back: []; play: [item: MediaItem]; playTrack: [track: MediaItem]; open: [item: MediaItem]; more: [] }>();

const kindLabel = computed(() => {
  const kind = props.detail?.kind ?? props.item.kind;
  if (kind === "collection") return "Playlist";
  return { album: "Album", playlist: "Playlist", artist: "Artist" }[kind as "album" | "playlist" | "artist"] ?? "Collection";
});
const sections = computed(() => {
  const tracks = props.detail?.tracks ?? [];
  if (!tracks.length) return [];
  return [{ title: props.detail?.kind === "artist" ? "Albums and singles" : "Songs", items: tracks }];
});
const summary = computed(() => {
  const total = props.detail?.total ?? props.detail?.tracks.length ?? 0;
  if (!total) return "";
  const noun = props.detail?.kind === "artist" ? "release" : "song";
  return `${total} ${noun}${total === 1 ? "" : "s"}`;
});
const emptyText = computed(() => {
  if (props.detail?.message) return props.detail.message;
  if (props.failed) return "The song list could not be loaded. Play still works.";
  return "There is nothing to list here.";
});
const artwork = computed(() => {
  const url = props.detail?.artworkUrl || props.item.artworkUrl;
  return url && /^https:\/\//.test(url) ? url : "";
});
const failedArtwork = ref("");
const canSave = computed(() => isSavable(props.item.uri) && libraryAvailable.value !== false);
const saved = computed(() => savedState.value[props.item.uri] === true);
const menuOpen = ref(false);
const moreButton = ref<HTMLButtonElement | null>(null);
if (isSavable(props.item.uri)) void ensureSaved([props.item.uri]);

async function toggleSaved() {
  const next = !saved.value;
  const result = await setSaved(props.item.uri, next);
  notify(
    result.ok ? (next ? "Saved to Your Library." : "Removed from Your Library.") : (result.message ?? "That did not work. Try again."),
    result.ok ? "info" : "error"
  );
}
function playFromList(item: MediaItem) {
  if (item.kind === "track" || item.kind === "episode") emit("playTrack", item);
  else emit("play", item);
}
</script>

<template>
  <UiScrollArea as="section" class="detail" :aria-label="`${kindLabel}: ${item.title}`">
    <header class="sticky-header translucent head">
      <div class="head-inner">
        <button class="back" aria-label="Back" title="Back (Alt+Left)" @click="emit('back')">
          <span class="material-symbols-outlined" aria-hidden="true">arrow_back</span>
        </button>
        <span class="head-title">{{ kindLabel }}</span>
      </div>
    </header>
    <div class="body">
      <div class="hero">
        <div class="art" :class="{ round: (detail?.kind ?? item.kind) === 'artist' }">
          <img
            v-if="artwork && failedArtwork !== artwork"
            :src="artwork"
            alt=""
            referrerpolicy="no-referrer"
            draggable="false"
            @error="failedArtwork = artwork"
          />
          <span v-else class="material-symbols-outlined" aria-hidden="true">{{
            item.kind === "artist" ? "person" : item.kind === "album" ? "album" : "queue_music"
          }}</span>
        </div>
        <div class="info">
          <p class="kind">{{ kindLabel }}</p>
          <h1 tabindex="-1" data-page-heading>{{ detail?.title || item.title }}</h1>
          <p v-if="detail?.subtitle || item.subtitle" class="subtitle">{{ detail?.subtitle || item.subtitle }}</p>
          <p v-if="summary" class="summary">{{ summary }}</p>
          <div class="actions">
            <button class="btn primary play" @click="emit('play', item)">
              <span class="material-symbols-outlined filled" aria-hidden="true">play_arrow</span>Play
            </button>
            <button
              v-if="canSave"
              class="round"
              :class="{ on: saved }"
              :aria-label="saved ? 'Remove from Your Library' : 'Save to Your Library'"
              :title="saved ? 'Remove from Your Library' : 'Save to Your Library'"
              :aria-pressed="saved"
              @click="toggleSaved"
            >
              <span class="material-symbols-outlined" aria-hidden="true">favorite</span>
            </button>
            <button
              ref="moreButton"
              class="round"
              aria-label="More actions"
              title="More actions"
              aria-haspopup="menu"
              :aria-expanded="menuOpen"
              @click="menuOpen = !menuOpen"
            >
              <span class="material-symbols-outlined" aria-hidden="true">more_horiz</span>
            </button>
          </div>
        </div>
      </div>
      <MediaResults
        class="list"
        inline
        :numbered="(detail?.kind ?? item.kind) === 'album'"
        :sections="sections"
        :loading="loading"
        empty-icon="queue_music"
        :empty-title="failed || detail?.message ? 'Nothing to show' : 'Nothing here yet'"
        :empty-text="emptyText"
        @play="playFromList"
        @open="emit('open', $event)"
      />
      <div v-if="detail?.nextOffset != null" class="more">
        <button class="btn" :disabled="loadingMore" @click="emit('more')">
          <span class="material-symbols-outlined" :class="{ spin: loadingMore }" aria-hidden="true">{{
            loadingMore ? "progress_activity" : "expand_more"
          }}</span>{{ loadingMore ? "Loading…" : "Show more" }}
        </button>
      </div>
    </div>
    <ItemMenu v-model:open="menuOpen" :anchor="moreButton" :item="item" :return-focus="moreButton" @play="emit('play', $event)" />
  </UiScrollArea>
</template>

<style scoped>
.detail {
  scroll-padding-top: 64px;
  background: linear-gradient(180deg, color-mix(in srgb, var(--wash) 70%, var(--bg)) 0%, var(--bg) 420px);
  background-attachment: local;
  color: var(--text);
}
.head {
  background: color-mix(in srgb, color-mix(in srgb, var(--wash) 70%, var(--bg)) 84%, transparent);
}
.head-inner,
.body {
  width: 100%;
  max-width: var(--content-max);
  margin-inline: auto;
  padding-inline: var(--gutter);
}
.head-inner {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-height: 56px;
  padding-block: var(--space-3);
}
.head-title {
  color: var(--text-muted);
  font-size: var(--text-sm);
  font-weight: var(--weight-semibold);
}
.back,
.round {
  flex: none;
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border: 1px solid var(--border-strong);
  border-radius: 50%;
  background: var(--surface);
  color: var(--text);
  cursor: pointer;
  transition: background var(--duration-fast) var(--ease-standard);
}
.back:hover,
.round:hover {
  background: var(--surface-hover);
}
.round.on {
  color: var(--accent);
}
.round.on .material-symbols-outlined {
  font-variation-settings: "FILL" 1;
}
.hero {
  display: flex;
  align-items: flex-end;
  gap: var(--space-7);
  padding-block: var(--space-4) var(--space-6);
}
.art {
  flex: none;
  display: grid;
  place-items: center;
  width: clamp(120px, 18vw, 232px);
  aspect-ratio: 1;
  overflow: hidden;
  border-radius: var(--radius-md);
  background: var(--surface-strong);
  color: var(--text-faint);
  box-shadow: var(--shadow-lg);
}
.art.round {
  border-radius: 50%;
}
.art img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.art .material-symbols-outlined {
  font-size: 56px;
}
.info {
  min-width: 0;
  display: grid;
  gap: var(--space-2);
}
.kind {
  margin: 0;
  color: var(--text-muted);
  font-size: var(--text-xs);
  font-weight: var(--weight-semibold);
  letter-spacing: 0.1em;
  text-transform: uppercase;
}
h1 {
  margin: 0;
  font-size: var(--text-display);
  line-height: 1.05;
  letter-spacing: -0.03em;
  font-weight: 800;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  line-clamp: 3;
  overflow: hidden;
  outline: none;
}
.subtitle,
.summary {
  margin: 0;
  color: var(--text-muted);
  font-size: var(--text-md);
}
.summary {
  font-size: var(--text-sm);
  color: var(--text-faint);
}
.actions {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  margin-top: var(--space-4);
}
.play {
  min-height: 44px;
  padding-inline: var(--space-6);
  font-size: var(--text-md);
}
.play .material-symbols-outlined {
  font-size: 24px;
}
.list {
  padding-inline: 0;
}
.more {
  display: flex;
  justify-content: center;
  padding: var(--space-4) 0 var(--space-7);
}
@media (max-width: 760px) {
  .hero {
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-5);
  }
}
@media (forced-colors: active) {
  .back,
  .round {
    border: 1px solid ButtonText;
    color: ButtonText;
  }
  .art {
    border: 1px solid CanvasText;
  }
}
</style>
