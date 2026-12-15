<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import type { BrowsePage, BrowseResult, MediaItem, PlayerSnapshot } from "~shared/playback";
import type { ConnectStatus } from "~shared/store/schema";
import {
  deviceBadge,
  smallDisplayQueue,
  type SmallDisplayCommand,
  type SmallDisplayPlayer as PlayerModel,
  type SmallDisplayQueue as QueuePage
} from "~shared/small-display";
import SmallDisplayPlayer from "./SmallDisplayPlayer.vue";
import SmallDisplayQueue from "./SmallDisplayQueue.vue";
import MediaResults from "./MediaResults.vue";
import PlayerBar from "./PlayerBar.vue";
import DevicePicker from "./DevicePicker.vue";
import LyricsPanel from "./LyricsPanel.vue";
import Stats from "./Stats.vue";

// Main window in Connect mode: there is no web player view, so this is a native Now Playing,
// Up Next, Home, Search and Library screen built from the Small Display components at desktop scale,
// plus Spotlight's own Lyrics (LRCLIB) and listening Stats views.

type ConnectView = "now" | "lyrics" | "queue" | "search" | "stats" | BrowsePage;
type View = ConnectView;

const props = defineProps<{ player: PlayerModel; state: PlayerSnapshot | null; status: ConnectStatus | undefined }>();
const emit = defineEmits<{ command: [command: SmallDisplayCommand, value?: number | string] }>();

const playback = window.spotlight.playback;
const view = ref<View>("home");
const devicesOpen = ref(false);
const query = ref("");
const searchField = ref<HTMLInputElement>(null);
const results = shallowRef<Partial<Record<"home" | "explore" | "library" | "search", BrowseResult>>>({});
const loading = ref<string>("");
const queuePageStart = ref<number | undefined>(undefined);
let searchTimer: ReturnType<typeof setTimeout> | undefined;
let searchGeneration = 0;

const signedIn = computed(() => props.status?.state === "signedIn");
const badge = computed(() => deviceBadge(props.player));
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
function open(next: View) {
  view.value = next;
  if (next === "home" || next === "library" || next === "explore") void load(next);
  if (next === "queue") queuePageStart.value = undefined;
  if (next === "search") void nextTick(() => searchField.value?.focus());
}
function play(item: MediaItem) {
  playback.execute({ type: "playUri", uri: item.uri });
}
function playQueueItem(index: number, uri: string) {
  playback.execute({ type: "playQueueIndex", index, uri });
}
function forward(command: SmallDisplayCommand, value?: number | string) {
  emit("command", command, value);
}
function openSettings() {
  window.spotlight.openSettingsWindow();
}
function refresh() {
  if (view.value === "search") runSearch(true);
  else if (view.value === "home" || view.value === "library" || view.value === "explore") void load(view.value, true);
}

