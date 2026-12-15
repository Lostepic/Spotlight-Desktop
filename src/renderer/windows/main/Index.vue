<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import TitleBar from "../../components/TitleBar.vue";
import PlayerViewLoading from "../../components/PlayerViewLoading.vue";
import logoWhite from "~assets/icons/spotlight_white.png";
import logoBlack from "~assets/icons/spotlight_black.png";
import SmallDisplayPlayer from "../../components/SmallDisplayPlayer.vue";
import SmallDisplayQueue from "../../components/SmallDisplayQueue.vue";
import SmallDisplayBrowse from "../../components/SmallDisplayBrowse.vue";
import ConnectHome from "../../components/ConnectHome.vue";
import PlayerBar from "../../components/PlayerBar.vue";
import DevicePicker from "../../components/DevicePicker.vue";
import { useMemoryState } from "../../memory-state";
import { useThemeAndTint } from "../../components/artwork-color";
import { themeById } from "~shared/themes";
import {
  EMPTY_SMALL_DISPLAY_PLAYER,
  smallDisplaySnapshot,
  toPlayerCommand,
  SmallDisplayBrowsePage,
  SmallDisplayCommand,
  SmallDisplayPlayer as PlayerModel,
  SmallDisplayPresentation,
  SmallDisplayQueue as QueueSnapshot
} from "~shared/small-display";
import type { BrowseResult, MediaItem, PlayerSnapshot } from "~shared/playback";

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

/** "web" shows the Spotify web player view, "connect" the native screens. */
const mode = computed(() => memory.playbackMode ?? snapshot.value?.provider ?? player.value.provider ?? "web");
/** Desktop/compact model built from the full provider snapshot. */
const desktopPlayer = computed<PlayerModel>(() =>
  snapshot.value ? smallDisplaySnapshot(snapshot.value) : { ...EMPTY_SMALL_DISPLAY_PLAYER, provider: mode.value === "connect" ? "connect" : "web" }
);
const compact = computed(() => !presentation.value.enabled && presentation.value.compact === true);
const logo = computed(() => (themeById(presentation.value.theme).light ? logoBlack : logoWhite));
const webDesktop = computed(() => mode.value === "web" && !presentation.value.enabled && !compact.value);

useThemeAndTint(() => ({
  theme: presentation.value.theme,
  tint: presentation.value.artworkTint !== false,
  artwork: presentation.value.enabled ? player.value.artwork : desktopPlayer.value.artwork
}));

const chooseTheme = () => window.spotlight.appearance.chooseTheme();
const setCompact = (value: boolean) => window.spotlight.appearance.setCompact(value);

function desktopCommand(command: SmallDisplayCommand, value?: number | string) {
  const playerCommand = toPlayerCommand(command, value);
  if (playerCommand) playback.execute(playerCommand);
}

// Small Display browse in Connect mode: provider results arrive as data (smallDisplay:browseResult).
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
  if (player.value.provider === "connect") expectBrowseResult();
  display.browsePage(page);
}
function searchBrowse(query: string) {
  browsePage.value = "search";
  if (player.value.provider === "connect") expectBrowseResult();
  display.search(query);
}
function browseBack() {
  if (player.value.provider !== "connect") return display.back();
  const previous = browseHistory.pop();
  if (previous) browseResult.value = previous;
  else display.browse(false);
}
function playBrowseItem(item: MediaItem) {
  playback.execute({ type: "playUri", uri: item.uri });
  display.browse(false);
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
  if (!value.enabled || value.browsing) queueOpen.value = false;
  if (value.browsing && !wasBrowsing && player.value.provider === "connect" && !browseResult.value) openBrowsePage("home");
  if (!value.enabled) devicesOpen.value = false;
});
const removePlayer = display.onState(value => {
  player.value = value;
});
const removePlayback = playback.onState(value => {
  snapshot.value = value;
});
const removeWindow = window.spotlight.handleWindowEvents((_event, value) => {
  fullscreen.value = value.fullscreen;
});
onBeforeUnmount(() => {
  removePresentation();
  removeQueue();
  removeBrowseResult();
  if (queueOpen.value) display.watchQueue(false);
  removePlayer();
  removePlayback();
  removeWindow();
  if (browseTimeout) clearTimeout(browseTimeout);
  window.onfocus = null;
});

