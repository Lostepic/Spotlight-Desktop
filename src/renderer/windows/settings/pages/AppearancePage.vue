<script setup lang="ts">
import { ref } from "vue";
import { THEMES } from "~shared/themes";
import { TrayIconStyle } from "~shared/store/schema";
import SettingSection from "../components/SettingSection.vue";
import SettingRow from "../components/SettingRow.vue";
import SettingToggle from "../components/SettingToggle.vue";
import SettingSlider from "../components/SettingSlider.vue";
import SegmentedControl from "../components/SegmentedControl.vue";
import { THEME_PREVIEWS } from "../catalog";
import { useSettings } from "../state";

const s = useSettings();
const tiles = ref<HTMLButtonElement[]>([]);
const fileInput = ref<HTMLInputElement | null>(null);

function themeKeydown(event: KeyboardEvent, index: number) {
  const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
  if (!step) return;
  event.preventDefault();
  const next = (index + step + THEMES.length) % THEMES.length;
  s.setTheme(THEMES[next].id);
  tiles.value[next]?.focus();
}
function fileChosen(event: Event) {
  const input = event.target as HTMLInputElement;
  s.setCustomCSSFile(input.files?.[0] ?? null);
  input.value = "";
}
const fileName = (path: string | null) => (path ? (path.split(/[\\/]/).pop() ?? path) : "");
const trayOptions = [
  { value: TrayIconStyle.Auto, label: "Auto" },
  { value: TrayIconStyle.White, label: "White" },
  { value: TrayIconStyle.Black, label: "Black" }
];
</script>

<template>
  <div>
    <SettingSection label="Theme">
      <div class="theme-picker" data-setting="themePreset">
        <div class="theme-grid" role="radiogroup" aria-label="Theme">
          <button
            v-for="(theme, index) in THEMES"
            :key="theme.id"
            ref="tiles"
            type="button"
            role="radio"
            class="theme-tile"
            :class="{ selected: s.themePreset === theme.id }"
            :aria-checked="s.themePreset === theme.id"
            :tabindex="s.themePreset === theme.id ? 0 : -1"
            :aria-description="theme.description"
            @click="s.setTheme(theme.id)"
            @keydown="themeKeydown($event, index)"
          >
            <span
              class="preview"
              aria-hidden="true"
              :style="{
                '--p-bg': THEME_PREVIEWS[theme.id].bg,
                '--p-elevated': THEME_PREVIEWS[theme.id].elevated,
                '--p-text': THEME_PREVIEWS[theme.id].text,
                '--p-muted': THEME_PREVIEWS[theme.id].muted,
                '--p-accent': THEME_PREVIEWS[theme.id].accent
              }"
            >
              <span class="p-side"><i></i><i></i><i></i></span>
              <span class="p-main">
                <span class="p-art"></span>
                <span class="p-lines"><i></i><i></i></span>
                <span class="p-bar"><span class="p-play"></span><span class="p-progress"></span></span>
              </span>
            </span>
            <span class="theme-name">
              <span>{{ theme.name }}</span>
              <span v-if="s.themePreset === theme.id" class="material-symbols-outlined check filled" aria-hidden="true">check_circle</span>
            </span>
          </button>
        </div>
      </div>
      <SettingRow id="artworkTint">
        <SettingToggle v-model="s.artworkTint" @change="s.settingsChanged" />
      </SettingRow>
    </SettingSection>

    <SettingSection label="Size">
      <SettingRow id="zoom" wide>
        <SettingSlider v-model="s.zoom" :min="50" :max="200" :step="10" :format="value => `${value}%`" @change="s.settingsChanged" />
      </SettingRow>
    </SettingSection>

    <SettingSection label="Advanced">
      <SettingRow id="customCSSEnabled">
        <SettingToggle v-model="s.customCSSEnabled" @change="s.settingsChanged" />
      </SettingRow>
      <SettingRow v-if="s.customCSSEnabled" id="customCSSPath" indented wide :description="s.customCSSPath ?? 'No file chosen.'">
        <input ref="fileInput" class="visually-hidden" type="file" accept=".css,text/css" tabindex="-1" aria-hidden="true" @change="fileChosen" />
        <button type="button" class="btn small" @click="fileInput?.click()">
          <span class="material-symbols-outlined" aria-hidden="true">folder_open</span>{{ s.customCSSPath ? "Change…" : "Choose file…" }}
        </button>
        <button
          v-if="s.customCSSPath"
          type="button"
          class="btn small ghost"
          :aria-label="`Remove ${fileName(s.customCSSPath)}`"
          @click="s.setCustomCSSFile(null)"
        >
          Remove
        </button>
      </SettingRow>
      <SettingRow v-if="s.platform.isLinux" id="trayIconStyle" wide>
        <SegmentedControl v-model="s.trayIconStyle" :options="trayOptions" @change="s.settingsChanged" />
      </SettingRow>
    </SettingSection>
  </div>