function keydown(event: KeyboardEvent) {
  const target = event.target as HTMLElement | null;
  const typing = !!target?.closest("input, textarea, select, [contenteditable]");
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
    event.preventDefault();
    open("search");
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
defineExpose({ open });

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
  <div class="connect-home">
    <aside class="sidebar" aria-label="Library navigation">
      <nav>
        <button v-for="item in navigation" :key="item.view" :aria-current="view === item.view ? 'page' : undefined" @click="open(item.view)">
          <span class="material-symbols-outlined" aria-hidden="true">{{ item.icon }}</span>{{ item.label }}
        </button>
        <hr />
        <button v-for="item in browseNavigation" :key="item.view" :aria-current="view === item.view ? 'page' : undefined" @click="open(item.view)">
          <span class="material-symbols-outlined" aria-hidden="true">{{ item.icon }}</span>{{ item.label }}
        </button>
      </nav>
      <button class="device-card" :aria-label="`Playback device: ${badge.label}. Choose device`" :disabled="!signedIn" @click="devicesOpen = true">
        <span class="material-symbols-outlined" aria-hidden="true">{{ badge.icon }}</span>
        <span class="device-copy"
          ><small>Playing on</small><strong>{{ badge.label }}</strong
          ><span class="quality">{{ badge.hint }}</span></span
        >
      </button>
    </aside>

    <main class="content">
      <div v-if="view === 'stats'" class="stats-scroll fill">
        <Stats />
      </div>
      <section v-else-if="!signedIn" class="setup fill" aria-labelledby="connect-setup-title">
        <div class="setup-card">
          <span class="material-symbols-outlined setup-icon" aria-hidden="true">{{ status?.state === "signingIn" ? "hourglass_top" : "cast_connected" }}</span>
          <h1 id="connect-setup-title">{{ status?.state === "signingIn" ? "Waiting for Spotify…" : "Control Spotify from here" }}</h1>
          <p v-if="status?.state === 'signingIn'">Approve the sign-in in your browser, then come back to this window.</p>
          <template v-else>
            <p>
              Connect mode drives the official Spotify app, or any Spotify Connect speaker, through your own Spotify developer app. The official app keeps its
              full audio quality, including lossless where your plan offers it, and system-wide equalisers apply to it.
            </p>
            <ol>
              <li>Create an app in the Spotify developer dashboard and add the redirect URI shown in Settings.</li>
              <li>Paste its Client ID in Settings → Spotify Connect, then choose Sign in.</li>
              <li>Open the Spotify app on this computer, or pick any device to play on.</li>
            </ol>
          </template>
          <p v-if="status?.state === 'error' && status.message" class="error" role="alert">{{ status.message }}</p>
          <button class="primary" @click="openSettings"><span class="material-symbols-outlined" aria-hidden="true">settings</span>Open Settings</button>
        </div>
      </section>

      <template v-else>
        <div v-if="status?.issue && status.message" class="device-banner" role="status">
          <span class="material-symbols-outlined" aria-hidden="true">{{ status.issue === "noActiveDevice" ? "devices_off" : "info" }}</span>
          <span>{{ status.message }}</span>
          <button v-if="status.issue === 'noActiveDevice'" @click="devicesOpen = true">Choose device</button>
        </div>
        <div v-else-if="!player.device && view !== 'now'" class="device-banner" role="status">
          <span class="material-symbols-outlined" aria-hidden="true">devices_off</span>
          <span>No active device. Open Spotify on this computer or choose where to play.</span>
          <button @click="devicesOpen = true">Choose device</button>
        </div>

        <LyricsPanel v-if="view === 'lyrics'" class="fill" />
        <SmallDisplayPlayer
          v-else-if="view === 'now'"
          class="fill"
          embedded
          :player="player"
          :fullscreen="false"
          @command="forward"
          @devices="devicesOpen = true"
        />
        <SmallDisplayQueue
          v-else-if="view === 'queue'"
          class="fill"
          embedded
          :queue="queue"
          :title="player.title"
          :playing="player.playing"
          :disabled="!player.ready"
          @back="open('now')"
          @browse="open('home')"
          @play="playQueueItem"
          @page="queuePageStart = $event"
          @toggle="emit('command', 'playPause')"
        />
        <div v-else class="browse fill">
          <header class="browse-header">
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
            </form>
            <h1 v-else>{{ view === "library" ? "Your Library" : "Home" }}</h1>
            <button class="refresh" aria-label="Refresh" title="Refresh" :disabled="!!loading" @click="refresh">
              <span class="material-symbols-outlined" aria-hidden="true">refresh</span>
            </button>
          </header>
          <MediaResults
            class="results"
            :sections="activeResult?.sections ?? []"
            :loading="loading === view || (view === 'search' && loading === 'search')"
            :empty-text="
              view === 'search' ? (query.trim() ? 'No results.' : 'Search for songs, artists, albums, playlists and podcasts.') : 'Nothing here yet.'
            "
            @play="play"
          />
        </div>
      </template>
    </main>

    <PlayerBar
      v-if="view !== 'now'"
      class="bar"
      :player="player"
      :queue-open="view === 'queue'"
      @command="forward"
      @devices="devicesOpen = true"
      @queue="open(view === 'queue' ? 'now' : 'queue')"
      @now-playing="open('now')"
    />
    <DevicePicker v-if="devicesOpen" @close="devicesOpen = false" />
  </div>
</template>

<style scoped>
.connect-home {
  height: 100%;
  display: grid;
  grid-template-columns: 220px minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr) auto;
  background: var(--bg);
  color: var(--text);
}
.sidebar {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 10px;
  background: var(--bg-sunken);
  border-right: 1px solid var(--border);
}
nav {
  display: grid;
  gap: 2px;
}
nav button {
  display: flex;
  align-items: center;
  gap: 12px;
  height: 40px;
  padding: 0 12px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--text-muted);
  font-weight: 600;
  font-size: 14px;
  text-align: left;
  cursor: pointer;
}
nav button:hover {
  color: var(--text);
  background: var(--surface);
}
nav button[aria-current="page"] {
  color: var(--text);
  background: var(--surface-strong);
}
nav button[aria-current="page"] .material-symbols-outlined {
  color: var(--accent);
  font-variation-settings: "FILL" 1;
}
hr {
  width: 100%;
  border: 0;
  border-top: 1px solid var(--border);
  margin: 8px 0;
}
.device-card {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px;
  border-radius: 12px;
  border: 1px solid var(--accent-line);
  background: var(--accent-soft);
  color: var(--accent);
  text-align: left;
  cursor: pointer;
}
.device-card:disabled {
  opacity: 0.5;
  cursor: default;
}
.device-copy {
  display: grid;
  min-width: 0;
}
.device-copy > * {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.device-copy small {
  font-size: 10.5px;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--text-faint);
}
.device-copy strong {
  color: var(--text);
  font-size: 13px;
}
.quality {
  font-size: 11px;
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
.stats-scroll {
  overflow: auto;
}
.browse {
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: linear-gradient(180deg, color-mix(in srgb, var(--wash) 60%, var(--bg)) 0%, var(--bg) 260px);
}
.browse-header {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 18px clamp(16px, 3vw, 32px) 0;
}
.browse-header h1 {
  flex: 1;
  margin: 0;
  font-size: clamp(24px, 3vw, 34px);
  letter-spacing: -0.03em;
}
.results {
  flex: 1;
  min-height: 0;
}
.search {
  flex: 1;
  max-width: 520px;
  display: flex;
  align-items: center;
  gap: 8px;
  height: 46px;
  padding: 0 14px;
  border-radius: 23px;
  border: 1px solid var(--border-strong);
  background: var(--surface);
  color: var(--text-muted);
}
.search:focus-within {
  border-color: var(--accent);
}
.search input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--text);
  font-size: 15px;
}
.search input::placeholder {
  color: var(--text-faint);
}
.refresh {
  width: 40px;
  height: 40px;
  margin-left: auto;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.refresh:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text);
}
.refresh:disabled {
  opacity: 0.4;
}
.device-banner {
  flex: none;
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 12px clamp(16px, 3vw, 32px) 0;
  padding: 8px 8px 8px 14px;
  border-radius: 12px;
  background: var(--accent-soft);
  border: 1px solid var(--accent-line);
  font-size: 13px;
}
.device-banner > span:nth-child(2) {
  flex: 1;
}
.device-banner button,
.primary {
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
.setup {
  display: grid;
  place-items: center;
  padding: 24px;
  background: radial-gradient(circle at 50% 20%, var(--wash), transparent 55%), var(--bg);
  overflow: auto;
}
.setup-card {
  max-width: 560px;
  display: grid;
  gap: 12px;
  justify-items: start;
  line-height: 1.5;
  color: var(--text-muted);
}
.setup-card h1 {
  margin: 0;
  color: var(--text);
  font-size: clamp(26px, 3.4vw, 36px);
  letter-spacing: -0.03em;
  line-height: 1.15;
}
.setup-card p,
.setup-card ol {
  margin: 0;
}
.setup-card ol {
  padding-left: 20px;
  display: grid;
  gap: 4px;
}
.setup-icon {
  font-size: 44px;
  color: var(--accent);
}
.primary {
  height: 44px;
  padding: 0 22px;
  border-radius: 22px;
  margin-top: 6px;
}
.error {
  color: var(--danger);
}
.bar {
  grid-column: 1 / span 2;
}
</style>
