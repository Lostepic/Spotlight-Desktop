<script setup lang="ts">
import { computed, ref } from "vue";
import logo from "~assets/icons/spotlight.png";
import { ENGINE_DEFAULT_DEVICE_NAME } from "~shared/engine";
import UiMenu from "../../../components/ui/UiMenu.vue";
import UiMenuItem from "../../../components/ui/UiMenuItem.vue";
import UiIconButton from "../../../components/ui/UiIconButton.vue";
import SettingSection from "../components/SettingSection.vue";
import SettingRow from "../components/SettingRow.vue";
import SettingToggle from "../components/SettingToggle.vue";
import SettingText from "../components/SettingText.vue";
import StatusBanner from "../components/StatusBanner.vue";
import { useSettings } from "../state";

const s = useSettings();
const playOnOpen = ref(false);
const playOnButton = ref<HTMLButtonElement | null>(null);
const signedIn = computed(() => s.connectStatus.state === "signedIn");

const premiumText = "The built-in player needs Spotify Premium. You can still pick another device, but Spotify only allows playback control with Premium.";

const banner = computed(() => {
  const engine = s.engineStatus;
  const playing = s.activeDevice ? `Playing on ${s.activeDevice.isEngine ? "this computer" : s.activeDevice.name}` : "Nothing is playing right now";
  if (!signedIn.value)
    return {
      tone: "warn" as const,
      title: "Connect your Spotify account",
      detail: "Sign in once to play here and control your other devices.",
      action: "account" as const
    };
  if (s.connectStatus.needsConsent || engine?.state === "needsConsent")
    return {
      tone: "warn" as const,
      title: "Sign in again to use the built-in player",
      detail: "Your current sign-in was made before the built-in player existed.",
      action: "consent" as const
    };
  if (!s.engineEnabled) return { tone: "neutral" as const, title: "Built-in player is off", detail: `${playing} · Spotlight controls your other devices.` };
  if (s.widevineStatus && s.widevineStatus.state === "pending")
    return { tone: "neutral" as const, title: "Preparing protected playback", detail: "Downloading the Widevine component…" };
  if (s.widevineStatus && (s.widevineStatus.state === "error" || s.widevineStatus.state === "unsupported"))
    return { tone: "error" as const, title: "Protected playback is unavailable", detail: s.widevineStatus.message || "Widevine could not be installed." };
  switch (engine?.state) {
    case "ready":
      return { tone: "ok" as const, title: "Built-in player is ready", detail: `${playing} · up to 256 kbps AAC` };
    case "error":
      return { tone: "error" as const, title: "Built-in player stopped", detail: engine.error === "account" ? premiumText : s.engineStatusText };
    case "unsupported":
      return { tone: "error" as const, title: "Built-in player unavailable", detail: s.engineStatusText };
    case "signedOut":
      return { tone: "warn" as const, title: "Connect your Spotify account", detail: s.engineStatusText, action: "account" as const };
    default:
      return { tone: "neutral" as const, title: "Starting the built-in player…", detail: s.engineStatusText || playing };
  }
});

function openPlayOn() {
  playOnOpen.value = !playOnOpen.value;
  if (playOnOpen.value) void s.refreshDevices();
}
const deviceNameError = computed(() => (s.engineDeviceNameValid ? "" : "Use 1 to 64 characters."));
</script>

