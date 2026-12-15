<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, type PropType } from "vue";
import { useMemoryState } from "../memory-state";
import UiMenu from "./ui/UiMenu.vue";
import UiMenuItem from "./ui/UiMenuItem.vue";
import type { TitleAction } from "./title-actions";

// Window title bar shared by every window: logo + title on the left (truncates, never grows the bar), app actions
// and the window controls on the right. The bar is exactly --titlebar-height tall (taller in the touch layout).
// App actions come either from the `actions` prop (preferred: they collapse into a "More" menu when the window is
// narrow or in the touch layout, so the window controls can never be pushed off-screen) or from the
// `app-buttons` slot (always inline, for simple windows).

const props = defineProps({
  title: { type: String, default: null },
  icon: { type: String, default: null },
  iconFile: { type: String, default: null },
  hasOpenInBrowserButton: Boolean,
  hasSettingsButton: Boolean,
  hasMinimizeButton: Boolean,
  hasMaximizeButton: Boolean,
  centerTitleText: Boolean,
  isMainWindow: { type: Boolean, default: false },
  /** App actions shown before the settings button (collapse into a "More" menu when there is no room). */
  actions: { type: Array as PropType<TitleAction[]>, default: (): TitleAction[] => [] },
  /** Touch layout (Small Display): taller bar, 40+ px targets, actions always in the "More" menu. */
  touch: Boolean,
  /** Collapse the actions into the "More" menu below this window width (CSS px). */
  collapseBelow: { type: Number, default: 640 }
});

const minimizeWindow = window.spotlight.minimizeWindow;
const maximizeWindow = window.spotlight.maximizeWindow;
const restoreWindow = window.spotlight.restoreWindow;
const closeWindow = window.spotlight.closeWindow;

const openSettingsWindow = window.spotlight.openSettingsWindow;
const openCurrentSongInBrowser = window.spotlight.openCurrentSongInBrowser;

const windowControlsOverlay = window.navigator.windowControlsOverlay;
const wcoVisible = ref(windowControlsOverlay?.visible ?? false);
const windowMaximized = ref(false);
const windowFullscreen = ref(false);
const windowWidth = ref(window.innerWidth);
const moreOpen = ref(false);
const moreButton = ref<HTMLButtonElement | null>(null);

/** Everything that would sit between the title and the window controls, in display order. */
const allActions = computed<TitleAction[]>(() => {
  const list = [...props.actions];
  if (props.hasOpenInBrowserButton)
    list.push({ id: "open-in-browser", icon: "open_in_new", label: "Open current song in browser", run: () => openCurrentSongInBrowser() });
  if (props.hasSettingsButton) list.push({ id: "settings", icon: "settings", label: "Settings", run: () => openSettingsWindow() });
  return list;
});
/** In the touch layout and in narrow windows only the "More" button is shown (when there is more than one action). */
const collapsed = computed(() => allActions.value.length > 1 && (props.touch || windowWidth.value < props.collapseBelow));

function tooltip(action: TitleAction) {
  return action.shortcut ? `${action.label} (${action.shortcut})` : action.label;
}
function runInline(action: TitleAction, event: MouseEvent) {
  action.run(event.currentTarget as HTMLElement);
}
function runFromMenu(action: TitleAction) {
  // Let the menu close (and return focus) first, then anchor any follow-up menu to the "More" button.
  requestAnimationFrame(() => moreButton.value && action.run(moreButton.value));
}

const removeWindowEventListener = window.spotlight.handleWindowEvents((_event, state) => {
  windowMaximized.value = state.maximized;
  windowFullscreen.value = state.fullscreen;
});
const updateWindowControlsOverlay = (event: { visible: boolean }) => {
  wcoVisible.value = event.visible;
};
const resize = () => (windowWidth.value = window.innerWidth);
windowControlsOverlay?.addEventListener("geometrychange", updateWindowControlsOverlay);
onMounted(() => window.addEventListener("resize", resize));
onBeforeUnmount(() => {
  removeWindowEventListener();
  window.removeEventListener("resize", resize);
});

function restartApplicationForUpdate() {
  window.spotlight.restartApplicationForUpdate();
}

const memory = useMemoryState(props.isMainWindow);
</script>

