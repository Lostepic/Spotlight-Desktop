<script setup lang="ts">
import { computed } from "vue";
import SettingSection from "../components/SettingSection.vue";
import SettingRow from "../components/SettingRow.vue";
import SettingToggle from "../components/SettingToggle.vue";
import SettingText from "../components/SettingText.vue";
import SegmentedControl from "../components/SegmentedControl.vue";
import StatusBanner from "../components/StatusBanner.vue";
import { useSettings } from "../state";

const s = useSettings();
const headlineOptions = [
  { value: 0, label: "App name" },
  { value: 1, label: "Artist" },
  { value: 2, label: "Song title" }
];
const banner = computed(() => {
  if (!s.discordPresenceEnabled)
    return { tone: "neutral" as const, title: "Discord presence is off", detail: "Turn it on to show what you are listening to on your profile." };
  switch (s.discordStatus) {
    case "connected":
      return { tone: "ok" as const, title: "Connected to Discord", detail: "Your profile shows the song you are playing." };
    case "connecting":
      return { tone: "neutral" as const, title: "Connecting to Discord…", detail: "Discord needs to be running on this computer." };
    case "not-running":
      return { tone: "warn" as const, title: "Discord is not running", detail: "Spotlight reconnects automatically when Discord starts." };
    default:
      return { tone: "error" as const, title: s.discordStatusText, detail: "Check the Discord application ID below." };
  }
});
const discordIdError = computed(() => (s.discordClientIdValid ? "" : "A Discord application ID is 17 to 20 digits."));
const scrobblers = computed(() => [s.listenBrainzEnabled && "ListenBrainz", s.lastFmEnabled && "Last.fm"].filter(Boolean).join(" and "));
</script>