<template>
  <div>
    <StatusBanner :tone="banner.tone" :title="banner.title" :detail="banner.detail" tile="linear-gradient(135deg, #ff8a3d, #e0368f)">
      <template #tile><img class="banner-logo" :src="logo" alt="" /></template>
      <template #actions>
        <button v-if="banner.action === 'account'" type="button" class="btn primary" @click="s.page = 'account'">
          <span class="material-symbols-outlined" aria-hidden="true">login</span>Spotify account
        </button>
        <button v-else-if="banner.action === 'consent'" type="button" class="btn primary" :disabled="s.connectBusy" @click="s.connectSignIn">
          <span class="material-symbols-outlined" aria-hidden="true">login</span>Sign in again
        </button>
        <button v-if="signedIn" ref="playOnButton" type="button" class="btn" aria-haspopup="menu" :aria-expanded="playOnOpen" @click="openPlayOn">
          <span class="material-symbols-outlined" aria-hidden="true">cast</span>Play on<span class="material-symbols-outlined chevron" aria-hidden="true"
            >expand_more</span
          >
        </button>
      </template>
    </StatusBanner>
    <UiMenu v-model:open="playOnOpen" :anchor="playOnButton" label="Play on" placement="bottom-end">
      <UiMenuItem
        v-for="{ device, row } in s.deviceRows"
        :key="device.id"
        :icon="row.icon"
        :checked="!!device.active"
        radio
        :disabled="device.restricted || !!s.transferringTo"
        :hint="row.tag || undefined"
        @click="s.transferTo(device)"
        >{{ row.name }}</UiMenuItem
      >
      <UiMenuItem v-if="!s.deviceRows.length" icon="devices" disabled>{{ s.devicesLoading ? "Looking for devices…" : "No devices found" }}</UiMenuItem>
      <UiMenuItem icon="refresh" keep-open @click="s.refreshDevices">Refresh</UiMenuItem>
      <UiMenuItem icon="open_in_new" @click="s.openSpotifyApp">Open the Spotify app</UiMenuItem>
    </UiMenu>

    <SettingSection label="Built-in player">
      <SettingRow id="engineEnabled">
        <SettingToggle v-model="s.engineEnabled" @change="s.settingsChanged" />
      </SettingRow>
      <SettingRow id="engineDeviceName" indented wide :disabled="!s.engineEnabled">
        <SettingText
          v-model="s.engineDeviceName"
          :error="deviceNameError"
          :maxlength="64"
          :placeholder="ENGINE_DEFAULT_DEVICE_NAME"
          :disabled="!s.engineEnabled"
          @commit="s.settingsChanged"
        />
      </SettingRow>
      <SettingRow id="engineAutoActivate" indented :disabled="!s.engineEnabled">
        <SettingToggle v-model="s.engineAutoActivate" :disabled="!s.engineEnabled" @change="s.settingsChanged" />
      </SettingRow>
    </SettingSection>

    <SettingSection label="Devices">
      <template #actions>
        <button v-if="signedIn" type="button" class="btn ghost small" :disabled="s.devicesLoading" @click="s.refreshDevices">
          <span class="material-symbols-outlined" :class="{ spin: s.devicesLoading }" aria-hidden="true">refresh</span
          >{{ s.devicesLoading ? "Refreshing" : "Refresh" }}
        </button>
        <button type="button" class="btn ghost small" @click="s.openSpotifyApp">
          <span class="material-symbols-outlined" aria-hidden="true">open_in_new</span>Spotify app
        </button>
      </template>
      <div class="devices" data-setting="devices">
        <div v-if="!signedIn" class="devices-empty">
          <span class="material-symbols-outlined" aria-hidden="true">devices</span>
          <p>Connect your Spotify account to see your devices.</p>
          <button type="button" class="btn small" @click="s.page = 'account'">Spotify account</button>
        </div>
        <ul v-else-if="!s.devicesLoaded && s.devicesLoading" class="device-list" aria-busy="true" aria-label="Loading devices">
          <li v-for="n in 3" :key="n" class="device skeleton-row"><span class="skeleton tile-skeleton"></span><span class="skeleton line"></span></li>
        </ul>
        <div v-else-if="!s.devices.length" class="devices-empty">
          <span class="material-symbols-outlined" aria-hidden="true">devices_off</span>
          <p>No devices found. The built-in player appears here once it is running; open Spotify on another device to see it too.</p>
        </div>
        <ul v-else class="device-list" aria-label="Spotify Connect devices">
          <li v-for="{ device, row } in s.deviceRows" :key="device.id" class="device" :class="{ active: device.active, engine: device.isEngine }">
            <span class="device-icon material-symbols-outlined" aria-hidden="true">{{ row.icon }}</span>
            <span class="device-text">
              <span class="device-name">
                <span class="truncate">{{ row.name }}</span>
                <span v-if="row.tag" class="tag">{{ row.tag }}</span>
                <span v-if="s.preferredDeviceId === device.id" class="tag default">Default</span>
              </span>
              <span class="device-detail truncate">{{ row.detail }}</span>
            </span>
            <UiIconButton
              :icon="s.preferredDeviceId === device.id ? 'star' : 'star_outline'"
              :pressed="s.preferredDeviceId === device.id"
              :label="s.preferredDeviceId === device.id ? 'Default device' : 'Make default'"
              size="sm"
              @click="s.setPreferredDevice(s.preferredDeviceId === device.id ? null : device)"
            />
            <span v-if="device.active" class="playing-pill"><span class="material-symbols-outlined" aria-hidden="true">equalizer</span>Playing</span>
            <button v-else type="button" class="btn small play-here" :disabled="device.restricted || !!s.transferringTo" @click="s.transferTo(device)">
              {{ s.transferringTo === device.id ? "Moving…" : "Play here" }}
            </button>
          </li>
        </ul>
        <p v-if="s.devicesError" class="devices-error" role="alert">
          <span class="material-symbols-outlined" aria-hidden="true">error</span>{{ s.devicesError }}
        </p>
      </div>
      <SettingRow id="connectAutoTransfer">
        <SettingToggle v-model="s.connectAutoTransfer" @change="s.settingsChanged" />
      </SettingRow>
      <SettingRow v-if="!s.engineEnabled" id="connectLaunchOfficialApp">
        <SettingToggle v-model="s.connectLaunchOfficialApp" @change="s.settingsChanged" />
      </SettingRow>
      <SettingRow id="connectMediaKeysEnabled">
        <SettingToggle v-model="s.connectMediaKeysEnabled" @change="s.settingsChanged" />
      </SettingRow>
    </SettingSection>

    <SettingSection label="On launch">
      <SettingRow id="continueWhereYouLeftOff">
        <SettingToggle v-model="s.continueWhereYouLeftOff" @change="s.settingsChanged" />
      </SettingRow>
      <SettingRow id="continueWhereYouLeftOffPaused" indented :disabled="!s.continueWhereYouLeftOff">
        <SettingToggle v-model="s.continueWhereYouLeftOffPaused" :disabled="!s.continueWhereYouLeftOff" @change="s.settingsChanged" />
      </SettingRow>
      <SettingRow id="progressInTaskbar">
        <SettingToggle v-model="s.progressInTaskbar" @change="s.settingsChanged" />
      </SettingRow>
    </SettingSection>
  </div>
