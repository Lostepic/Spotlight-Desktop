<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import TitleBar from "../../components/TitleBar.vue";
import logoWhite from "~assets/icons/spotlight_white.png";
import logoBlack from "~assets/icons/spotlight_black.png";
import SmallDisplayPlayer from "../../components/SmallDisplayPlayer.vue";
import SmallDisplayQueue from "../../components/SmallDisplayQueue.vue";
import SmallDisplayBrowse from "../../components/SmallDisplayBrowse.vue";
import ConnectHome from "../../components/ConnectHome.vue";
import PlayerBar from "../../components/PlayerBar.vue";
import DevicePicker from "../../components/DevicePicker.vue";
import CommandPalette from "../../components/CommandPalette.vue";
import AmbientMode from "../../components/AmbientMode.vue";
import AmbientScreensaver from "../../components/AmbientScreensaver.vue";
import LyricsDisplay from "../../components/LyricsDisplay.vue";
import NoticeHost from "../../components/NoticeHost.vue";
import { announce, notify } from "../../components/notify";
import { noteSaved } from "../../components/library-state";
import { useMemoryState } from "../../memory-state";
import { useThemeAndTint } from "../../components/artwork-color";
import { THEMES, themeById } from "~shared/themes";
import { UiMenu, UiMenuItem } from "../../components/ui";
import type { TitleAction } from "../../components/title-actions";
import {
  EMPTY_SMALL_DISPLAY_PLAYER,
  opensDetailPage,
  parseSpotifyLink,
  playbackNotice,
  smallDisplaySnapshot,
  toPlayerCommand,
  SmallDisplayBrowsePage,
  SmallDisplayCommand,
  SmallDisplayPlayer as PlayerModel,
  SmallDisplayPresentation,
  SmallDisplayQueue as QueueSnapshot
} from "~shared/small-display";
import type { BrowseResult, MediaItem, PlayerSnapshot } from "~shared/playback";
import type { PaletteHostAction } from "~shared/palette";

const presentation = ref<SmallDisplayPresentation>({ enabled: false, browsing: false, theme: 0, compact: false, artworkTint: true });
const player = ref<PlayerModel>({ ...EMPTY_SMALL_DISPLAY_PLAYER });
const snapshot = shallowRef<PlayerSnapshot | null>(null);
const fullscreen = ref(false);
const browseQuery = ref("");
const queueOpen = ref(false);
const devicesOpen = ref(false);
const queue = ref<QueueSnapshot>({ items: [], start: 0, hasMore: false });
const memory = useMemoryState();
const display = window.spotlight.smallDisplay;
const playback = window.spotlight.playback;

/** Desktop/compact model built from the full provider snapshot. */
const desktopPlayer = computed<PlayerModel>(() => (snapshot.value ? smallDisplaySnapshot(snapshot.value) : { ...EMPTY_SMALL_DISPLAY_PLAYER }));
const compact = computed(() => !presentation.value.enabled && presentation.value.compact === true);
const logo = computed(() => (themeById(presentation.value.theme).light ? logoBlack : logoWhite));

const ambientOpen = ref(false);
const smallLyricsOpen = ref(false);
const lyricsScale = ref(1);
const palette = ref<InstanceType<typeof CommandPalette>>(null);
const connectHome = ref<InstanceType<typeof ConnectHome>>(null);

/** The player model of whichever layout is showing. */
const activePlayer = computed(() => (presentation.value.enabled ? player.value : desktopPlayer.value));
const notice = computed(() => playbackNotice(memory.connectStatus, memory.engineStatus));

// Screen readers: one polite live region says what is playing when the song changes and confirms likes.
watch(
  () => [activePlayer.value.ready, activePlayer.value.title, activePlayer.value.artist, activePlayer.value.liked] as const,
  ([ready, title, artist, liked], [wasReady, wasTitle, , wasLiked]) => {
    if (!ready) return;
    if (title !== wasTitle || !wasReady) announce(`Now playing: ${title}${artist ? ` by ${artist}` : ""}`);
    else if (liked !== wasLiked) announce(liked ? "Saved to Liked Songs" : "Removed from Liked Songs");
  }
);
// Spotify said no to a command (not allowed, rate limited, quota): say so once instead of failing silently.
watch(
  () => [memory.connectStatus?.issue, memory.connectStatus?.message] as const,
  ([issue, message]) => {
    if (message && (!issue || issue === "forbidden" || issue === "rateLimited" || issue === "quotaExceeded")) notify(message, "error");
  }
);
watch(snapshot, value => noteSaved(value?.track?.uri, value?.track?.liked));

