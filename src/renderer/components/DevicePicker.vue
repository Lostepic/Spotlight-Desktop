<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import UiModal from "./ui/UiModal.vue";
import UiPopover from "./ui/UiPopover.vue";
import type { Placement } from "./ui/floating";
import type { PlaybackDevice } from "~shared/playback";
import { describeEngineStatus, ENGINE_DEFAULT_DEVICE_NAME } from "~shared/engine";
import { describePlaybackDevice, sortPlaybackDevices } from "~shared/small-display";
import { useMemoryState } from "../memory-state";

// "Play on": Spotlight's built-in player first, then every other Spotify Connect device on the account.
// One click transfers playback with the provider-neutral transferToDevice command (validated again in main).
// With an `anchor` it opens as a popover next to that control (the player bar's Play on button, the sidebar's
// device card); without one it is a dialog (a bottom sheet in the touch layout). Mount it to open it; it emits
// `close` on Escape, outside click, the close button or after a transfer.

const props = withDefaults(defineProps<{ anchor?: HTMLElement | null; placement?: Placement; touch?: boolean }>(), {
  anchor: null,
  placement: "top-end",
  touch: false
});
const emit = defineEmits<{ close: [] }>();
const memory = useMemoryState();
const devices = ref<PlaybackDevice[]>([]);
const loading = ref(true);
const failed = ref(false);
const transferring = ref("");
const signingIn = ref(false);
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
const wrapper = computed((): { is: typeof UiPopover | typeof UiModal; attrs: Record<string, unknown> } =>
  props.anchor
    ? {
        is: UiPopover,
        attrs: { anchor: props.anchor, placement: props.placement, label: "Play on", role: "dialog", offset: 8, panelClass: ["device-popover", "device-panel"] }
      }
    : {
        is: UiModal,
        attrs: {
          label: "Play on",
          size: "sm",
          variant: props.touch ? "sheet" : "dialog",
          closable: false,
          class: ["device-modal", "device-panel", { touch: props.touch }]
        }
      }
);
function openChange(open: boolean) {
  if (!open) emit("close");
}
onMounted(() => {
  void refresh();
  // The built-in player can register a moment after the list was read.
  refreshTimer = setTimeout(() => {
    if (!engineListed.value && engine.value?.state === "ready") void refresh();
  }, 2500);
});
onBeforeUnmount(() => {
  if (closeTimer) clearTimeout(closeTimer);
  if (refreshTimer) clearTimeout(refreshTimer);
});
</script>

<template>
  <component :is="wrapper.is" :open="true" v-bind="wrapper.attrs" @update:open="openChange">
    <template #header>
      <div class="picker-header">
        <h2>Play on</h2>
        <button class="header-button" aria-label="Refresh devices" title="Refresh" :disabled="loading" @click="refresh">
          <span class="material-symbols-outlined" :class="{ spin: loading }" aria-hidden="true">refresh</span>
        </button>
        <button class="header-button" aria-label="Close device list" title="Close (Esc)" @click="emit('close')">
          <span class="material-symbols-outlined" aria-hidden="true">close</span>
        </button>
      </div>
    </template>
    <div v-if="anchor" class="picker-header popover-header">
      <h2>Play on</h2>
      <button class="header-button" aria-label="Refresh devices" title="Refresh" :disabled="loading" @click="refresh">
        <span class="material-symbols-outlined" :class="{ spin: loading }" aria-hidden="true">refresh</span>
      </button>
    </div>
    <div class="device-list" :class="{ touch }">
      <p v-if="!signedIn" class="note">Sign in to Spotify to choose where to play.</p>
      <template v-else>
        <div v-if="engineRow" class="device engine pending" role="group" :aria-label="engineRow.name">
          <span class="material-symbols-outlined device-icon" aria-hidden="true">{{ engineRow.icon }}</span>
          <span class="copy"
            ><strong
              ><span class="name">{{ engineRow.name }}</span> <span class="tag">Built-in</span></strong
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
              ><span class="name">{{ row.name }}</span> <span v-if="row.tag" class="tag">{{ row.tag }}</span></strong
            ><span>{{ transferring === device.id ? "Moving playback…" : row.detail }}</span></span
          >
          <span v-if="device.active" class="material-symbols-outlined active-icon" aria-hidden="true">volume_up</span>
        </button>
        <p v-if="loading && !devices.length" class="note">Looking for devices…</p>
        <p v-else-if="failed" class="note">Devices could not be loaded. Check your connection, then refresh.</p>
        <p v-else-if="!devices.length && !engineRow" class="note">No devices found. Open Spotify on a phone, speaker or computer, then refresh.</p>
      </template>
    </div>
    <p v-if="anchor" class="hint">
      <span class="material-symbols-outlined" aria-hidden="true">high_quality</span>
      <span>The built-in player streams up to 256 kbps AAC. For lossless, play on the official Spotify app.</span>
    </p>
    <template #footer>
      <p class="hint">
        <span class="material-symbols-outlined" aria-hidden="true">high_quality</span>
        <span>The built-in player streams up to 256 kbps AAC. For lossless, play on the official Spotify app.</span>
      </p>
    </template>
  </component>