<template>
  <header v-if="!windowFullscreen" class="titlebar" :class="{ touch }">
    <div class="left">
      <span v-if="icon" class="icon material-symbols-outlined" aria-hidden="true">{{ icon }}</span>
      <img v-if="iconFile" class="icon" :src="iconFile" alt="" draggable="false" />
      <p v-if="title && !centerTitleText" class="title-text">{{ title }}</p>
    </div>
    <div v-if="title && centerTitleText" class="center">
      <p class="title-text">{{ title }}</p>
    </div>
    <div class="right">
      <button
        v-if="isMainWindow && memory.updateState === 'ready'"
        class="app-button update-button"
        aria-label="Update ready: restart to install"
        title="Update ready! Click to restart"
        @click="restartApplicationForUpdate"
      >
        <span class="material-symbols-outlined" aria-hidden="true">upgrade</span>
      </button>
      <div class="app-buttons">
        <slot name="app-buttons"></slot>
        <template v-if="!collapsed">
          <button
            v-for="action in allActions"
            :key="action.id"
            class="app-button"
            :class="`action-${action.id}`"
            :aria-label="action.label"
            :title="tooltip(action)"
            :aria-pressed="action.pressed"
            :aria-haspopup="action.popup"
            @click="runInline(action, $event)"
          >
            <span class="material-symbols-outlined" :class="{ filled: action.pressed }" aria-hidden="true">{{ action.icon }}</span>
          </button>
        </template>
        <template v-else>
          <button
            ref="moreButton"
            class="app-button more-button"
            aria-label="More"
            title="More"
            aria-haspopup="menu"
            :aria-expanded="moreOpen"
            @click="moreOpen = !moreOpen"
          >
            <span class="material-symbols-outlined" aria-hidden="true">more_vert</span>
          </button>
          <UiMenu v-model:open="moreOpen" :anchor="moreButton" label="More" placement="bottom-end" :class="{ 'touch-menu': touch }">
            <UiMenuItem
              v-for="action in allActions"
              :key="action.id"
              :icon="action.icon"
              :hint="action.shortcut"
              :checked="action.pressed"
              @click="runFromMenu(action)"
            >
              {{ action.label }}
            </UiMenuItem>
          </UiMenu>
        </template>
      </div>
      <div v-if="!wcoVisible" class="window-controls">
        <button v-if="hasMinimizeButton" class="action-button window-minimize" aria-label="Minimise" title="Minimise" @click="minimizeWindow">
          <span class="material-symbols-outlined" aria-hidden="true">remove</span>
        </button>
        <button
          v-if="hasMaximizeButton && !windowMaximized"
          class="action-button window-maximize"
          aria-label="Maximise"
          title="Maximise"
          @click="maximizeWindow"
        >
          <span class="material-symbols-outlined" aria-hidden="true">crop_square</span>
        </button>
        <button
          v-if="hasMaximizeButton && windowMaximized"
          class="action-button window-restore"
          aria-label="Restore down"
          title="Restore down"
          @click="restoreWindow"
        >
          <span class="material-symbols-outlined" aria-hidden="true">filter_none</span>
        </button>
        <button class="action-button window-close" aria-label="Close" title="Close" @click="closeWindow">
          <span class="material-symbols-outlined" aria-hidden="true">close</span>
        </button>
      </div>
    </div>
  </header>
</template>

<style scoped>
.titlebar {
  --bar-height: var(--titlebar-height);
  --control-width: 46px;
  --button-size: 30px;
  position: relative;
  z-index: var(--z-titlebar);
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  width: env(titlebar-area-width, 100%);
  height: var(--bar-height);
  min-width: 0;
  overflow: hidden;
  user-select: none;
  -webkit-app-region: drag;
  background: var(--titlebar, var(--bg));
  border-bottom: 1px solid var(--border);
  color: var(--text);
}
/* Touch layout: 40 px is the touch minimum; every pixel counts on 480 px tall screens. */
.titlebar.touch {
  --bar-height: 40px;
  --control-width: 48px;
  --button-size: 44px;
}

.left {
  flex: 1 1 auto;
  min-width: 0;
  height: 100%;
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding-left: var(--space-4);
}
.center {
  position: absolute;
  inset: 0 auto 0 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  max-width: 40%;
  pointer-events: none;
}
.icon {
  flex: none;
  width: 18px;
  height: 18px;
  object-fit: contain;
}
.icon.material-symbols-outlined {
  font-size: 18px;
  color: var(--text-muted);
}
.title-text {
  min-width: 0;
  margin: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: 13px;
  font-weight: var(--weight-semibold);
  letter-spacing: 0.01em;
  line-height: 1;
  color: var(--text);
}

.right {
  flex: none;
  height: 100%;
  display: flex;
  align-items: center;
}
.app-buttons {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  padding-right: var(--space-3);
}
.app-button {
  flex: none;
  width: var(--button-size);
  height: var(--button-size);
  max-height: var(--bar-height);
  padding: 0;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  -webkit-app-region: no-drag;
  transition:
    background var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}
.app-button:hover,
.app-button[aria-expanded="true"] {
  background: var(--surface-hover);
  color: var(--text);
}
.app-button[aria-pressed="true"] {
  color: var(--accent);
}
.app-button > .material-symbols-outlined {
  font-size: 19px;
}
.touch .app-button > .material-symbols-outlined {
  font-size: 24px;
}
.update-button {
  margin-right: var(--space-3);
  color: var(--accent);
}

.window-controls {
  display: flex;
  height: 100%;
}
.action-button {
  flex: none;
  width: var(--control-width);
  height: 100%;
  padding: 0;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 0;
  background: none;
  color: var(--text-muted);
  cursor: pointer;
  -webkit-app-region: no-drag;
  transition:
    background var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}
.action-button:hover {
  background-color: var(--surface-hover);
  color: var(--text);
}
.action-button > .material-symbols-outlined {
  font-size: 20px;
  font-variation-settings:
    "FILL" 0,
    "wght" 300,
    "GRAD" 0,
    "opsz" 20;
}
.window-maximize > .material-symbols-outlined {
  font-size: 18px;
}
.window-restore > .material-symbols-outlined {
  font-size: 16px;
  transform: rotate(180deg);
}
.window-close:hover {
  background-color: #c42b1c;
  color: #fff;
}
.app-button:focus-visible,
.action-button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
</style>

<style>
/* The "More" menu is teleported, so its touch sizing cannot be scoped. */
.ui-popover.touch-menu .ui-menu-item {
  min-height: var(--hit-touch);
  font-size: var(--text-md);
}
</style>
