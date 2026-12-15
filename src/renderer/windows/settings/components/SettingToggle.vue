<script setup lang="ts">
// On/off switch (role="switch"). Labelled by the enclosing SettingRow unless `label` is given.
import { useRow } from "./row";

const props = withDefaults(defineProps<{ modelValue: boolean; label?: string; disabled?: boolean }>(), { label: undefined, disabled: false });
const emit = defineEmits<{ "update:modelValue": [value: boolean]; "change": [value: boolean] }>();
const row = useRow();
function flip() {
  if (props.disabled) return;
  const value = !props.modelValue;
  emit("update:modelValue", value);
  emit("change", value);
}
</script>

<template>
  <button
    type="button"
    role="switch"
    class="toggle"
    :class="{ on: modelValue }"
    :aria-checked="modelValue"
    :aria-label="label"
    :aria-labelledby="label ? undefined : row?.labelId"
    :aria-describedby="row?.descriptionId"
    :disabled="disabled"
    @click="flip"
  >
    <span class="track" aria-hidden="true"><span class="knob"></span></span>
  </button>
</template>

<style scoped>
.toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 48px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-pill);
  background: transparent;
  cursor: pointer;
}
.toggle:disabled {
  cursor: default;
  opacity: 0.45;
}
.track {
  position: relative;
  display: block;
  width: 42px;
  height: 24px;
  border-radius: var(--radius-pill);
  background: var(--surface-strong);
  box-shadow: inset 0 0 0 1px var(--border-strong);
  transition:
    background-color var(--duration-normal) var(--ease-standard),
    box-shadow var(--duration-normal) var(--ease-standard);
}
.knob {
  position: absolute;
  top: 3px;
  left: 3px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--text);
  box-shadow: var(--shadow-sm);
  transition:
    transform var(--duration-normal) var(--ease-emphasized),
    background-color var(--duration-normal) var(--ease-standard);
}
.toggle.on .track {
  background: var(--accent);
  box-shadow: none;
}
.toggle.on .knob {
  transform: translateX(18px);
  background: var(--accent-ink);
}
.toggle:hover:not(:disabled) .track {
  box-shadow: inset 0 0 0 1px var(--text-faint);
}
.toggle.on:hover:not(:disabled) .track {
  background: color-mix(in srgb, var(--accent) 88%, var(--text));
  box-shadow: none;
}
.toggle:focus-visible {
  outline: none;
}
/* Light theme: white knob on a grey track when off. */
:root[data-theme="3"] .toggle:not(.on) .knob {
  background: #fff;
  box-shadow: 0 1px 3px rgb(0 0 0 / 0.3);
}
:root[data-theme="3"] .toggle:not(.on) .track {
  background: color-mix(in srgb, var(--text) 22%, transparent);
  box-shadow: none;
}
.toggle:focus-visible .track {
  box-shadow: var(--focus-ring);
}
</style>
