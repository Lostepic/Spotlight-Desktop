<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import { THEMES } from "~shared/themes";
import type { PlaybackProviderId } from "~shared/playback";
import type { SmallDisplayPlayer } from "~shared/small-display";
import {
  buildPaletteCommands,
  INACTIVE_SLEEP_TIMER,
  isPaletteShortcut,
  playlistEntries,
  quickActions,
  rankPaletteEntries,
  searchResultEntries,
  type PaletteEntry,
  type PaletteHostAction,
  type PartialPowerBridge,
  type SleepTimerStatus
} from "~shared/palette";

// Command palette (Ctrl+K / Cmd+K): fuzzy search over app and playback commands plus provider
// search results (Connect mode). Keyboard-first: ↑/↓ choose, Enter runs, Esc closes,
// Backspace on an empty field leaves the playlist picker. Combobox + listbox semantics.

const props = withDefaults(
  defineProps<{
    player: SmallDisplayPlayer;
    mode: PlaybackProviderId;
    smallDisplay?: boolean;
    compact?: boolean;
    /** Host-handled commands to offer (emitted as `host`). */
    hostActions?: PaletteHostAction[];
    /** Listen for Ctrl/Cmd+K in this window. */
    shortcut?: boolean;
  }>(),
  { smallDisplay: false, compact: false, hostActions: () => [], shortcut: true }
);
const emit = defineEmits<{ host: [action: PaletteHostAction]; openChange: [open: boolean] }>();

const bridge = window.spotlight as unknown as PartialPowerBridge;
const playback = window.spotlight.playback;
const mac = /Mac/i.test(navigator.userAgent);
const shortcutLabel = mac ? "⌘K" : "Ctrl+K";

const open = ref(false);
const query = ref("");
const active = ref(0);
const view = ref<"commands" | "playlists">("commands");
const results = shallowRef<PaletteEntry[]>([]);
const searching = ref(false);
const playlists = shallowRef<PaletteEntry[]>([]);
const playlistsLoading = ref(false);
const message = ref("");
const sleepStatus = ref<SleepTimerStatus>(INACTIVE_SLEEP_TIMER);
const input = ref<HTMLInputElement>(null);
const list = ref<HTMLElement>(null);
let returnFocus: Element | null = null;
let searchTimer: ReturnType<typeof setTimeout> | undefined;
let searchGeneration = 0;
let closeTimer: ReturnType<typeof setTimeout> | undefined;

const listId = `palette-list-${Math.random().toString(36).slice(2, 8)}`;
const optionId = (index: number) => `${listId}-option-${index}`;

const commands = computed(() =>
  buildPaletteCommands({
    mode: props.mode,
    ready: props.player.ready,
    playing: props.player.playing,
    liked: props.player.liked,
    shuffle: props.player.shuffle,
    repeat: props.player.repeatMode,
    muted: props.player.muted,
    volume: props.player.volume,
    smallDisplay: props.smallDisplay,
    compact: props.compact,
    sleepTimerActive: sleepStatus.value.active,
    playlistTools: typeof bridge.playlists?.addCurrent === "function",
    hostActions: props.hostActions,
    themes: typeof bridge.appearance?.setTheme === "function" ? THEMES : []
  })
);

const entries = computed<PaletteEntry[]>(() => {
  const text = query.value.trim();
  if (view.value === "playlists") return rankPaletteEntries(text, playlists.value, 100);
  const ranked = rankPaletteEntries(text, commands.value, text ? 8 : 60);
  const items = [...quickActions(text, { ready: props.player.ready }), ...ranked];
  if (text.length >= 2) {
    if (props.mode === "connect") items.push(...results.value);
    else
      items.push({
        id: "searchWeb",
        title: `Search for “${text.slice(0, 80)}”`,
        subtitle: "Shows results in the player",
        group: "Results",
        icon: "search",
        action: { kind: "searchWeb", query: text }
      });
  }
  return items;
});