<template>
  <div>
    <StatusBanner :tone="banner.tone" :title="banner.title" icon="forum" tile="#5865f2">
      <template #detail>
        {{ banner.detail }}
        <template v-if="scrobblers"> Scrobbling to {{ scrobblers }}.</template>
      </template>
      <template #actions>
        <button
          v-if="s.discordPresenceEnabled && (s.discordStatus === 'not-running' || s.discordStatus === 'invalid-client-id')"
          type="button"
          class="btn"
          @click="s.retryDiscordPresence"
        >
          <span class="material-symbols-outlined" aria-hidden="true">refresh</span>Retry
        </button>
        <button type="button" class="btn" :disabled="s.discordTestBusy" @click="s.testDiscordPresence">
          <span class="material-symbols-outlined" aria-hidden="true">visibility</span>Test presence
        </button>
      </template>
    </StatusBanner>
    <p v-if="s.discordTestMessage" class="test-message" role="status">{{ s.discordTestMessage }}</p>

    <SettingSection label="Discord">
      <SettingRow id="discordPresenceEnabled">
        <SettingToggle v-model="s.discordPresenceEnabled" @change="s.settingsChanged" />
      </SettingRow>
      <template v-if="s.discordPresenceEnabled">
        <SettingRow id="discordActivityDisplay" indented wide>
          <SegmentedControl v-model="s.discordActivityDisplay" :options="headlineOptions" @change="s.settingsChanged" />
        </SettingRow>
        <SettingRow id="discordShowPlaybackButton" indented>
          <SettingToggle v-model="s.discordShowPlaybackButton" @change="s.settingsChanged" />
        </SettingRow>
        <SettingRow id="discordShowPaused" indented>
          <SettingToggle v-model="s.discordShowPaused" @change="s.settingsChanged" />
        </SettingRow>
        <SettingRow id="discordClientId" indented wide>
          <template #description>
            Optional: use your own Discord application for the activity name and artwork. Leave empty for the built-in one.
            <a href="#" @click.prevent="s.openHelp('discordDeveloperPortal')">Discord Developer Portal</a>
          </template>
          <SettingText
            v-model="s.discordClientId"
            inputmode="numeric"
            :maxlength="20"
            placeholder="Built-in application"
            :error="discordIdError"
            monospace
            @commit="s.settingsChanged"
          />
        </SettingRow>
      </template>
    </SettingSection>

    <SettingSection label="ListenBrainz">
      <SettingRow id="listenBrainzEnabled">
        <SettingToggle v-model="s.listenBrainzEnabled" @change="s.settingsChanged" />
      </SettingRow>
      <SettingRow
        v-if="s.listenBrainzEnabled"
        id="listenBrainzToken"
        indented
        :disabled="!s.safeStorageAvailable"
        :description="
          !s.safeStorageAvailable
            ? 'Secure storage is unavailable on this system.'
            : s.hasListenBrainzToken
              ? 'Token saved. Enter a new token to replace it.'
              : 'Your operating system encrypts the token on this device.'
        "
      >
        <template #title-extra>
          <span v-if="s.hasListenBrainzToken" class="saved-pill"><span class="material-symbols-outlined" aria-hidden="true">lock</span>Saved</span>
        </template>
        <template #below>
          <form v-if="s.safeStorageAvailable" class="token-controls" @submit.prevent="s.saveListenBrainzToken(s.listenBrainzToken.trim())">
            <input
              v-model="s.listenBrainzToken"
              class="field"
              type="password"
              aria-label="ListenBrainz user token"
              autocomplete="off"
              maxlength="512"
              :placeholder="s.hasListenBrainzToken ? 'Paste a new token to replace it' : 'Paste your user token'"
              :disabled="s.savingToken"
            />
            <button type="submit" class="btn primary small" :disabled="s.savingToken || !s.listenBrainzToken.trim()">Save</button>
            <button v-if="s.hasListenBrainzToken" type="button" class="btn small" :disabled="s.savingToken" @click="s.saveListenBrainzToken(null)">
              Remove
            </button>
          </form>
          <p v-if="s.tokenSaveFailed" class="error-text" role="alert">Unable to update the token. Check your secure storage and try again.</p>
          <p class="hint"><a href="#" @click.prevent="s.openHelp('listenBrainzToken')">Find your ListenBrainz user token</a></p>
        </template>
      </SettingRow>
    </SettingSection>

    <SettingSection label="Last.fm">
      <SettingRow id="lastFmEnabled">
        <SettingToggle v-model="s.lastFmEnabled" @change="s.settingsChanged" />
      </SettingRow>
      <template v-if="s.lastFmEnabled">
        <SettingRow v-if="!s.safeStorageAvailable" id="lastFmCredentials" indented disabled description="Secure storage is unavailable on this system." />
        <template v-else>
          <SettingRow id="lastFmCredentials" indented>
            <template #description>
              <a href="#" @click.prevent="s.openHelp('lastFmApiAccount')">Create a Last.fm API account</a> (any application name, no callback URL), then paste
              its API key and shared secret. The secret is encrypted on this device. Saving a new key signs you out.
            </template>
            <template #below>
              <form class="token-controls lastfm-credentials" @submit.prevent="s.saveLastFmCredentials">
                <input
                  v-model="s.lastFmApiKeyInput"
                  class="field mono"
                  type="text"
                  aria-label="Last.fm API key"
                  placeholder="API key"
                  autocomplete="off"
                  spellcheck="false"
                  maxlength="32"
                  :disabled="s.lastFmBusy"
                />
                <input
                  v-model="s.lastFmApiSecretInput"
                  class="field mono"
                  type="password"
                  aria-label="Last.fm shared secret"
                  :placeholder="s.hasLastFmApiSecret ? 'Shared secret saved' : 'Shared secret'"
                  autocomplete="off"
                  maxlength="32"
                  :disabled="s.lastFmBusy"
                />
                <button type="submit" class="btn primary small" :disabled="s.lastFmBusy || !s.lastFmApiKeyInput.trim() || !s.lastFmApiSecretInput.trim()">
                  Save
                </button>
                <button
                  v-if="s.lastFmApiKey || s.hasLastFmApiSecret"
                  type="button"
                  class="btn small"
                  :disabled="s.lastFmBusy"
                  @click="s.forgetLastFmCredentials"
                >
                  Remove
                </button>
              </form>
            </template>
          </SettingRow>
          <SettingRow
            id="lastFmAccount"
            indented
            :description="
              s.hasLastFmSession
                ? `Connected as ${s.lastFmUsername || 'your Last.fm account'}.`
                : s.lastFmCredentialsReady
                  ? 'Not connected.'
                  : 'Save your API key and secret first.'
            "
          >
            <button
              v-if="!s.hasLastFmSession"
              type="button"
              class="btn primary small"
              :disabled="s.lastFmBusy || !s.lastFmCredentialsReady"
              @click="s.lastFmSignIn"
            >
              Connect
            </button>
            <button v-if="s.lastFmBusy && !s.hasLastFmSession" type="button" class="btn small" @click="s.lastFmCancelSignIn">Cancel</button>
            <button v-if="s.hasLastFmSession" type="button" class="btn small" :disabled="s.lastFmBusy" @click="s.lastFmSignOut">Disconnect</button>
            <template #below>
              <p v-if="s.lastFmMessage" class="hint" role="status">{{ s.lastFmMessage }}</p>
              <p class="hint">When the official Spotify app plays, it may already scrobble to Last.fm. Turn one of them off to avoid duplicate scrobbles.</p>
            </template>
          </SettingRow>
        </template>
      </template>
    </SettingSection>
  </div>
</template>

<style scoped>
.test-message {
  margin: calc(-1 * var(--space-6)) var(--space-2) var(--space-7);
  color: var(--text-muted);
  font-size: var(--text-sm);
}
.saved-pill {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  padding: 1px var(--space-3);
  border-radius: var(--radius-pill);
  background: color-mix(in srgb, #22c55e 16%, transparent);
  color: color-mix(in srgb, #22c55e 70%, var(--text));
  font-size: var(--text-xs);
  font-weight: var(--weight-semibold);
}
.saved-pill .material-symbols-outlined {
  font-size: 14px;
}
.hint {
  margin: var(--space-3) 0 0;
  color: var(--text-muted);
  font-size: var(--text-sm);
}
.hint a {
  color: var(--accent);
}
.error-text {
  margin: var(--space-3) 0 0;
  color: var(--danger);
  font-size: var(--text-sm);
}
</style>