const paletteActions = computed<PaletteHostAction[]>(() => {
  if (compact.value) return [];
  if (presentation.value.enabled) return ["openAmbient", "openLyrics", "openQueue", "openDevices"];
  return ["openAmbient", "openLyrics", "openStats", "openNowPlaying", "openQueue", "openDevices"];
});
function onPaletteHost(action: PaletteHostAction) {
  switch (action) {
    case "openAmbient":
      ambientOpen.value = true;
      break;
    case "openLyrics":
      if (presentation.value.enabled) {
        queueOpen.value = false;
        if (presentation.value.browsing) display.browse(false);
        smallLyricsOpen.value = true;
      } else connectHome.value?.open("lyrics");
      break;
    case "openStats":
      connectHome.value?.open("stats");
      break;
    case "openNowPlaying":
      connectHome.value?.open("now");
      break;
    case "openQueue":
      if (presentation.value.enabled) {
        smallLyricsOpen.value = false;
        queueOpen.value = true;
      } else connectHome.value?.open("queue");
      break;
    case "openDevices":
      devicesOpen.value = true;
      break;
  }
}
function ambientCommand(command: SmallDisplayCommand, value?: number | string) {
  if (presentation.value.enabled) display.command(command, value);
  else desktopCommand(command, value);
}

useThemeAndTint(() => ({
  theme: presentation.value.theme,
  tint: presentation.value.artworkTint !== false,
  artwork: presentation.value.enabled ? player.value.artwork : desktopPlayer.value.artwork
}));

const setCompact = (value: boolean) => window.spotlight.appearance.setCompact(value);

// Title bar actions (they fold into a "More" menu in the touch layout and in narrow windows).
const themeMenuOpen = ref(false);
const themeAnchor = ref<HTMLElement | null>(null);
function openThemeMenu(anchor: HTMLElement) {
  if (typeof window.spotlight.appearance.setTheme !== "function") return window.spotlight.appearance.chooseTheme();
  themeAnchor.value = anchor;
  themeMenuOpen.value = !themeMenuOpen.value;
}
function setTheme(themeId: number) {
  window.spotlight.appearance.setTheme(themeId);
}
const paletteShortcut = /Mac/i.test(navigator.userAgent) ? "⌘K" : "Ctrl+K";
const titleActions = computed<TitleAction[]>(() => {
  if (compact.value) return [];
  const actions: TitleAction[] = [
    {
      id: "palette",
      icon: "keyboard_command_key",
      label: "Command palette",
      shortcut: paletteShortcut,
      popup: "dialog",
      run: () => palette.value?.openPalette()
    },
    { id: "ambient", icon: "wb_twilight", label: "Ambient mode", run: () => (ambientOpen.value = true) },
    { id: "theme", icon: "palette", label: "Theme", popup: "menu", run: openThemeMenu }
  ];
  if (!presentation.value.enabled) actions.push({ id: "mini", icon: "picture_in_picture_alt", label: "Mini-player", run: () => setCompact(true) });
  actions.push({
    id: "small-display",
    icon: "tablet_mac",
    label: "Small display mode",
    pressed: presentation.value.enabled,
    run: () => display.setMode(!presentation.value.enabled)
  });
  return actions;
});

function desktopCommand(command: SmallDisplayCommand, value?: number | string) {
  const playerCommand = toPlayerCommand(command, value);
  if (playerCommand) playback.execute(playerCommand);
}