</template>

<style scoped>
.theme-picker {
  padding: var(--space-5) var(--space-6);
  border-bottom: 1px solid var(--border);
}
.theme-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(132px, 100%), 1fr));
  gap: var(--space-4);
}
.theme-tile {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  min-width: 0;
  padding: var(--space-2);
  border: 0;
  border-radius: var(--radius-lg);
  background: transparent;
  cursor: pointer;
  text-align: left;
}
.preview {
  position: relative;
  display: grid;
  grid-template-columns: 26% 1fr;
  aspect-ratio: 16 / 10;
  border-radius: var(--radius-md);
  overflow: hidden;
  background: var(--p-bg);
  box-shadow:
    0 0 0 1px var(--border-strong),
    var(--shadow-sm);
  transition:
    box-shadow var(--duration-normal) var(--ease-standard),
    transform var(--duration-normal) var(--ease-emphasized);
}
.theme-tile:hover .preview {
  transform: translateY(-2px);
}
.theme-tile.selected .preview {
  box-shadow:
    0 0 0 2px var(--bg-elevated),
    0 0 0 4px var(--accent),
    var(--shadow-md);
}
.theme-tile:focus-visible {
  outline: none;
}
.theme-tile:focus-visible .preview {
  box-shadow: var(--focus-ring);
}
.p-side {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 6px;
  background: var(--p-elevated);
}
.p-side i,
.p-lines i {
  display: block;
  height: 4px;
  border-radius: 2px;
  background: var(--p-muted);
  opacity: 0.6;
}
.p-side i:first-child {
  background: var(--p-accent);
  opacity: 1;
}
.p-main {
  display: grid;
  grid-template-columns: 34% 1fr;
  grid-template-rows: 1fr auto;
  gap: 6px;
  padding: 8px;
}
.p-art {
  border-radius: 4px;
  background: linear-gradient(135deg, var(--p-accent), color-mix(in srgb, var(--p-accent) 30%, var(--p-bg)));
}
.p-lines {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 5px;
}
.p-lines i:first-child {
  width: 80%;
  background: var(--p-text);
  opacity: 0.9;
}
.p-lines i:last-child {
  width: 55%;
}
.p-bar {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  gap: 6px;
}
.p-play {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--p-accent);
}
.p-progress {
  flex: 1;
  height: 3px;
  border-radius: 2px;
  background: linear-gradient(90deg, var(--p-accent) 0 40%, color-mix(in srgb, var(--p-muted) 50%, transparent) 40%);
}
.theme-name {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: 0 var(--space-1);
  color: var(--text);
  font-size: var(--text-sm);
  font-weight: var(--weight-semibold);
}
.check {
  color: var(--accent);
  font-size: 18px;
}
@container setting-card (max-width: 540px) {
  .theme-picker {
    padding-inline: var(--space-5);
  }
  .theme-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
