<script setup lang="ts">
import { computed } from "vue";
import SettingSection from "../components/SettingSection.vue";
import SettingRow from "../components/SettingRow.vue";
import SettingText from "../components/SettingText.vue";
import StatusBanner from "../components/StatusBanner.vue";
import InfoCard from "../components/InfoCard.vue";
import { useSettings } from "../state";

const s = useSettings();
const status = computed(() => s.connectStatus);
const initial = computed(() => (status.value.displayName?.trim()?.[0] ?? "").toUpperCase());
const banner = computed(() => {
  const value = status.value;
  switch (value.state) {
    case "signedIn":
      if (value.needsConsent)
        return {
          tone: "warn" as const,
          title: `Signed in as ${value.displayName || "your account"}`,
          detail: "Sign in again to enable the built-in player. Your current sign-in was made before it existed."
        };
      return {
        tone: "ok" as const,
        title: `Signed in as ${value.displayName || "your account"}`,
        detail: `${s.isPremium ? "Spotify Premium" : value.product ? `Spotify ${value.product.charAt(0).toUpperCase()}${value.product.slice(1)}` : "Spotify"} · playback and remote control${s.isPremium ? " are ready" : " need Premium"}.`
      };
    case "signingIn":
      return { tone: "neutral" as const, title: "Waiting for your browser…", detail: "Approve access in the Spotify page that opened, then come back here." };
    case "error":
      return { tone: "error" as const, title: "Sign-in failed", detail: value.message || "Check the Client ID and redirect URI, then try again." };
    default:
      return {
        tone: "warn" as const,
        title: "Not signed in",
        detail: "Set up your Client ID below, then connect your Spotify account. Spotify Premium is required for playback."
      };
  }
});
const clientIdError = computed(() => (s.connectClientIdValid ? "" : "A Client ID contains only letters and numbers."));
const canSignIn = computed(() => !s.connectBusy && !!s.connectClientId.trim() && s.connectClientIdValid);
</script>

<template>
  <div class="connect-tab">
    <StatusBanner :tone="banner.tone" :title="banner.title" :detail="banner.detail" icon="account_circle" tile="#1db954">
      <template v-if="initial" #tile
        ><span class="avatar">{{ initial }}</span></template
      >
      <template #actions>
        <template v-if="status.state === 'signedIn'">
          <button v-if="status.needsConsent" type="button" class="btn primary" :disabled="s.connectBusy" @click="s.connectSignIn">
            <span class="material-symbols-outlined" aria-hidden="true">login</span>Sign in again
          </button>
          <button type="button" class="btn" :disabled="s.connectBusy" @click="s.connectSignOut">
            <span class="material-symbols-outlined" aria-hidden="true">logout</span>Disconnect
          </button>
        </template>
        <template v-else-if="status.state === 'signingIn'">
          <button type="button" class="btn" @click="s.connectCancelSignIn">
            <span class="material-symbols-outlined" aria-hidden="true">close</span>Cancel
          </button>
        </template>
        <button v-else type="button" class="btn primary sign-in" :disabled="!canSignIn" @click="s.connectSignIn">
          <span class="material-symbols-outlined" aria-hidden="true">login</span>Connect Spotify account
        </button>
      </template>
    </StatusBanner>
    <p v-if="s.connectError" class="connect-error" role="alert"><span class="material-symbols-outlined" aria-hidden="true">error</span>{{ s.connectError }}</p>

    <SettingSection label="Developer app">
      <SettingRow id="connectClientId" wide>
        <SettingText
          v-model="s.connectClientId"
          :error="clientIdError"
          :maxlength="64"
          placeholder="32 characters, e.g. 0123456789abcdef…"
          label="Spotify Client ID"
          monospace
          @commit="s.settingsChanged"
        />
      </SettingRow>
      <SettingRow id="redirectUri" wide>
        <code class="uri">{{ s.redirectUri || "unavailable" }}</code>
        <button type="button" class="btn small" :disabled="!s.redirectUri" @click="s.copyRedirectUri">
          <span class="material-symbols-outlined" aria-hidden="true">{{ s.redirectCopied ? "check" : "content_copy" }}</span>{{
            s.redirectCopied ? "Copied" : "Copy"
          }}
        </button>
      </SettingRow>
    </SettingSection>

    <SettingSection label="One-time setup" plain>
      <InfoCard icon="key" title="Create your own Spotify Client ID">
        <ol>
          <li>
            Open the <a href="#" @click.prevent="s.openHelp('spotifyDeveloperDashboard')">Spotify developer dashboard</a> and sign in with your Spotify account.
          </li>
          <li>Choose <b>Create app</b>. Any name and description will do, for example "Spotlight Desktop".</li>
          <li>Add the <b>Redirect URI</b> shown above exactly as it is (use Copy).</li>
          <li>Under <b>Which API/SDKs are you planning to use?</b> tick <b>Web API</b> and <b>Web Playback SDK</b>, accept the terms and save.</li>
          <li>Open the app's <b>Settings</b>, copy the <b>Client ID</b> and paste it above. No client secret is needed (Spotlight uses PKCE).</li>
          <li>Choose <b>Connect Spotify account</b> and approve access in your browser.</li>
        </ol>
        <p>New developer apps are in development mode: add your own Spotify account under <b>User Management</b> if Spotify asks.</p>
      </InfoCard>
    </SettingSection>
  </div>
</template>

<style scoped>
.avatar {
  display: grid;
  place-items: center;
  width: 100%;
  height: 100%;
  font-size: 24px;
  font-weight: var(--weight-bold);
}
.connect-error {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin: calc(-1 * var(--space-6)) var(--space-2) var(--space-7);
  color: var(--danger);
  font-size: var(--text-sm);
}
.connect-error .material-symbols-outlined {
  font-size: 18px;
}
.uri {
  display: block;
  min-width: 0;
  max-width: 100%;
  padding: var(--space-3) var(--space-4);
  border-radius: var(--radius-md);
  background: var(--bg);
  border: 1px solid var(--border);
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  overflow-wrap: anywhere;
  user-select: text;
}
</style>
