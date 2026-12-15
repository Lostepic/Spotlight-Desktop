<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from "vue";
import type { BrowsePage, BrowseResult, MediaItem, MediaItemKind, PlayerSnapshot } from "~shared/playback";
import type { ConnectStatus } from "~shared/store/schema";
import {
  opensDetailPage,
  playbackNotice,
  smallDisplayQueue,
  type MediaDetail,
  type SmallDisplayCommand,
  type SmallDisplayPlayer as PlayerModel,
  type SmallDisplayQueue as QueuePage
} from "~shared/small-display";
import NowPlaying from "./NowPlaying.vue";
import UpNext from "./UpNext.vue";
import { UiScrollArea } from "./ui";
import MediaResults from "./MediaResults.vue";
import PlayerBar from "./PlayerBar.vue";
import AppSidebar from "./AppSidebar.vue";
import DevicePicker from "./DevicePicker.vue";
import LyricsPanel from "./LyricsPanel.vue";
import Stats from "./Stats.vue";
import Onboarding from "./Onboarding.vue";
import MediaDetailPage from "./MediaDetailPage.vue";
import { notify } from "./notify";
import type { EngineStatus } from "~shared/engine";

// The main window's screens: first-run onboarding until the account is connected, then a native Now Playing,
// Up Next, Home, Search and Library screen built from the Small Display components at desktop scale,
// plus Spotlight's own Lyrics (LRCLIB) and listening Stats views.
// Albums, playlists and artists open a page on top of the current view (browseHistory); Back, Alt+Left and the
// back shortcut pop it. In-app shortcuts: Ctrl+F search, Ctrl+L like, Ctrl+Q Up Next, Ctrl+1..4 Home, Search,
// Your Library, Stats, Ctrl+5 Now Playing, Ctrl+6 Lyrics.

type ConnectView = "now" | "lyrics" | "queue" | "search" | "stats" | BrowsePage;
type View = ConnectView;

const props = defineProps<{ player: PlayerModel; state: PlayerSnapshot | null; status: ConnectStatus | undefined; engine?: EngineStatus }>();
const emit = defineEmits<{ command: [command: SmallDisplayCommand, value?: number | string] }>();

const playback = window.spotlight.playback;
const view = ref<View>("home");
const devicesOpen = ref(false);
// The banner's Play on button the picker is anchored to (it opens as a popover below the banner).
const devicesAnchor = ref<HTMLElement | null>(null);
function openDevices(event: MouseEvent) {
  devicesAnchor.value = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  devicesOpen.value = true;
}
const query = ref("");
const searchField = ref<HTMLInputElement>(null);
const results = shallowRef<Partial<Record<"home" | "explore" | "library" | "search", BrowseResult>>>({});
const loading = ref<string>("");
const queuePageStart = ref<number | undefined>(undefined);
let searchTimer: ReturnType<typeof setTimeout> | undefined;
let searchGeneration = 0;

const notice = computed(() => playbackNotice(props.status, props.engine));
const signedIn = computed(() => props.status?.state === "signedIn");
const needsConsent = computed(() => signedIn.value && (props.status?.needsConsent === true || props.engine?.state === "needsConsent"));
const engineAvailable = computed(() => !!props.engine && props.engine.state !== "disabled" && props.engine.state !== "unsupported");
const premiumRequired = computed(
  () => signedIn.value && ((props.engine?.state === "error" && props.engine.error === "account") || props.status?.issue === "premiumRequired")
);
const premiumMessage = computed(() =>
  props.engine?.state === "error" && props.engine.error === "account"
    ? "Spotify Premium is required for the built-in player and for controlling playback. Upgrade your Spotify account, then restart Spotlight."
    : props.status?.message || "Spotify Premium is required to control playback."
);
const consentBusy = ref(false);
async function signInAgain() {
  if (consentBusy.value) return;
  consentBusy.value = true;
  try {
    await window.spotlight.account.signIn();
  } catch {
    window.spotlight.openSettingsWindow();
  } finally {
    consentBusy.value = false;
  }
}
const queue = computed<QueuePage>(() => (props.state ? smallDisplayQueue(props.state, queuePageStart.value) : { items: [], start: 0, hasMore: false }));
const navigation: { view: View; label: string; icon: string }[] = [
  { view: "now", label: "Now Playing", icon: "graphic_eq" },
  { view: "lyrics", label: "Lyrics", icon: "lyrics" },
  { view: "queue", label: "Up Next", icon: "queue_music" }
];
const browseNavigation: { view: View; label: string; icon: string }[] = [
  { view: "home", label: "Home", icon: "home" },
  { view: "search", label: "Search", icon: "search" },
  { view: "library", label: "Your Library", icon: "library_music" },
  { view: "stats", label: "Your Stats", icon: "insights" }
];
const activeResult = computed(() => {
  if (view.value === "search") return results.value.search ?? null;
  if (view.value === "home" || view.value === "library" || view.value === "explore") return results.value[view.value] ?? null;
  return null;
});

