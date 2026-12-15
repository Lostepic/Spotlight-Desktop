<script setup lang="ts">
// Global shortcut recorder. Click (or Enter) to record, press the combination, Escape cancels, Backspace/Delete
// clears. Accelerator strings use Electron's format (CmdOrCtrl+Shift+Right).
import { computed, nextTick, ref } from "vue";
import UiIconButton from "../../../components/ui/UiIconButton.vue";
import { useRow } from "./row";

const props = withDefaults(defineProps<{ modelValue: string; failed?: boolean }>(), { failed: false });
const emit = defineEmits<{ "update:modelValue": [value: string]; "change": [value: string] }>();
const row = useRow();
const isMac = window.spotlight.isDarwin;
const recording = ref(false);
const held = ref<string[]>([]);
const button = ref<HTMLButtonElement | null>(null);

const MODIFIER_KEYS = new Set(["Meta", "OS", "Command", "Control", "Alt", "Shift", "AltGraph"]);
const IGNORED_KEYS = new Set([
  "Pause",
  "MediaPlayPause",
  "MediaTrackPrevious",
  "MediaTrackNext",
  "MediaStop",
  "Tab",
  "AudioVolumeUp",
  "AudioVolumeDown",
  "AudioVolumeMute",
  "ContextMenu",
  "Cancel",
  "Dead",
  "Unidentified"
]);
const CODE_NAMES: Record<string, string> = {
  NumpadEnter: "Enter",
  NumpadAdd: "NumAdd",
  NumpadSubtract: "NumSub",
  NumpadDecimal: "NumDec",
  NumpadMultiply: "NumMult",
  NumpadDivide: "NumDiv",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right"
};

function keyName(event: KeyboardEvent): string {
  if (event.key === " ") return "Space";
  if (CODE_NAMES[event.code]) return CODE_NAMES[event.code];
  if (/^Numpad[0-9]$/.test(event.code)) return `Num${event.code.slice(6)}`;
  if (event.shiftKey && event.code === "Equal") return "Plus";
  if (/^Key[A-Z]$/.test(event.code)) return event.code.slice(3);
  if (/^Digit[0-9]$/.test(event.code)) return event.code.slice(5);
  return event.key.length === 1 ? event.key.toUpperCase() : event.key;
}
function modifiers(event: KeyboardEvent): string[] {
  const list: string[] = [];
  if (event.metaKey) list.push("Meta");
  if (event.ctrlKey) list.push("CmdOrCtrl");
  if (event.altKey) list.push("Alt");
  if (event.shiftKey) list.push("Shift");
  return list;
}

const LABELS: Record<string, string> = {
  CmdOrCtrl: isMac ? "⌘" : "Ctrl",
  Meta: isMac ? "⌘" : "Win",
  Alt: isMac ? "⌥" : "Alt",
  Shift: isMac ? "⇧" : "Shift",
  Up: "↑",
  Down: "↓",
  Left: "←",
  Right: "→"
};
const display = (parts: string[]) => parts.filter(Boolean).map(part => LABELS[part] ?? part);
const keys = computed(() => display(props.modelValue ? props.modelValue.split("+") : []));
const heldKeys = computed(() => display(held.value));
const spoken = computed(() => (keys.value.length ? keys.value.join(" + ") : "not set"));

function set(value: string) {
  emit("update:modelValue", value);
  emit("change", value);
}
async function start() {
  recording.value = true;
  held.value = [];
  await nextTick();
  button.value?.focus();
}
function stop() {
  recording.value = false;
  held.value = [];
}
function keydown(event: KeyboardEvent) {
  if (!recording.value) return;
  if (event.key === "Tab") return stop();
  event.preventDefault();
  event.stopPropagation();
  const mods = modifiers(event);
  if (event.key === "Escape" && !mods.length) return stop();
  if ((event.key === "Backspace" || event.key === "Delete") && !mods.length) {
    set("");
    return stop();
  }
  if (MODIFIER_KEYS.has(event.key)) {
    held.value = mods;
    return;
  }
  if (IGNORED_KEYS.has(event.key)) return;
  set([...mods, keyName(event)].join("+"));
  stop();
}
function keyup(event: KeyboardEvent) {
  if (recording.value) held.value = modifiers(event);
}
</script>

<template>
  <div class="keybind" :class="{ recording, failed }">
    <button
      ref="button"
      type="button"
      class="keybind-button"
      :aria-labelledby="row?.labelId"
      :aria-description="recording ? 'Recording. Press a key combination, Escape to cancel, Backspace to clear.' : `Shortcut ${spoken}. Press to record.`"
      :aria-pressed="recording"
      @click="recording ? stop() : start()"
      @keydown="keydown"
      @keyup="keyup"
      @blur="stop"
    >
      <template v-if="recording">
        <span class="rec-dot" aria-hidden="true"></span>
        <template v-if="heldKeys.length">
          <kbd v-for="key in heldKeys" :key="key">{{ key }}</kbd>
        </template>
        <span v-else class="hint">Press keys…</span>
      </template>
      <template v-else-if="keys.length">
        <kbd v-for="(key, index) in keys" :key="index">{{ key }}</kbd>
      </template>
      <span v-else class="hint">Not set</span>
    </button>
    <span
      v-if="failed && !recording"
      class="material-symbols-outlined warn"
      title="Could not register this shortcut. Another app may be using it."
      aria-hidden="true"
      >warning</span
    >
    <UiIconButton icon="close" label="Clear shortcut" size="sm" :disabled="!modelValue" @click="set('')" />
  </div>
</template>

<style scoped>
.keybind {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
}
.keybind-button {
  display: inline-flex;
  align-items: center;
  justify-content: flex-start;
  gap: var(--space-2);
  min-width: 168px;
  max-width: 260px;
  min-height: 36px;
  padding: 0 var(--space-3);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-md);
  background: var(--bg);
  color: var(--text);
  cursor: pointer;
  overflow: hidden;
  transition:
    border-color var(--duration-fast) var(--ease-standard),
    box-shadow var(--duration-fast) var(--ease-standard);
}
.keybind-button:hover {
  border-color: var(--text-faint);
}
.recording .keybind-button {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
}
.keybind-button:focus-visible {
  outline: none;
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
}
.failed .keybind-button {
  border-color: color-mix(in srgb, var(--danger) 60%, transparent);
}
kbd {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 24px;
  height: 24px;
  padding: 0 var(--space-3);
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-strong);
  border-bottom-width: 2px;
  background: var(--surface);
  font-family: var(--font-sans);
  font-size: var(--text-xs);
  font-weight: var(--weight-semibold);
  white-space: nowrap;
}
.hint {
  color: var(--text-faint);
  font-size: var(--text-sm);
  white-space: nowrap;
}
.rec-dot {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--danger);
  animation: pulse 1.2s ease-in-out infinite;
}
.warn {
  color: var(--danger);
  font-size: 20px;
}
@keyframes pulse {
  50% {
    opacity: 0.3;
  }
}
</style>
