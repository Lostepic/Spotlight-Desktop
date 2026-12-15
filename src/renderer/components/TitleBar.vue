<script setup lang="ts">
import { onBeforeUnmount, ref } from "vue";
import { useMemoryState } from "../memory-state";

const props = defineProps({
  title: {
    type: String,
    default: null
  },
  icon: {
    type: String,
    default: null
  },
  iconFile: {
    type: String,
    default: null
  },
  hasHomeButton: Boolean,
  hasOpenInBrowserButton: Boolean,
  hasSettingsButton: Boolean,
  hasMinimizeButton: Boolean,
  hasMaximizeButton: Boolean,
  centerTitleText: Boolean,
  isMainWindow: {
    type: Boolean,
    default: false
  }
});

const minimizeWindow = window.spotlight.minimizeWindow;
const maximizeWindow = window.spotlight.maximizeWindow;
const restoreWindow = window.spotlight.restoreWindow;
const closeWindow = window.spotlight.closeWindow;

const openSettingsWindow = window.spotlight.openSettingsWindow;
const navigateToDefault = window.spotlight.playerViewNavigateDefault;
const openCurrentSongInBrowser = window.spotlight.openCurrentSongInBrowser;

const windowControlsOverlay = window.navigator.windowControlsOverlay;
const wcoVisible = ref(windowControlsOverlay?.visible ?? false);
const windowMaximized = ref(false);
const windowFullscreen = ref(false);

const removeWindowEventListener = window.spotlight.handleWindowEvents((_event, state) => {
  windowMaximized.value = state.maximized;
  windowFullscreen.value = state.fullscreen;
});

const updateWindowControlsOverlay = (event: { visible: boolean }) => {
  wcoVisible.value = event.visible;
};
windowControlsOverlay?.addEventListener("geometrychange", updateWindowControlsOverlay);

onBeforeUnmount(() => {
  removeWindowEventListener();
});

function restartApplicationForUpdate() {
  window.spotlight.restartApplicationForUpdate();
}

const memory = useMemoryState(props.isMainWindow);
</script>

<template>
  <div v-if="!windowFullscreen" class="titlebar">
    <div class="left">
      <div class="title">
        <span v-if="icon" class="icon material-symbols-outlined">{{ icon }}</span>
        <img v-if="iconFile" class="icon" :src="iconFile" />
        <p v-if="title && !centerTitleText" class="title-text">{{ title }}{{ memory.playerViewUnresponsive ? " (Unresponsive)" : "" }}</p>
      </div>
    </div>
    <div v-if="title && centerTitleText" class="center">
      <p class="title-text">{{ title }}{{ memory.playerViewUnresponsive ? " (Unresponsive)" : "" }}</p>
    </div>
    <div class="right">
      <div v-if="isMainWindow" class="update-buttons">
        <button
          v-if="memory.updateState === 'ready'"
          class="app-button update-button"
          tabindex="1"
          title="Update ready! Click to restart"
          @click="restartApplicationForUpdate"
        >
          <span class="material-symbols-outlined">upgrade</span>
        </button>
      </div>
      <div class="app-buttons">
        <slot name="app-buttons"></slot>
        <button v-if="hasHomeButton" class="app-button" tabindex="2" @click="navigateToDefault">
          <span class="material-symbols-outlined">home</span>
        </button>
        <button v-if="hasOpenInBrowserButton" class="app-button" tabindex="3" title="Open current song in browser" @click="openCurrentSongInBrowser">
          <span class="material-symbols-outlined">open_in_new</span>
        </button>
        <button v-if="hasSettingsButton" class="app-button" tabindex="3" @click="openSettingsWindow">
          <span class="material-symbols-outlined">settings</span>
        </button>
      </div>
      <div v-if="!wcoVisible" class="windows-action-buttons">
        <button v-if="hasMinimizeButton" class="action-button window-minimize" tabindex="4" @click="minimizeWindow">
          <span class="material-symbols-outlined">remove</span>
        </button>
        <button v-if="hasMaximizeButton && !windowMaximized" class="action-button window-maximize" tabindex="5" @click="maximizeWindow">
          <span class="material-symbols-outlined">square</span>
        </button>
        <button v-if="hasMinimizeButton && windowMaximized" class="action-button window-restore" tabindex="6" @click="restoreWindow">
          <span class="material-symbols-outlined">filter_none</span>
        </button>
        <button class="action-button window-close" tabindex="7" @click="closeWindow">
          <span class="material-symbols-outlined">close</span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.titlebar {
  left: env(titlebar-area-x, 0);
  width: env(titlebar-area-width, 100%);
  height: 36px;
  user-select: none;
  -webkit-app-region: drag;
  background: var(--titlebar, var(--bg));
  border-bottom: 1px solid var(--border);
  color: var(--text);
  display: flex;
  align-items: center;
  justify-content: space-between;
  position: relative;
}

.titlebar .left,
.titlebar .right {
  display: flex;
  align-items: center;
  justify-content: center;
}

.titlebar .left {
  margin-left: 4px;
}

.titlebar .right .app-buttons {
  display: flex;
  flex-direction: row;
  margin-right: 16px;
}

.title {
  display: flex;
  align-items: center;
  justify-content: center;
}

.title .icon {
  margin-left: 8px;
  margin-right: 8px;
  font-size: 13px;
  font-variation-settings:
    "FILL" 0,
    "wght" 100,
    "GRAD" 0,
    "opsz" 24;
  width: 16px;
  height: 16px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.title .icon.material-symbols-outlined {
  font-size: 18px;
}

.title-text {
  font-family: "Work Sans", sans-serif;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  font-size: 13px;
  font-weight: 550;
  letter-spacing: 0.01em;
  color: var(--text);
}

.app-button {
  margin-right: 4px;
  height: 28px;
  width: 28px;
  background: none;
  color: var(--text-muted);
  display: flex;
  align-items: center;
  justify-content: center;
  -webkit-app-region: no-drag;
  border: none;
  border-radius: 6px;
  font-variation-settings:
    "FILL" 0,
    "wght" 200,
    "GRAD" 0,
    "opsz" 28;
  cursor: pointer;
}

.app-button:hover {
  background-color: var(--surface-hover);
  color: var(--text);
}

.app-button > .material-symbols-outlined {
  font-size: 20px;
}

.app-buttons .divider {
  margin: 2px 4px;
  position: relative;
}

.app-buttons .divider:not(:last-child) {
  margin: 2px 4px 2px 1px;
  position: relative;
}

.app-buttons .divider:after {
  content: "";
  position: absolute;
  border-left: 1px solid var(--border-strong);
  right: 0;
  height: 100%;
}

.action-button {
  width: 40px;
  height: 36px;
  background: none;
  color: var(--text-muted);
  display: flex;
  align-items: center;
  justify-content: center;
  -webkit-app-region: no-drag;
  border: none;
  font-variation-settings:
    "FILL" 0,
    "wght" 100,
    "GRAD" 0,
    "opsz" 24;
}

.action-button:hover {
  background-color: var(--surface-hover);
  color: var(--text);
}

.action-button > .material-symbols-outlined {
  font-size: 24px;
}

.windows-action-buttons {
  display: flex;
  margin-left: 8px;
}

.window-restore > .material-symbols-outlined {
  transform: rotate(180deg);
}

.window-close:hover {
  background-color: #e81123;
  color: #fff;
}

.update-button {
  color: var(--accent);
  margin-right: 24px;
}
</style>