async function load(page: BrowsePage, force = false) {
  if (!signedIn.value || (!force && results.value[page])) return;
  loading.value = page;
  try {
    const result = await playback.browse(page);
    results.value = { ...results.value, [page]: result };
  } catch {
    results.value = { ...results.value, [page]: { title: "", sections: [] } };
  } finally {
    if (loading.value === page) loading.value = "";
  }
}
function runSearch(immediate = false) {
  if (searchTimer) clearTimeout(searchTimer);
  const term = query.value.trim();
  if (!term) {
    results.value = { ...results.value, search: null };
    return;
  }
  searchTimer = setTimeout(
    async () => {
      const generation = ++searchGeneration;
      loading.value = "search";
      try {
        const result = await playback.search(term.slice(0, 200));
        if (generation === searchGeneration) results.value = { ...results.value, search: result };
      } catch {
        if (generation === searchGeneration) results.value = { ...results.value, search: { title: "", sections: [] } };
      } finally {
        if (generation === searchGeneration) loading.value = "";
      }
    },
    immediate ? 0 : 350
  );
}
const emptyState = computed(() => {
  if (view.value === "search") {
    const term = query.value.trim();
    return term
      ? { icon: "search_off", title: `No results for “${term.slice(0, 60)}”`, text: "Check the spelling, or try fewer or different words." }
      : { icon: "search", title: "Search Spotify", text: "Find songs, artists, albums, playlists and podcasts. Ctrl+F jumps here from anywhere." };
  }
  if (view.value === "library")
    return { icon: "library_music", title: "Your Library is empty", text: "Playlists, albums and artists you save on Spotify show up here." };
  return { icon: "home", title: "Nothing here yet", text: "Spotify has no recommendations for you yet. Try Search, or refresh in a moment." };
});
function clearSearch() {
  query.value = "";
  runSearch();
  searchField.value?.focus();
}
// Album / playlist / artist pages stacked above the current view.
type DetailEntry = { item: MediaItem; detail: MediaDetail | null; loading: boolean; loadingMore: boolean; failed: boolean };
const browseHistory = shallowRef<DetailEntry[]>([]);
const detailEntry = computed(() => browseHistory.value.at(-1) ?? null);
const detailMessages: Record<string, string> = { album: "Album", playlist: "Playlist", artist: "Artist", collection: "Liked Songs" };

function mergeDetail(item: MediaItem, page: NonNullable<Awaited<ReturnType<typeof playback.getContextItems>>>, before: MediaDetail | null): MediaDetail {
  return {
    uri: page.uri,
    kind: page.kind,
    title: item.title,
    subtitle: item.subtitle,
    artworkUrl: item.artworkUrl,
    tracks: [...(before?.tracks ?? []), ...page.items],
    nextOffset: page.nextOffset,
    total: page.total,
    message: page.message
  };
}
async function loadDetail(entry: DetailEntry, more = false) {
  if (more) entry.loadingMore = true;
  else {
    entry.loading = true;
    entry.failed = false;
  }
  try {
    const page = await playback.getContextItems(entry.item.uri, more ? (entry.detail?.nextOffset ?? 0) : 0);
    if (!page) {
      entry.failed = true;
      if (!more) entry.detail = null;
    } else entry.detail = mergeDetail(entry.item, page, more ? entry.detail : null);
  } finally {
    entry.loading = false;
    entry.loadingMore = false;
  }
}
function openDetail(item: MediaItem) {
  const entry = reactive<DetailEntry>({ item, detail: null, loading: false, loadingMore: false, failed: false });
  browseHistory.value = [...browseHistory.value, entry].slice(-12);
  focusHeading();
  void loadDetail(entry);
}
/** Pops the top page. Returns false when there was none (the caller may close something else). */
function back(): boolean {
  if (!browseHistory.value.length) return false;
  browseHistory.value = browseHistory.value.slice(0, -1);
  return true;
}
function playDetailTrack(track: MediaItem) {
  const entry = detailEntry.value;
  const context = entry?.detail?.uri ?? entry?.item.uri;
  playback.execute({ type: "playUri", uri: track.uri, ...(context && entry?.item.kind !== "artist" ? { contextUri: context } : {}) });
}
/** A Spotify link (pasted into the palette, dropped, or a spotlight://open link): pages open, everything else plays. */
function openUri(uri: string, play = false) {
  const kind = /^spotify:(track|episode|album|playlist|artist|show):/.exec(uri)?.[1] ?? (uri.endsWith(":collection") ? "playlist" : "");
  if (!kind) return;
  if (!play && (opensDetailPage(uri) || kind === "artist" || uri.endsWith(":collection"))) {
    openDetail({ uri, kind: kind as MediaItemKind, title: uri.endsWith(":collection") ? "Liked Songs" : (detailMessages[kind] ?? "Collection") });
  } else playback.execute({ type: "playUri", uri });
}
/** Moves focus to the page heading after a keyboard-driven view change, so screen readers announce where they are. */
function focusHeading() {
  void nextTick(() =>
    setTimeout(() => {
      const heading = document.querySelector<HTMLElement>(".content [data-page-heading], .content h1");
      if (!heading) return;
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }, 80)
  );
}

