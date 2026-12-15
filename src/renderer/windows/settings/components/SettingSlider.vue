<script setup lang="ts">
// Range slider with its value next to it. The model updates while dragging; `change` fires on release (saves once).
import { computed } from "vue";
import { useRow } from "./row";

const props = withDefaults(
  defineProps<{ modelValue: number; min: number; max: number; step?: number; format?: (value: number) => string; label?: string; disabled?: boolean }>(),
  { step: 1, format: (value: number) => String(value), label: undefined, disabled: false }
);
const emit = defineEmits<{ "update:modelValue": [value: number]; "change": [value: number] }>();
const row = useRow();
const fill = computed(() => `${((props.modelValue - props.min) / (props.max - props.min || 1)) * 100}%`);
const text = computed(() => props.format(props.modelValue));
function input(event: Event) {
  emit("update:modelValue", Number((event.target as HTMLInputElement).value));
}
function change(event: Event) {
  emit("change", Number((event.target as HTMLInputElement).value));
}
</script>

<template>
  <div class="slider" :style="{ '--fill': fill }">
    <input
      type="range"
      :min="min"
      :max="max"
      :step="step"
      :value="modelValue"
      :disabled="disabled"
      :aria-label="label"
      :aria-labelledby="label ? undefined : row?.labelId"
      :aria-describedby="row?.descriptionId"
      :aria-valuetext="text"
      @input="input"
      @change="change"
    />
    <output class="value tabular" aria-hidden="true">{{ text }}</output>
  </div>
</template>

<style scoped>
.slider {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  width: min(100%, 300px);
}
input {
  flex: 1 1 auto;
  min-width: 0;
  height: 32px;
  margin: 0;
  background: transparent;
  appearance: none;
  cursor: pointer;
}
input:disabled {
  cursor: default;
  opacity: 0.5;
}
input::-webkit-slider-runnable-track {
  height: 6px;
  border-radius: var(--radius-pill);
  background: linear-gradient(90deg, var(--accent) 0 var(--fill), var(--surface-strong) var(--fill) 100%);
}
input::-webkit-slider-thumb {
  appearance: none;
  width: 18px;
  height: 18px;
  margin-top: -6px;
  border-radius: 50%;
  border: 0;
  background: var(--text);
  box-shadow:
    0 0 0 3px var(--bg-elevated),
    var(--shadow-sm);
  transition: transform var(--duration-fast) var(--ease-standard);
}
input:hover:not(:disabled)::-webkit-slider-thumb {
  transform: scale(1.12);
}
input:focus-visible {
  outline: none;
}
input:focus-visible::-webkit-slider-thumb {
  box-shadow: var(--focus-ring);
}
.value {
  flex: none;
  min-width: 52px;
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-sm);
  background: var(--surface);
  text-align: center;
  font-size: var(--text-sm);
  font-weight: var(--weight-semibold);
  color: var(--text);
}
</style>
