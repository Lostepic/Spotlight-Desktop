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
    <SettingSection label="Lyrics">
      <SettingRow id="lyricsEnabled">
        <SettingToggle v-model="s.lyricsEnabled" @change="s.settingsChanged" />
      </SettingRow>
    </SettingSection>

    <SettingSection label="Listening stats">
      <SettingRow id="historyEnabled">
        <SettingToggle v-model="s.historyEnabled" @change="s.settingsChanged" />
      </SettingRow>
      <SettingRow id="history" :description="s.historySummaryText">
        <template #below>
          <div class="cluster">
            <button type="button" class="btn small" @click="s.exportHistory('csv')">
              <span class="material-symbols-outlined" aria-hidden="true">download</span>Export CSV
            </button>
            <button type="button" class="btn small" @click="s.exportHistory('json')">
              <span class="material-symbols-outlined" aria-hidden="true">data_object</span>Export JSON
            </button>
            <button type="button" class="btn small danger" :disabled="!s.historySummary?.plays" @click="s.clearHistory">
              <span class="material-symbols-outlined" aria-hidden="true">delete</span>Clear history…
            </button>
          </div>
          <p v-if="s.historyMessage" class="message" role="status">{{ s.historyMessage }}</p>
        </template>
      </SettingRow>
    </SettingSection>

    <SettingSection label="Sleep timer">
      <SettingRow id="sleepTimerFadeSeconds" wide>
        <template #description>The volume fades out over this time before the sleep timer pauses. Off pauses straight away.</template>
        <SettingSlider
          v-model="s.sleepTimerFadeSeconds"
          :min="0"
          :max="120"
          :step="5"
          :format="value => (value ? `${value} s` : 'Off')"
          @change="s.settingsChanged"
        />
      </SettingRow>
    </SettingSection>
  </div>
</template>

<style scoped>
.message {
  margin: var(--space-3) 0 0;
  color: var(--text-muted);
  font-size: var(--text-sm);
}
</style>