function open(next: View, keyboard = false) {
  browseHistory.value = [];
  view.value = next;
  if (keyboard && next !== "search") focusHeading();
  if (next === "home" || next === "library" || next === "explore") void load(next);
  if (next === "queue") queuePageStart.value = undefined;
  if (next === "search") void nextTick(() => searchField.value?.focus());
}
function play(item: MediaItem) {
  playback.execute({ type: "playUri", uri: item.uri });
}
/** Items shown inside an album or playlist page: songs play in their context, albums and playlists open. */
function openItem(item: MediaItem) {
  openDetail(item);
}
function playQueueItem(index: number, uri: string) {
  playback.execute({ type: "playQueueIndex", index, uri });
}
function forward(command: SmallDisplayCommand, value?: number | string) {
  emit("command", command, value);
}
function refresh() {
  if (view.value === "search") runSearch(true);
  else if (view.value === "home" || view.value === "library" || view.value === "explore") void load(view.value, true);
}

const digitViews: Record<string, View> = { "1": "home", "2": "search", "3": "library", "4": "stats", "5": "now", "6": "lyrics" };
/** Ctrl+L like, Ctrl+Q Up Next, Ctrl+1..6 views. Returns true when the key was a shortcut. */
function shortcut(event: KeyboardEvent): boolean {
  const key = event.key.toLowerCase();
  if (key === "l") {
    event.preventDefault();
    if (props.player.ready) emit("command", "toggleLike");
    else notify("Nothing is playing to like.");
    return true;
  }
  if (key === "q") {
    event.preventDefault();
    open(view.value === "queue" ? "now" : "queue", true);
    return true;
  }
  const target = digitViews[key];
  if (target) {
    event.preventDefault();
    open(target, true);
    return true;
  }
  return false;
}
function keydown(event: KeyboardEvent) {
  const target = event.target as HTMLElement | null;
  const typing = !!target?.closest("input, textarea, select, [contenteditable]");
  const modal = !!document.querySelector('[aria-modal="true"]');
  if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && !modal && shortcut(event)) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
    event.preventDefault();
    open("search");
  } else if (event.altKey && event.key === "ArrowLeft" && browseHistory.value.length) {
    event.preventDefault();
    back();
  } else if (event.key === " " && !typing && !target?.closest("button")) {
    event.preventDefault();
    if (props.player.ready) emit("command", "playPause");
  }
}

watch(signedIn, value => {
  if (value) void load(view.value === "library" ? "library" : "home", true);
  else results.value = {};
});
watch(
  () => props.player.ready,
  (ready, before) => {
    // Show the big Now Playing view when something starts from elsewhere and the user has not browsed yet.
    if (ready && !before && view.value === "home" && !results.value.home?.sections.length) view.value = "now";
  }
);
defineExpose({ open, back, openUri });

const queueBadge = computed(() => {
  const items = props.state?.queue?.items;
  if (!items?.length) return 0;
  return Math.max(0, items.length - 1 - Math.max(0, props.state?.queue?.currentIndex ?? -1));
});
const badges = computed(() => (queueBadge.value ? { queue: queueBadge.value } : undefined));

onMounted(() => {
  void load("home");
  window.addEventListener("keydown", keydown);
});
onBeforeUnmount(() => {
  window.removeEventListener("keydown", keydown);
  if (searchTimer) clearTimeout(searchTimer);
});
</script>

