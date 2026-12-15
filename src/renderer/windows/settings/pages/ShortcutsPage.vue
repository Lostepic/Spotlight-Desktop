<script setup lang="ts">
import SettingSection from "../components/SettingSection.vue";
import SettingRow from "../components/SettingRow.vue";
import SettingSlider from "../components/SettingSlider.vue";
import KeybindField from "../components/KeybindField.vue";
import { useSettings } from "../state";

const s = useSettings();
type ShortcutKey = keyof typeof s.shortcutValues;
const groups: Array<{ label: string; items: Array<{ key: ShortcutKey; id: string }> }> = [
  {
    label: "Playback",
    items: [
      { key: "playPause", id: "shortcutPlayPause" },
      { key: "next", id: "shortcutNext" },
      { key: "previous", id: "shortcutPrevious" },
      { key: "toggleLike", id: "shortcutToggleLike" },
      { key: "shuffle", id: "shortcutShuffle" },
      { key: "repeat", id: "shortcutRepeat" }
    ]
  },
  {
    label: "Volume",
    items: [
      { key: "volumeUp", id: "shortcutVolumeUp" },
      { key: "volumeDown", id: "shortcutVolumeDown" }
    ]
  },
  {
    label: "Navigation",
    items: [
      { key: "navigateBack", id: "shortcutNavigateBack" },
      { key: "navigateForward", id: "shortcutNavigateForward" }
    ]
  }
];
const palette = s.platform.isDarwin ? ["⌘", "K"] : ["Ctrl", "K"];
</script>

<template>
  <div>
    <p class="intro">
      Shortcuts work everywhere, even when Spotlight is in the background. Select a shortcut and press the new keys; <kbd>Esc</kbd> cancels and
      <kbd>Backspace</kbd> clears it.
    </p>
    <SettingSection v-for="group in groups" :key="group.label" :label="group.label">
      <SettingRow v-for="item in group.items" :id="item.id" :key="item.key">
        <template v-if="s.shortcutFailed(item.key)" #description>
          <span class="failed">Could not register this shortcut. Another app may already use it.</span>
        </template>
        <KeybindField v-model="s.shortcutValues[item.key]" :failed="s.shortcutFailed(item.key)" @change="s.settingsChanged" />
      </SettingRow>
      <SettingRow v-if="group.label === 'Volume'" id="shortcutsVolumeDelta" wide>
        <SettingSlider v-model="s.shortcutsVolumeDelta" :min="1" :max="20" :format="value => `${value}%`" @change="s.settingsChanged" />
      </SettingRow>
    </SettingSection>
    <SettingSection label="In the player window">
      <SettingRow id="commandPalette">
        <span class="keys" aria-label="Shortcut"
          ><kbd v-for="key in palette" :key="key">{{ key }}</kbd></span
        >
      </SettingRow>
    </SettingSection>
  </div>
</template>

<style scoped>
.intro {
  margin: 0 var(--space-2) var(--space-7);
  color: var(--text-muted);
  font-size: var(--text-sm);
  line-height: var(--leading-normal);
}
.failed {
  color: var(--danger);
}
.keys {
  display: inline-flex;
  gap: var(--space-2);
}
kbd {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 24px;
  height: 22px;
  padding: 0 var(--space-3);
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-strong);
  border-bottom-width: 2px;
  background: var(--surface);
  color: var(--text);
  font-family: var(--font-sans);
  font-size: var(--text-xs);
  font-weight: var(--weight-semibold);
}
</style>
