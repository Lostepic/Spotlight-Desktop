<script setup lang="ts" generic="T extends string | number">
// A small set of mutually exclusive options (radiogroup). Arrow keys move and select, like native radios.
import { ref } from "vue";
import { useRow } from "./row";

const props = withDefaults(
  defineProps<{ modelValue: T; options: ReadonlyArray<{ value: T; label: string; icon?: string }>; label?: string; disabled?: boolean }>(),
  { label: undefined, disabled: false }
);
const emit = defineEmits<{ "update:modelValue": [value: T]; "change": [value: T] }>();
const row = useRow();
const buttons = ref<HTMLButtonElement[]>([]);

function choose(value: T) {
  if (props.disabled || value === props.modelValue) return;
  emit("update:modelValue", value);
  emit("change", value);
}
function keydown(event: KeyboardEvent, index: number) {
  const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
  if (!step) return;
  event.preventDefault();
  const next = (index + step + props.options.length) % props.options.length;
  choose(props.options[next].value);
  buttons.value[next]?.focus();
}
</script>

<template>
  <div class="segmented" role="radiogroup" :aria-label="label" :aria-labelledby="label ? undefined : row?.labelId" :aria-disabled="disabled || undefined">
    <button
      v-for="(option, index) in options"
      :key="String(option.value)"
      ref="buttons"
      type="button"
      role="radio"
      class="segment"
      :class="{ selected: option.value === modelValue }"
      :aria-checked="option.value === modelValue"
      :tabindex="option.value === modelValue ? 0 : -1"
      :disabled="disabled"
      @click="choose(option.value)"
      @keydown="keydown($event, index)"
    >
      <span v-if="option.icon" class="material-symbols-outlined" aria-hidden="true">{{ option.icon }}</span>
      <span class="truncate">{{ option.label }}</span>
    </button>
  </div>
</template>

<style scoped>
.segmented {
  display: inline-flex;
  max-width: 100%;
  padding: 3px;
  gap: 2px;
  border-radius: var(--radius-md);
  background: var(--surface);
  border: 1px solid var(--border);
}
.segment {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  min-width: 0;
  min-height: 30px;
  padding: 0 var(--space-4);
  border: 0;
  border-radius: calc(var(--radius-md) - 3px);
  background: transparent;
  color: var(--text-muted);
  font-size: var(--text-sm);
  font-weight: var(--weight-medium);
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}
.segment .material-symbols-outlined {
  font-size: 18px;
}
.segment:hover:not(:disabled):not(.selected) {
  background: var(--surface-hover);
  color: var(--text);
}
.segment.selected {
  background: var(--bg-elevated);
  color: var(--text);
  box-shadow:
    var(--shadow-sm),
    inset 0 0 0 1px var(--border-strong);
}
.segment:disabled {
  cursor: default;
  opacity: 0.5;
}
</style>