<template>
  <Onboarding v-if="!signedIn" class="onboarding-screen" :status="status" />
  <div v-else class="connect-home">
    <AppSidebar
      :view="view"
      :player="player"
      :primary="navigation"
      :browse="browseNavigation"
      :badges="badges"
      @open="(next, keyboard) => open(next as View, keyboard)"
    />

    <main class="content">
      <div v-if="needsConsent" class="device-banner consent" role="status">
        <span class="material-symbols-outlined" aria-hidden="true">lock_open</span>
        <span
          ><strong>Sign in again to enable the built-in player.</strong> Spotlight now plays music itself, and Spotify needs your OK for playback once. Remote
          control keeps working meanwhile.</span
        >
        <button :disabled="consentBusy" @click="signInAgain">{{ consentBusy ? "Waiting for browser…" : "Sign in again" }}</button>
      </div>
      <div v-else-if="premiumRequired" class="device-banner" role="status">
        <span class="material-symbols-outlined" aria-hidden="true">workspace_premium</span>
        <span>{{ premiumMessage }}</span>
      </div>
      <div v-if="notice" class="device-banner" role="status">
        <span class="material-symbols-outlined" aria-hidden="true">{{ notice.icon }}</span>
        <span>{{ notice.text }}</span>
      </div>
      <div v-else-if="status?.issue && status.message && status.issue !== 'premiumRequired'" class="device-banner" role="status">
        <span class="material-symbols-outlined" aria-hidden="true">{{ status.issue === "noActiveDevice" ? "devices_off" : "info" }}</span>
        <span>{{ status.message }}</span>
        <button v-if="status.issue === 'noActiveDevice'" @click="openDevices">Play on…</button>
      </div>
      <div v-else-if="!player.device && view !== 'now' && view !== 'stats'" class="device-banner" role="status">
        <span class="material-symbols-outlined" aria-hidden="true">devices_off</span>
        <span>{{
          engineAvailable ? "Nothing is playing. Press play to start here on Spotlight, or choose where to play." : "No active device. Choose where to play."
        }}</span>
        <button @click="openDevices">Play on…</button>
      </div>

      <Transition name="view">
        <MediaDetailPage
          v-if="detailEntry"
          :key="`detail:${browseHistory.length}:${detailEntry.item.uri}`"
          class="fill"
          :item="detailEntry.item"
          :detail="detailEntry.detail"
          :loading="detailEntry.loading"
          :loading-more="detailEntry.loadingMore"
          :failed="detailEntry.failed"
          @back="back"
          @play="play"
          @play-track="playDetailTrack"
          @open="openItem"
          @more="loadDetail(detailEntry, true)"
        />
        <NowPlaying v-else-if="view === 'now'" key="now" class="fill" :player="player" @command="forward" @browse="open('home')" />
        <LyricsPanel v-else-if="view === 'lyrics'" key="lyrics" class="fill" />
        <UpNext
          v-else-if="view === 'queue'"
          key="queue"
          class="fill"
          :queue="queue"
          :playing="player.playing"
          :disabled="!player.ready"
          @browse="open('home')"
          @play="playQueueItem"
          @page="queuePageStart = $event"
        />
        <UiScrollArea v-else-if="view === 'stats'" key="stats" class="fill">
          <Stats />
        </UiScrollArea>
        <UiScrollArea v-else :key="view" class="fill browse">
          <header class="sticky-header translucent page-head">
            <div class="page-head-inner">
              <form v-if="view === 'search'" role="search" class="search" @submit.prevent="runSearch(true)">
                <span class="material-symbols-outlined" aria-hidden="true">search</span>
                <input
                  ref="searchField"
                  v-model="query"
                  type="search"
                  maxlength="200"
                  placeholder="What do you want to listen to?"
                  aria-label="Search Spotify"
                  autocomplete="off"
                  spellcheck="false"
                  @input="runSearch()"
                />
                <button v-if="query" type="button" class="clear" aria-label="Clear search" title="Clear search" @click="clearSearch">
                  <span class="material-symbols-outlined" aria-hidden="true">close</span>
                </button>
              </form>
              <h1 v-else>{{ view === "library" ? "Your Library" : "Home" }}</h1>
              <button v-if="view !== 'search' || query.trim()" class="refresh" aria-label="Refresh" title="Refresh" :disabled="!!loading" @click="refresh">
                <span class="material-symbols-outlined" :class="{ spin: !!loading && loading === view }" aria-hidden="true">refresh</span>
              </button>
            </div>
          </header>
          <MediaResults
            class="page-body"
            inline
            :sections="activeResult?.sections ?? []"
            :loading="loading === view || (view === 'search' && loading === 'search')"
            :empty-icon="emptyState.icon"
            :empty-title="emptyState.title"
            :empty-text="emptyState.text"
            @play="play"
            @open="openItem"
          />
        </UiScrollArea>
      </Transition>
    </main>

    <PlayerBar
      v-if="view !== 'now'"
      class="bar"
      :player="player"
      :queue-open="view === 'queue'"
      :lyrics-open="view === 'lyrics'"
      @command="forward"
      @queue="open(view === 'queue' ? 'now' : 'queue')"
      @lyrics="open(view === 'lyrics' ? 'now' : 'lyrics')"
      @now-playing="open('now')"
    />
    <DevicePicker v-if="devicesOpen" :anchor="devicesAnchor" placement="bottom-end" @close="devicesOpen = false" />
  </div>
