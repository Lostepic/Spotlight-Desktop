<script setup lang="ts">
import { computed } from "vue";
import logo from "~assets/icons/spotlight.png";
import SettingSection from "../components/SettingSection.vue";
import SettingRow from "../components/SettingRow.vue";
import { useSettings } from "../state";

declare const SPOTLIGHT_GIT_COMMIT_HASH: string;
declare const SPOTLIGHT_GIT_BRANCH: string;

const s = useSettings();
const commit = SPOTLIGHT_GIT_COMMIT_HASH.substring(0, 7);
const branch = SPOTLIGHT_GIT_BRANCH;
const busy: Record<string, string> = { checking: "Checking for updates…", downloading: "Downloading update…", restarting: "Restarting to install…" };
const progress = computed(() => busy[s.updateState ?? ""] ?? "");
const updateText = computed(() => {
  if (progress.value) return progress.value;
  switch (s.updateState) {
    case "current":
      return "You're up to date.";
    case "ready":
      return "An update is ready to install.";
    case "error":
      return "Update failed. Try again or download the latest release.";
    case "disabled":
      return "Updates are managed manually. This copy has no update feed, so download new versions from the releases page.";
    default:
      return "Updates are checked automatically.";
  }
});
</script>

<template>
  <div>
    <section class="hero">
      <img class="hero-logo" :src="logo" alt="" />
      <h2 class="hero-name">Spotlight Desktop</h2>
      <p class="hero-version tabular">Version {{ s.appVersion }}</p>
      <p class="hero-tagline">An independent desktop client for Spotify. Not affiliated with or endorsed by Spotify.</p>
    </section>

    <SettingSection label="Updates">
      <SettingRow id="updates" :description="updateText">
        <template #title-extra>
          <span v-if="progress" class="material-symbols-outlined spin progress" aria-hidden="true">progress_activity</span>
        </template>
        <button v-if="s.updateState === 'ready'" type="button" class="btn primary small update-button" @click="s.restartApplicationForUpdate">
          <span class="material-symbols-outlined" aria-hidden="true">upgrade</span>Restart to update
        </button>
        <button
          v-else-if="s.updateState && s.updateState !== 'disabled'"
          type="button"
          class="btn small update-check-button"
          :disabled="!!progress"
          @click="s.checkForUpdates"
        >
          <span class="material-symbols-outlined" aria-hidden="true">update</span>{{ s.updateState === "error" ? "Try again" : "Check for updates" }}
        </button>
        <button v-if="s.updateState === 'disabled' || s.updateState === 'error'" type="button" class="btn small repository-button" @click="s.openReleases">
          <span class="material-symbols-outlined" aria-hidden="true">download</span>View latest release
        </button>
      </SettingRow>
    </SettingSection>

    <SettingSection label="Support">
      <SettingRow id="supportLogs">
        <button type="button" class="btn small logs-button" @click="s.openLogsFolder">
          <span class="material-symbols-outlined" aria-hidden="true">folder_open</span>Open logs folder
        </button>
      </SettingRow>
      <SettingRow id="supportDiagnostics">
        <button type="button" class="btn small diagnostics-button" @click="s.exportDiagnostics">
          <span class="material-symbols-outlined" aria-hidden="true">bug_report</span>Export diagnostics
        </button>
      </SettingRow>
      <SettingRow id="supportReset">
        <button type="button" class="btn small danger reset-button" @click="s.resetAllData">
          <span class="material-symbols-outlined" aria-hidden="true">restart_alt</span>Reset all data…
        </button>
      </SettingRow>
      <p v-if="s.maintenanceNote" class="support-note" role="status">{{ s.maintenanceNote }}</p>
    </SettingSection>

    <SettingSection label="Details">
      <SettingRow id="version">
        <template #description>
          <span class="tabular">{{ s.appVersion }}</span><template v-if="branch"> · {{ branch }}</template
          ><template v-if="commit"> · {{ commit }}</template>
        </template>
      </SettingRow>
      <SettingRow title="Source code" description="Created and maintained by AaranCloud.">
        <button type="button" class="btn small repository-button" @click="s.openRepository">
          <span class="material-symbols-outlined" aria-hidden="true">code</span>View source
        </button>
      </SettingRow>
      <SettingRow
        title="Licence"
        description="Free software under the GNU General Public License v3. Built with Electron, Vue and Spotify's Web Playback SDK; their licences ship with the app."
      >
        <span class="licence">GPL-3.0</span>
      </SettingRow>
    </SettingSection>
  </div>
</template>

<style scoped>
.hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-8) var(--space-6);
  margin-bottom: var(--space-8);
  border-radius: var(--radius-xl);
  border: 1px solid var(--border);
  background: radial-gradient(80% 120% at 50% 0%, var(--accent-soft), transparent 70%), var(--bg-elevated);
  text-align: center;
}
@media (max-width: 760px), (max-height: 560px) {
  .hero {
    padding: var(--space-6) var(--space-5);
    margin-bottom: var(--space-7);
  }
  .hero-logo {
    width: 64px !important;
    height: 64px !important;
  }
}
.hero-logo {
  width: 88px;
  height: 88px;
  margin-bottom: var(--space-3);
  filter: drop-shadow(0 10px 24px rgb(0 0 0 / 0.35));
}
.hero-name {
  margin: 0;
  font-size: var(--text-2xl);
  font-weight: var(--weight-bold);
  letter-spacing: -0.01em;
}
.hero-version {
  margin: 0;
  color: var(--text-muted);
  font-weight: var(--weight-semibold);
}
.hero-tagline {
  max-width: 46ch;
  margin: var(--space-3) 0 0;
  color: var(--text-faint);
  font-size: var(--text-sm);
}
.progress {
  font-size: 18px;
  color: var(--accent);
}
.support-note {
  margin: 0;
  padding: var(--space-3) var(--space-5);
  border-top: 1px solid var(--border);
  color: var(--text-muted);
  font-size: var(--text-sm);
}
.licence {
  padding: var(--space-2) var(--space-4);
  border-radius: var(--radius-pill);
  background: var(--surface);
  font-size: var(--text-sm);
  font-weight: var(--weight-semibold);
  white-space: nowrap;
}
</style>