// Small Display browse: provider results arrive as data (smallDisplay:browseResult).
const browseResult = shallowRef<BrowseResult>(null);
const browseHistory: BrowseResult[] = [];
const browseLoading = ref(false);
const browsePage = ref<SmallDisplayBrowsePage | "search" | null>(null);
let browseTimeout: ReturnType<typeof setTimeout> | undefined;
function expectBrowseResult() {
  browseLoading.value = true;
  if (browseTimeout) clearTimeout(browseTimeout);
  browseTimeout = setTimeout(() => (browseLoading.value = false), 12_000);
}
function openBrowsePage(page: SmallDisplayBrowsePage) {
  browsePage.value = page;
  expectBrowseResult();
  display.browsePage(page);
}
function searchBrowse(query: string) {
  browsePage.value = "search";
  expectBrowseResult();
  display.search(query);
}
function browseBack() {
  const previous = browseHistory.pop();
  if (previous) browseResult.value = previous;
  else display.browse(false);
}
/** Context (album or playlist URI) of the browse page showing a collection's songs, so a song plays inside it. */
const browseContexts = new WeakMap<object, string>();
function playBrowseItem(item: MediaItem) {
  const context = browseResult.value ? browseContexts.get(browseResult.value) : undefined;
  const inContext = context && (item.kind === "track" || item.kind === "episode") && !context.startsWith("spotify:artist:");
  playback.execute({ type: "playUri", uri: item.uri, ...(inContext ? { contextUri: context } : {}) });
  display.browse(false);
}
/** Albums, playlists and artists open as a page of songs (back returns); anything else, or an unavailable list, plays. */
async function openBrowseItem(item: MediaItem) {
  if (!(item.kind === "artist" || opensDetailPage(item.uri))) return playBrowseItem(item);
  expectBrowseResult();
  const page = await playback.getContextItems(item.uri, 0);
  if (browseTimeout) clearTimeout(browseTimeout);
  browseLoading.value = false;
  if (!page || !page.items.length) return playBrowseItem(item);
  const result: BrowseResult = { title: item.title, sections: [{ title: page.kind === "artist" ? "Albums and singles" : "Songs", items: page.items }] };
  browseContexts.set(result, item.uri);
  if (browseResult.value) browseHistory.push(browseResult.value);
  if (browseHistory.length > 20) browseHistory.shift();
  browseResult.value = result;
}
const removeBrowseResult = display.onBrowseResult(result => {
  if (browseTimeout) clearTimeout(browseTimeout);
  browseLoading.value = false;
  if (browseResult.value) browseHistory.push(browseResult.value);
  if (browseHistory.length > 20) browseHistory.shift();
  browseResult.value = result;
});

const removeQueue = display.onQueue(value => {
  queue.value = value;
});
watch(queueOpen, open => {
  if (open) queue.value = { items: [], start: 0, hasMore: false };
  display.watchQueue(open);
});
let presentationReceived = false;
const removePresentation = display.onPresentation(value => {
  presentationReceived = true;
  const wasBrowsing = presentation.value.browsing;
  presentation.value = value;
  if (!value.enabled || value.browsing) {
    queueOpen.value = false;
    smallLyricsOpen.value = false;
  }
  if (value.browsing && !wasBrowsing && !browseResult.value) openBrowsePage("home");
  if (!value.enabled) devicesOpen.value = false;
});
const removePlayer = display.onState(value => {
  player.value = value;
});
const removePlayback = playback.onState(value => {
  snapshot.value = value;
});
// Global back/forward shortcuts. Spotlight's screens do not keep a history yet: back closes overlays and panels.
const removeNavigate = window.spotlight.onNavigate(direction => {
  if (direction !== "back") return;
  if (ambientOpen.value) ambientOpen.value = false;
  else if (!presentation.value.enabled && connectHome.value?.back()) return;
  else if (devicesOpen.value) devicesOpen.value = false;
  else if (smallLyricsOpen.value) smallLyricsOpen.value = false;
  else if (queueOpen.value) queueOpen.value = false;
  else if (presentation.value.browsing) browseBack();
});
const removeWindow = window.spotlight.handleWindowEvents((_event, value) => {
  fullscreen.value = value.fullscreen;
});
// Links: spotlight://open/... and palette links open a page; dropped Spotify links play (Shift adds to the queue).
function openLink(uri: string) {
  if (presentation.value.enabled || compact.value) playback.execute({ type: "playUri", uri });
  else connectHome.value?.openUri(uri);
}
const removeOpenLink = window.spotlight.links.onOpen(openLink);
const dragging = ref(false);
let dragDepth = 0;
const hasFiles = (event: DragEvent) => !!event.dataTransfer && [...event.dataTransfer.types].includes("Files");
const hasText = (event: DragEvent) => !!event.dataTransfer && [...event.dataTransfer.types].some(type => type === "text/plain" || type === "text/uri-list");
function dragEnter(event: DragEvent) {
  if (hasFiles(event)) return event.preventDefault();
  if (!hasText(event)) return;
  event.preventDefault();
  dragDepth++;
  dragging.value = true;
}
function dragOver(event: DragEvent) {
  // Always cancel the default: dropping a file must never navigate the window.
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = !hasFiles(event) && hasText(event) ? "copy" : "none";
}
function dragLeave() {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) dragging.value = false;
}
function drop(event: DragEvent) {
  event.preventDefault();
  dragDepth = 0;
  dragging.value = false;
  if (hasFiles(event) || !hasText(event)) return;
  const text = event.dataTransfer?.getData("text/uri-list") || event.dataTransfer?.getData("text/plain") || "";
  const uri = parseSpotifyLink(text.split(/\r?\n/).find(line => line.trim() && !line.startsWith("#")) ?? "");
  if (!uri) return notify("That is not a Spotify link.", "error");
  if (event.shiftKey && /^spotify:(track|episode):/.test(uri)) {
    void playback
      .executeChecked({ type: "addToQueue", uri })
      .then(result => notify(result.ok ? "Added to the queue." : (result.message ?? "That did not work. Try again."), result.ok ? "info" : "error"));
  } else {
    playback.execute({ type: "playUri", uri });
    notify("Playing the link you dropped.");
  }
}
const online = () => window.spotlight.retryConnection();
window.addEventListener("online", online);
window.addEventListener("dragenter", dragEnter);
window.addEventListener("dragover", dragOver);
window.addEventListener("dragleave", dragLeave);
window.addEventListener("drop", drop);

