<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import type { PlaybackDevice } from "~shared/playback";
import { describeEngineStatus, ENGINE_DEFAULT_DEVICE_NAME } from "~shared/engine";
import { describePlaybackDevice, sortPlaybackDevices } from "~shared/small-display";
import { useMemoryState } from "../memory-state";

// "Play on": Spotlight's built-in player first, then every other Spotify Connect device on the account.
// One click transfers playback with the provider-neutral transferToDevice command (validated again in main).

const emit = defineEmits<{ close: [] }>();
const memory = useMemoryState();
const devices = ref<PlaybackDevice[]>([]);
const loading = ref(true);
const failed = ref(false);
const transferring = ref("");
const signingIn = ref(false);
const panel = ref<HTMLElement>(null);
let closeTimer: ReturnType<typeof setTimeout> | undefined;
let refreshTimer: ReturnType<typeof setTimeout> | undefined;

const rows = computed(() => sortPlaybackDevices(devices.value).map(device => ({ device, row: describePlaybackDevice(device) })));
const engineListed = computed(() => devices.value.some(device => device.isEngine));
const engine = computed(() => memory.engineStatus);
const signedIn = computed(() => memory.connectStatus?.state === "signedIn");
const needsConsent = computed(() => memory.connectStatus?.needsConsent === true || engine.value?.state === "needsConsent");
/** The built-in player is not in Spotify's device list yet: explain why instead of leaving it out. */
type EngineAction = "consent" | "settings" | "refresh" | null;
const engineRow = computed((): { name: string; icon: string; detail: string; action: EngineAction } | null => {
  if (engineListed.value) return null;
  const status = engine.value;
  const name = `${status?.deviceName || ENGINE_DEFAULT_DEVICE_NAME} (this app)`;
  if (needsConsent.value) return { name, icon: "lock", detail: "Sign in again to enable the built-in player.", action: "consent" };
  if (!status) return { name, icon: "hourglass_top", detail: "Starting the built-in player…", action: null };
  if (status.state === "error" && status.error === "account")
    return { name, icon: "workspace_premium", detail: "The built-in player needs Spotify Premium.", action: null };
  if (status.state === "disabled") return { name, icon: "speaker_notes_off", detail: "Turned off in Settings, Playback.", action: "settings" };
  if (status.state === "ready") return { name, icon: "graphic_eq", detail: "Ready. Refresh if it does not appear.", action: "refresh" };
  return {
    name,
    icon: status.state === "error" || status.state === "unsupported" ? "error" : "hourglass_top",
    detail: describeEngineStatus(status),
    action: null
  };
});

async function refresh() {
  loading.value = true;
  failed.value = false;
  try {
    devices.value = (await window.spotlight.playback.listDevices()) ?? [];
  } catch {
    failed.value = true;
    devices.value = [];
  } finally {
    loading.value = false;
  }
}
function choose(device: PlaybackDevice) {
  if (device.active || device.restricted) return emit("close");
  transferring.value = device.id;
  window.spotlight.playback.execute({ type: "transferToDevice", deviceId: device.id, play: true });
  closeTimer = setTimeout(() => emit("close"), 450);
}
async function signInAgain() {
  if (signingIn.value) return;
  signingIn.value = true;
  try {
    await window.spotlight.account.signIn();
  } catch {
    window.spotlight.openSettingsWindow();
  } finally {
    signingIn.value = false;
  }
}
function engineAction(action: EngineAction) {
  if (action === "consent") void signInAgain();
  else if (action === "settings") window.spotlight.openSettingsWindow();
  else if (action === "refresh") void refresh();
}
function keydown(event: KeyboardEvent) {
  if (event.key === "Escape") emit("close");
}
onMounted(() => {
  void refresh();
  window.addEventListener("keydown", keydown);
  panel.value?.focus();
  // The built-in player can register a moment after the list was read.
  refreshTimer = setTimeout(() => {
    if (!engineListed.value && engine.value?.state === "ready") void refresh();
  }, 2500);
});
onBeforeUnmount(() => {
  window.removeEventListener("keydown", keydown);
  if (closeTimer) clearTimeout(closeTimer);
  if (refreshTimer) clearTimeout(refreshTimer);
});
</script>

