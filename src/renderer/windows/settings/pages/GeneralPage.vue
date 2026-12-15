<script setup lang="ts">
import SettingSection from "../components/SettingSection.vue";
import SettingRow from "../components/SettingRow.vue";
import SettingToggle from "../components/SettingToggle.vue";
import { useSettings } from "../state";

const s = useSettings();
</script>

<template>
  <div>
    <SettingSection label="Startup">
      <SettingRow id="startOnBoot">
        <SettingToggle v-model="s.startOnBoot" @change="s.settingsChanged" />
      </SettingRow>
      <SettingRow id="startMinimized">
        <SettingToggle v-model="s.startMinimized" @change="s.settingsChanged" />
      </SettingRow>
      <SettingRow v-if="!s.platform.isDarwin" id="hideToTrayOnClose">
        <SettingToggle v-model="s.hideToTrayOnClose" @change="s.settingsChanged" />
      </SettingRow>
    </SettingSection>

    <SettingSection label="Notifications">
      <SettingRow id="showNotificationOnSongChange">
        <SettingToggle v-model="s.showNotificationOnSongChange" @change="s.settingsChanged" />
      </SettingRow>
    </SettingSection>

    <SettingSection label="System">
      <SettingRow id="disableHardwareAcceleration" restart>
        <SettingToggle v-model="s.disableHardwareAcceleration" @change="s.settingChangedRequiresRestart" />
      </SettingRow>
      <SettingRow id="localTelemetryEnabled">
        <SettingToggle v-model="s.localTelemetryEnabled" @change="s.settingsChanged" />
      </SettingRow>
    </SettingSection>
  </div>
</template>