onBeforeUnmount(() => {
  removeOpenLink();
  window.removeEventListener("online", online);
  window.removeEventListener("dragenter", dragEnter);
  window.removeEventListener("dragover", dragOver);
  window.removeEventListener("dragleave", dragLeave);
  window.removeEventListener("drop", drop);
  removePresentation();
  removeQueue();
  removeBrowseResult();
  if (queueOpen.value) display.watchQueue(false);
  removePlayer();
  removePlayback();
  removeWindow();
  if (browseTimeout) clearTimeout(browseTimeout);
  removeNavigate();
});

onMounted(() => {
  // A spotlight://open link that started the app waits in the main process until this page can show it.
  void window.spotlight.links.takePending().then(uri => uri && openLink(uri));
  void display
    .getPresentation()
    .then(value => {
      if (value && !presentationReceived) presentation.value = value;
    })
    .catch((): void => undefined);
  void display
    .getState()
    .then(value => {
      if (value) player.value = value;
    })
    .catch((): void => undefined);
  void playback
    .getState()
    .then(value => {
      if (value && !snapshot.value) snapshot.value = value;
    })
    .catch((): void => undefined);
  window.spotlight.requestWindowState();
});
</script>

<template>
  <div class="window-shell" :class="{ fullscreen, touch: presentation.enabled }">
    <Suspense>
      <TitleBar
        is-main-window
        :has-open-in-browser-button="!presentation.enabled && !compact"
        has-settings-button
        has-minimize-button
        :has-maximize-button="!compact"
        :title="presentation.enabled || compact ? 'Spotlight' : 'Spotlight Desktop'"
        :icon-file="logo"
        :actions="titleActions"
        :touch="presentation.enabled"
      />
    </Suspense>
    <UiMenu v-model:open="themeMenuOpen" :anchor="themeAnchor" label="Theme" placement="bottom-end" :class="{ 'touch-menu': presentation.enabled }">
      <UiMenuItem
        v-for="theme in THEMES"
        :key="theme.id"
        radio
        :checked="presentation.theme === theme.id"
        :hint="theme.light ? 'Light' : 'Dark'"
        @click="setTheme(theme.id)"
      >
        {{ theme.name }}
      </UiMenuItem>
    </UiMenu>
    <div v-if="presentation.enabled" class="window-host small-display-host">
      <SmallDisplayBrowse
        v-if="presentation.browsing"
        v-model:query="browseQuery"
        :player="player"
        :fullscreen="fullscreen"
        :result="browseResult"
        :loading="browseLoading"
        :page="browsePage"
        @player="display.browse(false)"
        @back="browseBack"
        @search="searchBrowse"
        @page="openBrowsePage"
        @toggle="display.command('playPause')"
        @fullscreen="display.fullscreen()"
        @play="playBrowseItem"
        @open="openBrowseItem"
      />
      <LyricsDisplay
        v-else-if="smallLyricsOpen"
        v-model:font-scale="lyricsScale"
        class="small-lyrics"
        :artwork="player.artwork"
        @back="smallLyricsOpen = false"
      />
      <SmallDisplayQueue
        v-else-if="queueOpen"
        :queue="queue"
        :title="player.title"
        :playing="player.playing"
        :disabled="!player.ready"
        @back="queueOpen = false"
        @browse="display.browse(true)"
        @play="display.playQueueItem"
        @page="display.watchQueue(true, $event)"
        @toggle="display.command('playPause')"
      />
      <SmallDisplayPlayer
        v-else
        :player="player"
        :notice="notice"
        :fullscreen="fullscreen"
        @command="display.command"
        @browse="display.browse(true)"
        @queue="queueOpen = true"
        @lyrics="smallLyricsOpen = true"
        @desktop="display.setMode(false)"
        @fullscreen="display.fullscreen()"
        @screen="display.chooseDisplay()"
        @devices="devicesOpen = true"
      />
      <AmbientScreensaver
        v-if="!presentation.browsing"
        :player="player"
        :idle-minutes="presentation.ambientIdleMinutes ?? 10"
        :light="themeById(presentation.theme).light"
      />
      <DevicePicker v-if="devicesOpen" touch @close="devicesOpen = false" />
    </div>
    <div v-else-if="compact" class="window-host compact-host">
      <PlayerBar compact :player="desktopPlayer" @command="desktopCommand" @expand="setCompact(false)" />
    </div>
    <div v-else class="window-host desktop-host">
      <ConnectHome
        ref="connectHome"
        :player="desktopPlayer"
        :state="snapshot"
        :status="memory.connectStatus"
        :engine="memory.engineStatus"
        @command="desktopCommand"
      />
      <DevicePicker v-if="devicesOpen" @close="devicesOpen = false" />
    </div>
  </div>
  <AmbientMode
    v-if="ambientOpen"
    :player="presentation.enabled ? player : desktopPlayer"
    :light="themeById(presentation.theme).light"
    @close="ambientOpen = false"
    @command="ambientCommand"
  />
  <CommandPalette
    ref="palette"
    :player="presentation.enabled ? player : desktopPlayer"
    :small-display="presentation.enabled"
    :compact="compact"
    :host-actions="paletteActions"
    @host="onPaletteHost"
    @open-link="openLink"
  />
  <NoticeHost :touch="presentation.enabled || compact" />
  <div v-if="dragging" class="drop-overlay" aria-hidden="true">
    <span class="material-symbols-outlined" aria-hidden="true">library_music</span>
    <strong>Drop a Spotify link to play it</strong>
    <span>Hold Shift to add a song to the queue instead</span>
  </div>
</template>

<style scoped>
/* The window is a column: title bar (fixed height, hidden in full screen) and one host that fills the rest.
   Nothing here scrolls; each view inside the host owns its single scroll area. */
.window-shell {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.window-host {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  min-width: 0;
}
.small-lyrics {
  height: 100%;
}
.drop-overlay {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal);
  display: grid;
  place-content: center;
  justify-items: center;
  gap: var(--space-3);
  background: color-mix(in srgb, var(--bg) 78%, transparent);
  border: 2px dashed var(--accent);
  color: var(--text);
  text-align: center;
  pointer-events: none;
}
.drop-overlay .material-symbols-outlined {
  font-size: 48px;
  color: var(--accent);
}
.drop-overlay strong {
  font-size: var(--text-xl);
}
.drop-overlay span:last-child {
  color: var(--text-muted);
  font-size: var(--text-sm);
}
@media (forced-colors: active) {
  .drop-overlay {
    background: Canvas;
    border-color: Highlight;
  }
}
</style>