const placeholder = computed(() =>
  view.value === "playlists"
    ? "Add to which playlist?"
    : props.mode === "connect"
      ? "Type a command, or search songs, albums and playlists"
      : "Type a command or search"
);
const activeEntry = computed(() => entries.value[active.value]);
const emptyText = computed(() => {
  if (view.value === "playlists") return playlistsLoading.value ? "Loading your playlists…" : message.value ? "" : "No playlists you can add to.";
  return searching.value ? "Searching…" : "No matching commands.";
});

function showsGroup(index: number): boolean {
  return index === 0 || entries.value[index - 1].group !== entries.value[index].group;
}

watch(query, value => {
  active.value = 0;
  if (view.value !== "commands") return;
  message.value = "";
  if (searchTimer) clearTimeout(searchTimer);
  const text = value.trim();
  const generation = ++searchGeneration;
  if (props.mode !== "connect" || text.length < 2) {
    results.value = [];
    searching.value = false;
    return;
  }
  searching.value = true;
  searchTimer = setTimeout(async () => {
    try {
      const result = await playback.search(text);
      if (generation === searchGeneration) results.value = searchResultEntries(result, 8);
    } catch {
      if (generation === searchGeneration) results.value = [];
    } finally {
      if (generation === searchGeneration) searching.value = false;
    }
  }, 250);
});

watch(active, index => {
  void nextTick(() => document.getElementById(optionId(index))?.scrollIntoView({ block: "nearest" }));
});

function openPalette(initialQuery = "") {
  if (open.value) {
    if (initialQuery) query.value = initialQuery;
    return input.value?.focus();
  }
  if (closeTimer) clearTimeout(closeTimer);
  returnFocus = document.activeElement;
  view.value = "commands";
  query.value = typeof initialQuery === "string" ? initialQuery.slice(0, 80) : "";
  message.value = "";
  results.value = [];
  active.value = 0;
  open.value = true;
  bridge.palette?.setOverlay?.(true);
  emit("openChange", true);
  void bridge.sleepTimer
    ?.getStatus?.()
    .then(status => status && (sleepStatus.value = status))
    .catch((): void => undefined);
  void nextTick(() => input.value?.focus());
}

function closePalette() {
  if (!open.value) return;
  if (closeTimer) clearTimeout(closeTimer);
  if (searchTimer) clearTimeout(searchTimer);
  searchGeneration++;
  open.value = false;
  bridge.palette?.setOverlay?.(false);
  emit("openChange", false);
  if (returnFocus instanceof HTMLElement && returnFocus.isConnected) returnFocus.focus();
  returnFocus = null;
}

async function showPlaylists() {
  view.value = "playlists";
  query.value = "";
  message.value = "";
  playlists.value = [];
  playlistsLoading.value = true;
  try {
    const result = await bridge.playlists?.listWritable?.();
    if (!open.value || view.value !== "playlists") return;
    if (!result) message.value = "Playlists are not available.";
    else if ("value" in result) playlists.value = playlistEntries(result.value);
    else message.value = result.message;
  } catch {
    message.value = "Your playlists could not be loaded.";
  } finally {
    playlistsLoading.value = false;
  }
}

async function run(entry: PaletteEntry | undefined) {
  if (!entry) return;
  const action = entry.action;
  switch (action.kind) {
    case "player":
      playback.execute(action.command);
      return closePalette();
    case "host":
      closePalette();
      return emit("host", action.action);
    case "openSettings":
      closePalette();
      return window.spotlight.openSettingsWindow();
    case "toggleSmallDisplay":
      closePalette();
      return window.spotlight.smallDisplay.setMode(!props.smallDisplay);
    case "toggleCompact":
      closePalette();
      return window.spotlight.appearance.setCompact(true);
    case "chooseTheme":
      closePalette();
      return window.spotlight.appearance.chooseTheme();
    case "setTheme":
      bridge.appearance?.setTheme?.(action.themeId);
      return closePalette();
    case "sleepTimer":
      bridge.sleepTimer?.start?.(action.request);
      return closePalette();
    case "cancelSleepTimer":
      bridge.sleepTimer?.cancel?.();
      return closePalette();
    case "playUri":
      playback.execute({ type: "playUri", uri: action.uri });
      return closePalette();
    case "searchWeb":
      closePalette();
      void playback.search(action.query).catch((): null => null);
      return;
    case "pickPlaylist":
      return showPlaylists();
    case "addToPlaylist": {
      message.value = `Adding to ${action.title}…`;
      try {
        const result = await bridge.playlists?.addCurrent?.(action.playlistUri);
        if (!result) message.value = "Playlists are not available.";
        else if ("value" in result) {
          message.value = `Added${result.value.title ? ` “${result.value.title}”` : ""} to ${action.title}.`;
          closeTimer = setTimeout(closePalette, 1200);
        } else message.value = result.message;
      } catch {
        message.value = "The song could not be added.";
      }
      return;
    }
  }
}

