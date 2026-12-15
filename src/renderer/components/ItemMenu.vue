<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from "vue";
import type { MediaItem, MediaItemKind } from "~shared/playback";
import { UiMenu, UiMenuItem } from "./ui";
import { ensureSaved, isSavable, libraryAvailable, savedState, setSaved } from "./library-state";
import { notify } from "./notify";

// The actions menu of a song, album, playlist, artist or podcast row or card: opened with a right click, the
// Menu key or Shift+F10, and the "More" button. Add to queue, Like and Add to playlist work through the provider
// (Premium); Copy link and Open in Spotify use the main process, which only handles Spotify URIs.
// "Add to playlist" swaps the menu for the list of playlists you can add to.

const props = withDefaults(
  defineProps<{
    anchor: HTMLElement | null | undefined;
    item: MediaItem | null;
    /** The menu is for a row of the queue: wording and entries follow what Spotify's queue can do. */
    queue?: boolean;
    /** The row's page can be opened in the app (albums, playlists, artists). */
    canOpen?: boolean;
    /** Where focus goes when the menu closes (the row that opened it). */
    returnFocus?: HTMLElement | null;
    touch?: boolean;
    /** Wording for queue rows: this song already played. */
    played?: boolean;
  }>(),
  { queue: false, canOpen: false, returnFocus: null, touch: false, played: false }
);
const open = defineModel<boolean>("open", { required: true });
const emit = defineEmits<{ play: [item: MediaItem]; open: [item: MediaItem] }>();

const playback = window.spotlight.playback;
const mode = ref<"main" | "playlists">("main");
const playlists = shallowRef<MediaItem[]>([]);
const playlistsState = ref<"idle" | "loading" | "empty" | "error">("idle");
const playlistsMessage = ref("");
const menu = ref<InstanceType<typeof UiMenu> | null>(null);

const kindLabels: Record<MediaItemKind, string> = {
  track: "song",
  episode: "episode",
  album: "album",
  playlist: "playlist",
  artist: "artist",
  show: "podcast"
};
const kind = computed(() => props.item?.kind ?? "track");
const noun = computed(() => kindLabels[kind.value]);
const canQueue = computed(() => kind.value === "track" || kind.value === "episode");
const canSave = computed(() => !!props.item && isSavable(props.item.uri) && libraryAvailable.value !== false);
const canAddToPlaylist = computed(() => kind.value === "track" || kind.value === "episode" || kind.value === "album");
const saved = computed(() => (props.item ? savedState.value[props.item.uri] === true : false));
const saveLabel = computed(() => {
  const library = kind.value === "track" || kind.value === "episode" ? "Liked Songs" : "Your Library";
  return saved.value ? `Remove from ${library}` : `Save to ${library}`;
});
const queueLabel = computed(() => {
  if (!props.queue) return "Add to queue";
  return props.played ? "Add to queue again" : "Play this next";
});
const queueHint = computed(() => (props.queue ? (props.played ? "end of queue" : "after queued songs") : undefined));

watch(open, async value => {
  if (value) {
    mode.value = "main";
    if (props.item) void ensureSaved([props.item.uri]);
    return;
  }
  // The menu is gone: send focus back to the row (UiPopover can only return it to the anchor).
  await nextTick();
  if (props.returnFocus?.isConnected) props.returnFocus.focus({ preventScroll: true });
});

async function showPlaylists() {
  mode.value = "playlists";
  playlistsState.value = "loading";
  playlists.value = [];
  await nextTick();
  menu.value?.focusFirst();
  try {
    const result = await window.spotlight.playlists.listWritable();
    if (mode.value !== "playlists") return;
    if (!result || !("value" in result)) {
      playlistsState.value = "error";
      playlistsMessage.value = result && "message" in result ? result.message : "Your playlists are not available.";
    } else {
      playlists.value = result.value;
      playlistsState.value = result.value.length ? "idle" : "empty";
    }
  } catch {
    playlistsState.value = "error";
    playlistsMessage.value = "Your playlists could not be loaded.";
  }
  await nextTick();
  menu.value?.focusFirst();
}

async function addToQueue() {
  const item = props.item;
  if (!item) return;
  const result = await playback.executeChecked({ type: "addToQueue", uri: item.uri });
  notify(result.ok ? `Added “${item.title}” to the queue.` : (result.message ?? "That did not work. Try again."), result.ok ? "info" : "error");
}
async function toggleSaved() {
  const item = props.item;
  if (!item) return;
  const next = !saved.value;
  const result = await setSaved(item.uri, next);
  const place = item.kind === "track" || item.kind === "episode" ? "Liked Songs" : "Your Library";
  notify(
    result.ok ? (next ? `Saved to ${place}.` : `Removed from ${place}.`) : (result.message ?? "That did not work. Try again."),
    result.ok ? "info" : "error"
  );
}
async function addToPlaylist(playlist: MediaItem) {
  const item = props.item;
  if (!item) return;
  open.value = false;
  const result = await window.spotlight.playlists.addUri(playlist.uri, item.uri);
  if ("value" in result) notify(`Added to ${playlist.title}.`);
  else notify(result.message, "error");
}
async function copyLink() {
  if (!props.item) return;
  notify((await window.spotlight.links.copy(props.item.uri)) ? "Link copied." : "The link could not be copied.", "info");
}
async function openInSpotify() {
  if (props.item) await window.spotlight.links.openInSpotify(props.item.uri);
}
</script>

<template>
  <UiMenu
    ref="menu"
    v-model:open="open"
    :anchor="anchor"
    :label="item ? `Actions for ${item.title}` : 'Actions'"
    placement="bottom-start"
    :class="{ 'touch-menu': touch }"
  >
    <template v-if="item && mode === 'main'">
      <UiMenuItem icon="play_arrow" @click="emit('play', item)">{{ queue ? "Play now" : "Play" }}</UiMenuItem>
      <UiMenuItem v-if="canOpen" icon="open_in_new" @click="emit('open', item)">Open {{ noun }}</UiMenuItem>
      <UiMenuItem v-if="canQueue" icon="queue_music" :hint="queueHint" @click="addToQueue">{{ queueLabel }}</UiMenuItem>
      <UiMenuItem v-if="canSave" icon="favorite" @click="toggleSaved">{{ saveLabel }}</UiMenuItem>
      <UiMenuItem v-if="canAddToPlaylist" icon="playlist_add" keep-open hint="…" @click="showPlaylists">Add to playlist</UiMenuItem>
      <UiMenuItem icon="link" @click="copyLink">Copy link</UiMenuItem>
      <UiMenuItem icon="open_in_browser" @click="openInSpotify">Open in Spotify</UiMenuItem>
    </template>
    <template v-else-if="item">
      <UiMenuItem icon="arrow_back" keep-open @click="mode = 'main'">Back</UiMenuItem>
      <UiMenuItem v-if="playlistsState === 'loading'" disabled icon="hourglass_top">Loading your playlists…</UiMenuItem>
      <UiMenuItem v-else-if="playlistsState === 'empty'" disabled icon="info">No playlists you can add to</UiMenuItem>
      <UiMenuItem v-else-if="playlistsState === 'error'" disabled icon="error">{{ playlistsMessage }}</UiMenuItem>
      <UiMenuItem v-for="playlist in playlists.slice(0, 40)" :key="playlist.uri" icon="queue_music" @click="addToPlaylist(playlist)">{{
        playlist.title
      }}</UiMenuItem>
    </template>
  </UiMenu>
</template>
