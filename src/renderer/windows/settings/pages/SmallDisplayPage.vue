<script setup lang="ts">
import SettingSection from "../components/SettingSection.vue";
import SettingRow from "../components/SettingRow.vue";
import SettingToggle from "../components/SettingToggle.vue";
import SettingSlider from "../components/SettingSlider.vue";
import { useSettings } from "../state";

const s = useSettings();
</script>

<template>
  <div>
    <SettingSection label="Window layout" description="Only one of these can be on at a time.">
      <SettingRow id="smallDisplayMode">
        <template #description>
          A touch layout for Echo Show, spacedesk and small secondary screens, with Now Playing, Up Next, Browse and Search. Also available from the tablet
          button in the title bar.
        </template>
        <SettingToggle :model-value="s.smallDisplayMode" @change="s.setSmallDisplayMode" />
      </SettingRow>
      <SettingRow id="compactMode">
        <SettingToggle :model-value="s.compactMode" @change="s.setCompactMode" />
      </SettingRow>
    </SettingSection>
    <SettingSection label="Idle clock">
      <SettingRow id="ambientIdleMinutes" wide>
        <template #description>Show a clock with the last artwork on the Small Display when nothing has played for this long.</template>
        <SettingSlider
          v-model="s.ambientIdleMinutes"
          :min="0"
          :max="120"
          :step="5"
          :format="value => (value ? `${value} min` : 'Off')"
          @change="s.settingsChanged"
        />
      </SettingRow>
    </SettingSection>
  </div>
</template>