</template>

<style scoped>
.picker-header {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
}
.popover-header {
  padding: var(--space-2) var(--space-2) var(--space-3) var(--space-4);
}
h2 {
  flex: 1;
  min-width: 0;
  margin: 0;
  font-size: var(--text-lg);
  font-weight: var(--weight-bold);
}
button {
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: inherit;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font: inherit;
  cursor: pointer;
  touch-action: manipulation;
  transition: background var(--duration-fast) var(--ease-standard);
}
button:hover:not(:disabled) {
  background: var(--surface-hover);
}
button:disabled {
  opacity: 0.45;
  cursor: default;
}
.header-button {
  flex: none;
  width: 36px;
  height: 36px;
  border-radius: var(--radius-pill);
  color: var(--text-muted);
}
.touch .header-button,
.device-modal.touch .header-button {
  width: var(--hit-touch);
  height: var(--hit-touch);
}
.device-list {
  display: grid;
  align-content: start;
  gap: var(--space-1);
}
.device {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: var(--space-4);
  width: 100%;
  min-height: 52px;
  padding: var(--space-3) var(--space-4);
  text-align: left;
}
.device-list.touch .device {
  min-height: 60px;
}
.device.engine {
  border: 1px solid var(--accent-line);
  background: color-mix(in srgb, var(--accent-soft) 50%, transparent);
  margin-bottom: var(--space-2);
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
.active-icon {
  font-size: 20px;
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
  display: flex;
  align-items: center;
  gap: var(--space-3);
  color: var(--text);
  font-size: var(--text-md);
}
.copy .name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.copy > span {
  font-size: var(--text-xs);
  color: var(--text-muted);
}
.tag {
  flex: none;
  padding: 1px 7px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--accent-line);
  color: var(--accent);
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}
.inline-action {
  flex: none;
  min-height: 34px;
  padding: 0 14px;
  border-radius: var(--radius-pill);
  background: var(--accent);
  color: var(--accent-ink);
  font-weight: 650;
  font-size: 13px;
}
.device-list.touch .inline-action {
  min-height: var(--hit-touch);
}
.inline-action:hover:not(:disabled) {
  background: var(--accent);
  filter: brightness(1.08);
}
.note {
  margin: var(--space-3) var(--space-4);
  color: var(--text-muted);
  font-size: var(--text-sm);
  line-height: var(--leading-normal);
}
.hint {
  display: flex;
  gap: var(--space-3);
  align-items: flex-start;
  width: 100%;
  margin: 0;
  font-size: var(--text-xs);
  line-height: var(--leading-normal);
  color: var(--text-faint);
}
.popover-header ~ .hint {
  padding: var(--space-3) var(--space-4) var(--space-2);
}
.hint .material-symbols-outlined {
  font-size: 18px;
  color: var(--accent);
}
</style>

<style>
/* Teleported wrappers (UiPopover / UiModal) are styled here, not scoped. */
.ui-popover.device-popover {
  width: min(380px, calc(100vw - 16px));
  padding: var(--space-3);
}
.device-modal .ui-modal-header {
  padding: var(--space-4) var(--space-4) var(--space-2) var(--space-6);
}
.device-modal .ui-modal-body {
  padding: var(--space-2) var(--space-4) var(--space-4);
}
.device-modal .ui-modal-footer {
  justify-content: flex-start;
  padding: var(--space-4) var(--space-6);
}
</style>