</template>

<style scoped>
.banner-logo {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.chevron {
  margin-right: calc(-1 * var(--space-2));
  font-size: 18px;
}
.devices {
  border-bottom: 1px solid var(--border);
}
.device-list {
  list-style: none;
  margin: 0;
  padding: var(--space-2) 0;
}
.device {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  min-height: 60px;
  padding: var(--space-3) var(--space-6);
}
.device + .device {
  border-top: 1px solid color-mix(in srgb, var(--border) 60%, transparent);
}
.device-icon {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: var(--radius-md);
  background: var(--surface);
  color: var(--text-muted);
  font-size: 20px;
}
.device.active .device-icon {
  background: var(--accent-soft);
  color: var(--accent);
}
.device-text {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-width: 0;
  gap: var(--space-1);
}
.device-name {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-width: 0;
  font-weight: var(--weight-semibold);
  font-size: var(--text-md);
}
.device-detail {
  color: var(--text-muted);
  font-size: var(--text-sm);
}
.tag {
  flex: none;
  padding: 1px var(--space-3);
  border-radius: var(--radius-pill);
  background: var(--surface-strong);
  color: var(--text-muted);
  font-size: var(--text-xs);
  font-weight: var(--weight-semibold);
}
.tag.default {
  background: var(--accent-soft);
  color: var(--accent);
}
.playing-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  flex: none;
  min-width: 92px;
  min-height: 30px;
  color: var(--accent);
  font-size: var(--text-sm);
  font-weight: var(--weight-semibold);
}
.playing-pill .material-symbols-outlined {
  font-size: 18px;
}
.play-here {
  flex: none;
  min-width: 92px;
}
.devices-empty {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-3) var(--space-4);
  padding: var(--space-5) var(--space-6);
  color: var(--text-muted);
  font-size: var(--text-sm);
}
.devices-empty p {
  flex: 1 1 220px;
  margin: 0;
}
.devices-empty > .material-symbols-outlined {
  color: var(--text-faint);
  font-size: 24px;
}
.devices-error {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin: 0;
  padding: 0 var(--space-6) var(--space-4);
  color: var(--danger);
  font-size: var(--text-sm);
}
.devices-error .material-symbols-outlined {
  font-size: 18px;
}
.skeleton-row .tile-skeleton {
  width: 36px;
  height: 36px;
  border-radius: var(--radius-md);
}
.skeleton-row .line {
  width: 40%;
  height: 14px;
  border-radius: var(--radius-sm);
}
@container setting-card (max-width: 460px) {
  .device {
    padding-inline: var(--space-5);
    gap: var(--space-3);
  }
  .device-icon {
    display: none;
  }
}
</style>
