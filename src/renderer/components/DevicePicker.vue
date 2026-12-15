<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import type { PlaybackDevice } from "~shared/playback";

// Spotify Connect device list (Connect mode). Transfers playback with the provider-neutral
// transferToDevice command; the main process validates the id again.

const emit = defineEmits<{ close: [] }>();
const devices = ref<PlaybackDevice[]>([]);
const loading = ref(true);
const failed = ref(false);
const transferring = ref("");
const panel = ref<HTMLElement>(null);

const icons: Record<string, string> = {
  computer: "computer",
  smartphone: "smartphone",
  tablet: "tablet",
  speaker: "speaker",
  tv: "tv",
  avr: "speaker_group",
  stb: "connected_tv",
  gameconsole: "sports_esports",
  automobile: "directions_car",
  smartwatch: "watch"
};
const icon = (device: PlaybackDevice) => icons[device.type?.toLowerCase()] ?? "devices";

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
  setTimeout(() => emit("close"), 400);
}
function keydown(event: KeyboardEvent) {
  if (event.key === "Escape") emit("close");
}
onMounted(() => {
  void refresh();
  window.addEventListener("keydown", keydown);
  panel.value?.focus();
});
onBeforeUnmount(() => window.removeEventListener("keydown", keydown));
</script>

<template>
  <div class="device-backdrop" @click.self="emit('close')">
    <section ref="panel" class="device-panel" role="dialog" aria-modal="true" aria-label="Choose a playback device" tabindex="-1">
      <header>
        <h2>Play on</h2>
        <button aria-label="Refresh devices" title="Refresh" :disabled="loading" @click="refresh">
          <span class="material-symbols-outlined" aria-hidden="true">refresh</span>
        </button>
        <button aria-label="Close device list" @click="emit('close')">
          <span class="material-symbols-outlined" aria-hidden="true">close</span>
        </button>
      </header>
      <div class="device-list">
        <p v-if="loading && !devices.length" class="note">Looking for devices…</p>
        <p v-else-if="failed" class="note">Devices could not be loaded. Check the Connect sign-in in Settings.</p>
        <p v-else-if="!devices.length" class="note">
          No devices found. Open the Spotify app on this computer or on a phone or speaker signed in to the same account, then refresh.
        </p>
        <button
          v-for="device in devices"
          :key="device.id"
          class="device"
          :aria-current="device.active ? 'true' : undefined"
          :disabled="device.restricted || transferring === device.id"
          @click="choose(device)"
        >
          <span class="material-symbols-outlined" aria-hidden="true">{{ icon(device) }}</span>
          <span class="copy"
            ><strong>{{ device.name }}</strong
            ><span>{{ device.active ? "Playing here" : device.restricted ? "Cannot be controlled" : device.type }}</span></span
          >
          <span v-if="device.active" class="material-symbols-outlined active-icon" aria-hidden="true">graphic_eq</span>
        </button>
      </div>
      <p class="hint">
        <span class="material-symbols-outlined" aria-hidden="true">high_quality</span>
        The official Spotify app plays at its own quality setting, including lossless where your plan offers it.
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
  width: min(420px, 100%);
  max-height: min(520px, 100%);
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
  justify-content: flex-start;
  gap: 12px;
  padding: 6px 10px;
  text-align: left;
  min-height: 56px;
}
.device[aria-current="true"] {
  color: var(--accent);
  background: var(--accent-soft);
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
.copy span {
  font-size: 12px;
  color: var(--text-muted);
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
</style>