function keydown(event: KeyboardEvent) {
  const count = entries.value.length;
  switch (event.key) {
    case "ArrowDown":
      event.preventDefault();
      if (count) active.value = (active.value + 1) % count;
      break;
    case "ArrowUp":
      event.preventDefault();
      if (count) active.value = (active.value - 1 + count) % count;
      break;
    case "Home":
      if (event.ctrlKey || !query.value) {
        event.preventDefault();
        active.value = 0;
      }
      break;
    case "End":
      if (event.ctrlKey || !query.value) {
        event.preventDefault();
        active.value = Math.max(0, count - 1);
      }
      break;
    case "PageDown":
      event.preventDefault();
      active.value = Math.min(Math.max(0, count - 1), active.value + 6);
      break;
    case "PageUp":
      event.preventDefault();
      active.value = Math.max(0, active.value - 6);
      break;
    case "Enter":
      event.preventDefault();
      void run(activeEntry.value);
      break;
    case "Escape":
      event.preventDefault();
      event.stopPropagation();
      closePalette();
      break;
    case "Backspace":
      if (view.value === "playlists" && !query.value) {
        event.preventDefault();
        view.value = "commands";
        message.value = "";
      }
      break;
    case "Tab":
      // Focus stays in the field; Tab moves through the options like the arrow keys.
      event.preventDefault();
      if (count) active.value = (active.value + (event.shiftKey ? count - 1 : 1)) % count;
      break;
  }
}

function globalKeydown(event: KeyboardEvent) {
  if (!props.shortcut || !isPaletteShortcut(event, mac)) return;
  event.preventDefault();
  if (open.value) closePalette();
  else openPalette();
}

let removeOpen: (() => void) | undefined;
let removeStatus: (() => void) | undefined;
onMounted(() => {
  window.addEventListener("keydown", globalKeydown, true);
  removeOpen = bridge.palette?.onOpen?.(() => openPalette());
  removeStatus = bridge.sleepTimer?.onStatus?.(status => (sleepStatus.value = status));
});
onBeforeUnmount(() => {
  window.removeEventListener("keydown", globalKeydown, true);
  removeOpen?.();
  removeStatus?.();
  if (searchTimer) clearTimeout(searchTimer);
  if (closeTimer) clearTimeout(closeTimer);
  if (open.value) bridge.palette?.setOverlay?.(false);
});

defineExpose({ openPalette, closePalette });
</script>