const keyboardFocus = ref<HTMLElement>(null);
const keyboardFocusZero = ref<HTMLElement>(null);

onMounted(() => {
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
  window.onfocus = () => {
    // Only the web layout has a player view to hand keyboard focus to.
    if (!webDesktop.value) return;
    if (document.activeElement != keyboardFocusZero.value) {
      // This resets the focus of keyboard navigation
      keyboardFocusZero.value.focus();
      keyboardFocusZero.value.blur();
    }
    window.spotlight.switchFocus("player");
  };

  keyboardFocus.value.onfocus = () => {
    if (webDesktop.value || (presentation.value.enabled && presentation.value.browsing && mode.value === "web")) window.spotlight.switchFocus("player");
  };

  window.spotlight.requestWindowState();
});
</script>

<template>
  <div ref="keyboardFocusZero" tabindex="0"></div>
  <Suspense>
    <TitleBar
      is-main-window
      :has-home-button="webDesktop"
      :has-open-in-browser-button="!presentation.enabled && !compact"
      has-settings-button
      has-minimize-button
      :has-maximize-button="!compact"
      :title="presentation.enabled || compact ? 'Spotlight' : 'Spotlight Desktop'"
      :icon-file="logo"
    >
      <template #app-buttons>
        <template v-if="!compact">
          <button class="title-action" aria-label="Theme" title="Theme" @click="chooseTheme">
            <span class="material-symbols-outlined" aria-hidden="true">palette</span>
          </button>
          <button v-if="!presentation.enabled" class="title-action" aria-label="Mini-player" title="Mini-player" @click="setCompact(true)">
            <span class="material-symbols-outlined" aria-hidden="true">picture_in_picture_alt</span>
          </button>
          <button
            class="title-action display-toggle"
            :aria-label="presentation.enabled ? 'Return to desktop layout' : 'Enable small display mode'"
            :aria-pressed="presentation.enabled"
            title="Small display mode"
            @click="display.setMode(!presentation.enabled)"
          >
            <span class="material-symbols-outlined" aria-hidden="true">tablet_mac</span>
          </button>
        </template>
      </template>
    </TitleBar>
  </Suspense>
  <div v-if="presentation.enabled" class="small-display-host" :class="{ fullscreen }">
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
      :fullscreen="fullscreen"
      @command="display.command"
      @browse="display.browse(true)"
      @queue="queueOpen = true"
      @desktop="display.setMode(false)"
      @fullscreen="display.fullscreen()"
      @screen="display.chooseDisplay()"
      @devices="devicesOpen = true"
    />
    <DevicePicker v-if="devicesOpen" @close="devicesOpen = false" />
  </div>
  <div v-else-if="compact" class="desktop-host" :class="{ fullscreen }">
    <PlayerBar compact :player="desktopPlayer" @command="desktopCommand" @expand="setCompact(false)" />
  </div>
  <div v-else-if="mode === 'connect'" class="desktop-host" :class="{ fullscreen }">
    <ConnectHome :player="desktopPlayer" :state="snapshot" :status="memory.connectStatus" @command="desktopCommand" />
  </div>
  <Suspense v-else>
    <PlayerViewLoading />
  </Suspense>
  <div ref="keyboardFocus" tabindex="32767"></div>
</template>

<style scoped>
.small-display-host,
.desktop-host {
  height: calc(100% - 36px);
  position: relative;
}
.small-display-host.fullscreen,
.desktop-host.fullscreen {
  height: 100%;
}
.title-action {
  height: 28px;
  width: 32px;
  margin-right: 2px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  -webkit-app-region: no-drag;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
}
.title-action:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.display-toggle[aria-pressed="true"] {
  color: var(--accent);
}
.title-action .material-symbols-outlined {
  font-size: 18px;
}
</style>
