<script setup lang="ts">
import { computed } from "vue";
import UiIconButton from "../../../components/ui/UiIconButton.vue";
import SettingSection from "../components/SettingSection.vue";
import SettingRow from "../components/SettingRow.vue";
import SettingToggle from "../components/SettingToggle.vue";
import StatusBanner from "../components/StatusBanner.vue";
import { useSettings } from "../state";

const s = useSettings();
const serverOn = computed(() => s.companionServerEnabled && s.safeStorageAvailable);
const banner = computed(() => {
  if (!s.safeStorageAvailable)
    return {
      tone: "error" as const,
      title: "Companion server unavailable",
      detail: "Secure storage is unavailable on this system, so pairings cannot be stored."
    };
  if (!s.companionServerEnabled)
    return { tone: "neutral" as const, title: "Companion server is off", detail: "Turn it on to control Spotlight from a Stream Deck or companion app." };
  const count = s.companions.length;
  return {
    tone: "ok" as const,
    title: count ? `${count} companion${count === 1 ? "" : "s"} paired` : "Companion server is on",
    detail: s.companionServerAuthWindowEnabled
      ? "Pairing is open. Start authorization from your Stream Deck plugin or companion app."
      : "Listening on 127.0.0.1:9873."
  };
});
</script>

<template>
  <div>
    <StatusBanner :tone="banner.tone" :title="banner.title" :detail="banner.detail" icon="developer_board" tile="#ef4444">
      <template v-if="serverOn" #actions>
        <button
          type="button"
          class="btn"
          :class="{ primary: !s.companionServerAuthWindowEnabled }"
          @click="s.companionServerAuthWindowEnabled = !s.companionServerAuthWindowEnabled"
        >
          <span class="material-symbols-outlined" aria-hidden="true">{{ s.companionServerAuthWindowEnabled ? "link_off" : "add_link" }}</span>{{
            s.companionServerAuthWindowEnabled ? "Stop pairing" : "Pair a device"
          }}
        </button>
      </template>
    </StatusBanner>

    <SettingSection label="Stream Deck & companions">
      <SettingRow
        id="companionServerEnabled"
        :disabled="!s.safeStorageAvailable"
        :description="s.safeStorageAvailable ? undefined : 'Unavailable because secure storage (safeStorage) is not available on this system.'"
      >
        <SettingToggle v-model="s.companionServerEnabled" :disabled="!s.safeStorageAvailable" @change="s.settingsChanged" />
      </SettingRow>
      <template v-if="serverOn">
        <SettingRow id="companionServerAuthWindowEnabled" indented>
          <SettingToggle v-model="s.companionServerAuthWindowEnabled" />
        </SettingRow>
        <SettingRow id="companionServerCORSWildcardEnabled" indented>
          <SettingToggle v-model="s.companionServerCORSWildcardEnabled" @change="s.settingsChanged" />
        </SettingRow>
        <SettingRow id="companions" indented>
          <template #below>
            <p v-if="s.companionError" class="error-text" role="alert">{{ s.companionError }}</p>
            <p v-else-if="s.companions.length === 0" class="empty">No paired companions yet.</p>
            <ul v-else class="companion-list" aria-label="Paired companions">
              <li v-for="device in s.companions" :key="device.id" class="companion">
                <span class="companion-icon material-symbols-outlined" aria-hidden="true">devices_other</span>
                <span class="companion-text">
                  <span class="name truncate">{{ device.appName }}</span>
                  <span class="meta truncate">{{ device.appId }} · version {{ device.appVersion }}</span>
                </span>
                <UiIconButton icon="link_off" :label="`Remove ${device.appName}`" size="sm" @click="s.revokeCompanion(device.id)" />
              </li>
            </ul>
          </template>
        </SettingRow>
      </template>
    </SettingSection>

    <SettingSection label="OBS & automation">
      <SettingRow id="nowPlayingExportEnabled">
        <SettingToggle v-model="s.nowPlayingExportEnabled" @change="s.settingsChanged" />
      </SettingRow>
    </SettingSection>

    <SettingSection label="Plugins">
      <SettingRow id="pluginManagerEnabled">
        <SettingToggle v-model="s.pluginManagerEnabled" @change="s.settingsChanged" />
      </SettingRow>
      <div v-if="s.pluginManagerEnabled" class="plugins">
        <p v-if="s.plugins.length === 0" class="empty">
          No valid plugin manifests found. Add declarative manifests to the plugins folder in the app data folder.
        </p>
        <article v-for="plugin in s.plugins" :key="plugin.id" class="plugin">
          <h3 class="plugin-name">
            <span class="truncate">{{ plugin.name }}</span><span class="plugin-id truncate">{{ plugin.id }}</span>
          </h3>
          <label v-for="permission in plugin.permissions" :key="permission" class="permission">
            <input
              type="checkbox"
              :checked="s.pluginPermissionGranted(plugin.id, permission)"
              @change="s.setPluginPermission(plugin.id, permission, ($event.target as HTMLInputElement).checked)"
            />
            <span
              >Allow <b>{{ permission }}</b></span
            >
          </label>
        </article>
      </div>
    </SettingSection>
  </div>
</template>

<style scoped>
.empty {
  margin: 0;
  color: var(--text-muted);
  font-size: var(--text-sm);
}
.error-text {
  margin: 0;
  color: var(--danger);
  font-size: var(--text-sm);
}
.companion-list {
  list-style: none;
  margin: 0;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
}
.companion {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  padding: var(--space-3) var(--space-4);
}
.companion + .companion {
  border-top: 1px solid var(--border);
}
.companion-icon {
  color: var(--text-muted);
  font-size: 22px;
}
.companion-text {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-width: 0;
}
.name {
  font-weight: var(--weight-semibold);
}
.meta {
  color: var(--text-muted);
  font-size: var(--text-xs);
}
.plugins {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-4) var(--space-6) var(--space-5);
  border-top: 1px solid var(--border);
}
.plugin {
  padding: var(--space-4);
  border-radius: var(--radius-md);
  background: var(--surface);
}
.plugin-name {
  display: flex;
  align-items: baseline;
  gap: var(--space-3);
  min-width: 0;
  margin: 0 0 var(--space-3);
  font-size: var(--text-md);
}
.plugin-id {
  color: var(--text-faint);
  font-size: var(--text-xs);
  font-weight: var(--weight-regular);
}
.permission {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-height: 32px;
  font-size: var(--text-sm);
  color: var(--text-muted);
  cursor: pointer;
}
.permission input {
  width: 16px;
  height: 16px;
  accent-color: var(--accent);
}
</style>