</template>

<style scoped>
.connect-home {
  height: 100%;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr) auto;
  background: var(--bg);
  color: var(--text);
}
.content {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  position: relative;
}
.fill {
  flex: 1;
  min-height: 0;
}
/* Views enter with a short fade; the old view leaves at once so the layout never holds two views. */
.view-enter-active {
  transition: opacity var(--duration-fast) var(--ease-standard);
}
.view-enter-from {
  opacity: 0;
}
/* Browse pages (Home, Search, Library): one scroll area with a sticky, blurred page header. */
.browse {
  background: linear-gradient(180deg, color-mix(in srgb, var(--wash) 60%, var(--bg)) 0%, var(--bg) 320px);
  background-attachment: local;
  scroll-padding-top: 88px;
}
.page-head {
  /* Same colour as the top of the page gradient, slightly see-through: content blurs as it passes under. */
  background: color-mix(in srgb, color-mix(in srgb, var(--wash) 60%, var(--bg)) 84%, transparent);
}
.page-head-inner {
  width: 100%;
  max-width: var(--content-max);
  min-height: 76px;
  margin-inline: auto;
  display: flex;
  align-items: center;
  gap: var(--space-4);
  padding: var(--space-5) var(--gutter) var(--space-4);
}
.page-head-inner h1 {
  flex: 1;
  min-width: 0;
  margin: 0;
  font-size: var(--text-2xl);
  font-weight: 800;
  letter-spacing: -0.025em;
  line-height: 1.1;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.page-body {
  width: 100%;
  max-width: var(--content-max);
  margin-inline: auto;
}
.search {
  flex: 1;
  max-width: 560px;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: var(--space-3);
  height: 44px;
  padding: 0 var(--space-2) 0 var(--space-5);
  border-radius: var(--radius-pill);
  border: 1px solid var(--border-strong);
  background: var(--surface);
  color: var(--text-muted);
  transition:
    border-color var(--duration-fast) var(--ease-standard),
    box-shadow var(--duration-fast) var(--ease-standard);
}
.search:focus-within {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
}
.search input {
  flex: 1;
  min-width: 0;
  height: 100%;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--text);
  font-size: var(--text-md);
}
.search input::-webkit-search-cancel-button {
  display: none;
}
.search input::placeholder {
  color: var(--text-faint);
}
.clear,
.refresh {
  flex: none;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}
.clear {
  width: 32px;
  height: 32px;
}
.clear .material-symbols-outlined {
  font-size: 20px;
}
.refresh {
  width: 40px;
  height: 40px;
  margin-left: auto;
}
.clear:hover,
.refresh:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text);
}
.clear:focus-visible,
.refresh:focus-visible,
.device-banner button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.refresh:disabled {
  opacity: 0.4;
  cursor: default;
}
/* Banners are a fixed row above the view (never inside a scroller), so they cannot cover content. */
.device-banner {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--space-4);
  margin: var(--space-4) var(--gutter) var(--space-2);
  padding: var(--space-3) var(--space-3) var(--space-3) var(--space-5);
  border-radius: var(--radius-md);
  background: var(--accent-soft);
  border: 1px solid var(--accent-line);
  font-size: var(--text-sm);
  line-height: 1.45;
}
.device-banner > .material-symbols-outlined {
  color: var(--accent);
}
.device-banner > span:nth-child(2) {
  flex: 1;
  min-width: 0;
}
.device-banner button {
  flex: none;
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 36px;
  padding: 0 16px;
  border: 0;
  border-radius: 18px;
  background: var(--accent);
  color: var(--accent-ink);
  font-weight: 650;
  cursor: pointer;
}
.device-banner button:disabled {
  opacity: 0.6;
  cursor: default;
}
.onboarding-screen {
  height: 100%;
}
.bar {
  grid-column: 1 / span 2;
}
</style>