<template>
  <div v-if="open" class="palette-backdrop" @mousedown.self="closePalette">
    <section class="palette" role="dialog" aria-modal="true" aria-label="Command palette">
      <div class="field">
        <button v-if="view === 'playlists'" class="back" aria-label="Back to commands" @click="view = 'commands'">
          <span class="material-symbols-outlined" aria-hidden="true">arrow_back</span>
        </button>
        <span v-else class="material-symbols-outlined lead" aria-hidden="true">search</span>
        <input
          ref="input"
          v-model="query"
          type="text"
          role="combobox"
          aria-autocomplete="list"
          :aria-expanded="entries.length > 0"
          :aria-controls="listId"
          :aria-activedescendant="activeEntry ? optionId(active) : undefined"
          :aria-label="placeholder"
          :placeholder="placeholder"
          spellcheck="false"
          autocomplete="off"
          maxlength="180"
          @keydown="keydown"
        />
        <kbd class="shortcut">{{ shortcutLabel }}</kbd>
      </div>
      <div :id="listId" ref="list" class="options" role="listbox" :aria-label="view === 'playlists' ? 'Playlists' : 'Commands and results'">
        <template v-for="(entry, index) in entries" :key="entry.id">
          <div v-if="showsGroup(index)" class="group" role="presentation">{{ entry.group }}</div>
          <div
            :id="optionId(index)"
            class="option"
            role="option"
            :aria-selected="index === active"
            @mousemove="active = index"
            @mousedown.prevent
            @click="run(entry)"
          >
            <img v-if="entry.artworkUrl" class="art" :src="entry.artworkUrl" alt="" referrerpolicy="no-referrer" draggable="false" />
            <span v-else class="material-symbols-outlined icon" aria-hidden="true">{{ entry.icon }}</span>
            <span class="copy">
              <span class="title">{{ entry.title }}</span>
              <span v-if="entry.subtitle" class="subtitle">{{ entry.subtitle }}</span>
            </span>
            <span v-if="index === active" class="material-symbols-outlined enter" aria-hidden="true">keyboard_return</span>
          </div>
        </template>
        <p v-if="!entries.length && emptyText" class="empty">{{ emptyText }}</p>
      </div>
      <footer>
        <span class="status" role="status" aria-live="polite">{{ message || (searching ? "Searching…" : "") }}</span>
        <span class="keys" aria-hidden="true"><kbd>↑</kbd><kbd>↓</kbd> choose <kbd>Enter</kbd> run <kbd>Esc</kbd> close</span>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.palette-backdrop {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  justify-content: center;
  align-items: flex-start;
  padding: max(48px, 12vh) 16px 16px;
  background: color-mix(in srgb, var(--bg) 55%, transparent);
  backdrop-filter: blur(6px);
}
.palette {
  width: min(620px, 100%);
  max-height: min(560px, 100%);
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  border-radius: 16px;
  border: 1px solid var(--border-strong);
  background: var(--bg-elevated);
  color: var(--text);
  box-shadow: 0 24px 72px #00000085;
  overflow: hidden;
  animation: palette-in 140ms ease-out;
}
@keyframes palette-in {
  from {
    opacity: 0;
    transform: translateY(-6px) scale(0.985);
  }
}
.field {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border);
}
.lead {
  color: var(--text-faint);
  padding: 0 4px;
}
.back {
  width: 36px;
  height: 36px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--text-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.back:hover {
  background: var(--surface-hover);
  color: var(--text);
}
input {
  flex: 1;
  min-width: 0;
  height: 40px;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: 16px;
}
input::placeholder {
  color: var(--text-faint);
}
kbd {
  font: inherit;
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text-muted);
}
.options {
  overflow: auto;
  padding: 6px;
  overscroll-behavior: contain;
}
.group {
  padding: 10px 10px 4px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--text-faint);
}
.option {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 44px;
  padding: 6px 10px;
  border-radius: 10px;
  cursor: pointer;
}
.option[aria-selected="true"] {
  background: var(--accent-soft, var(--surface-hover));
  box-shadow: inset 3px 0 0 var(--accent);
}
.icon {
  width: 32px;
  text-align: center;
  color: var(--text-muted);
  font-size: 20px;
}
.option[aria-selected="true"] .icon {
  color: var(--accent);
}
.art {
  width: 32px;
  height: 32px;
  border-radius: 6px;
  object-fit: cover;
  flex: none;
}
.copy {
  flex: 1;
  min-width: 0;
  display: grid;
}
.copy > span {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.title {
  font-size: 14px;
}
.subtitle {
  font-size: 12px;
  color: var(--text-muted);
}
.enter {
  font-size: 16px;
  color: var(--text-faint);
}
.empty {
  margin: 12px 10px;
  color: var(--text-muted);
  font-size: 14px;
}
footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 8px 12px;
  border-top: 1px solid var(--border);
  font-size: 12px;
  color: var(--text-faint);
}
.status {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-muted);
}
.keys {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: none;
}
@media (max-width: 520px) {
  .keys,
  .shortcut {
    display: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  .palette {
    animation: none;
  }
}
</style>