<template>
  <div class="device-backdrop" @click.self="emit('close')">
    <section ref="panel" class="device-panel" role="dialog" aria-modal="true" aria-label="Play on" tabindex="-1">
      <header>
        <h2>Play on</h2>
        <button aria-label="Refresh devices" title="Refresh" :disabled="loading" @click="refresh">
          <span class="material-symbols-outlined" :class="{ spin: loading }" aria-hidden="true">refresh</span>
        </button>
        <button aria-label="Close device list" @click="emit('close')">
          <span class="material-symbols-outlined" aria-hidden="true">close</span>
        </button>
      </header>
      <div class="device-list">
        <p v-if="!signedIn" class="note">Sign in to Spotify to choose where to play.</p>
        <template v-else>
          <div v-if="engineRow" class="device engine pending" role="group" :aria-label="engineRow.name">
            <span class="material-symbols-outlined device-icon" aria-hidden="true">{{ engineRow.icon }}</span>
            <span class="copy"
              ><strong>{{ engineRow.name }} <span class="tag">Built-in</span></strong
              ><span>{{ engineRow.detail }}</span></span
            >
            <button v-if="engineRow.action === 'consent'" class="inline-action" :disabled="signingIn" @click="engineAction('consent')">
              {{ signingIn ? "Waiting…" : "Sign in again" }}
            </button>
            <button v-else-if="engineRow.action === 'settings'" class="inline-action" @click="engineAction('settings')">Settings</button>
          </div>
          <button
            v-for="{ device, row } in rows"
            :key="device.id"
            class="device"
            :class="{ engine: device.isEngine }"
            :aria-current="device.active ? 'true' : undefined"
            :disabled="device.restricted || transferring === device.id"
            @click="choose(device)"
          >
            <span class="material-symbols-outlined device-icon" aria-hidden="true">{{ row.icon }}</span>
            <span class="copy"
              ><strong
                >{{ row.name }} <span v-if="row.tag" class="tag">{{ row.tag }}</span></strong
              ><span>{{ transferring === device.id ? "Moving playback…" : row.detail }}</span></span
            >
            <span v-if="device.active" class="material-symbols-outlined active-icon" aria-hidden="true">volume_up</span>
          </button>
          <p v-if="loading && !devices.length" class="note">Looking for devices…</p>
          <p v-else-if="failed" class="note">Devices could not be loaded. Check your connection, then refresh.</p>
          <p v-else-if="!devices.length && !engineRow" class="note">No devices found. Open Spotify on a phone, speaker or computer, then refresh.</p>
        </template>
      </div>
      <p class="hint">
        <span class="material-symbols-outlined" aria-hidden="true">high_quality</span>
        <span>The built-in player streams like Spotify's web player (up to 256 kbps AAC). For lossless, play on the official Spotify app.</span>
      </p>
    </section>
  </div>
</template>

<style scoped>
.device-backdrop {
  position: fixed;
  inset: 0;
  z-index: 20;
  display: grid;
  place-items: center;
  padding: 16px;
  background: color-mix(in srgb, var(--bg) 60%, transparent);
  backdrop-filter: blur(6px);
}
.device-panel {
  width: min(440px, 100%);
  max-height: min(560px, 100%);
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  gap: 8px;
  padding: 12px;
  border-radius: 18px;
  border: 1px solid var(--border-strong);
  background: var(--bg-elevated);
  color: var(--text);
  box-shadow: 0 24px 64px #0000007a;
  outline: none;
}
header {
  display: flex;
  align-items: center;
  gap: 6px;
}
h2 {
  flex: 1;
  margin: 0 0 0 6px;
  font-size: 18px;
}
button {
  min-width: 44px;
  min-height: 44px;
  border: 0;
  border-radius: 12px;
  background: transparent;
  color: inherit;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font: inherit;
  cursor: pointer;
  touch-action: manipulation;
}
button:hover:not(:disabled) {
  background: var(--surface-hover);
}
button:disabled {
  opacity: 0.45;
  cursor: default;
}
.device-list {
  overflow: auto;
  display: grid;
  align-content: start;
  gap: 4px;
}
.device {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 12px;
  padding: 6px 10px;
  border-radius: 12px;
  text-align: left;
  min-height: 58px;
}
.device.engine {
  border: 1px solid var(--accent-line);
  background: color-mix(in srgb, var(--accent-soft) 50%, transparent);
  margin-bottom: 4px;
}
.device.pending {
  cursor: default;
}
.device[aria-current="true"] {
  color: var(--accent);
  background: var(--accent-soft);
}
.device-icon {
  color: var(--text-muted);
}
.device.engine .device-icon,
.device[aria-current="true"] .device-icon {
  color: var(--accent);
}
.copy {
  display: grid;
  min-width: 0;
  flex: 1;
}
.copy > * {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.copy strong {
  color: var(--text);
}
.copy > span {
  font-size: 12px;
  color: var(--text-muted);
}
.tag {
  display: inline-block;
  margin-left: 6px;
  padding: 1px 7px;
  border-radius: 8px;
  border: 1px solid var(--accent-line);
  color: var(--accent);
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  vertical-align: 1px;
}
.inline-action {
  flex: none;
  min-height: 34px;
  padding: 0 14px;
  border-radius: 17px;
  background: var(--accent);
  color: var(--accent-ink);
  font-weight: 650;
  font-size: 13px;
}
.inline-action:hover:not(:disabled) {
  background: var(--accent);
  filter: brightness(1.08);
}
.note {
  margin: 8px;
  color: var(--text-muted);
  font-size: 14px;
  line-height: 1.4;
}
.hint {
  display: flex;
  gap: 8px;
  align-items: flex-start;
  margin: 4px 6px 2px;
  font-size: 12px;
  line-height: 1.4;
  color: var(--text-faint);
}
.hint .material-symbols-outlined {
  font-size: 18px;
  color: var(--accent);
}
.spin {
  animation: spin 0.9s linear infinite;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .spin {
    animation: none;
  }
}
</style>
