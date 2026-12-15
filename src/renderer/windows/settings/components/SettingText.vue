<script setup lang="ts">
// Text field with inline validation. The model follows every keystroke; `commit` fires on change/Enter when valid.
import { useRow } from "./row";

const props = withDefaults(
  defineProps<{
    modelValue: string;
    /** Validation message (empty = valid). Shown under the field; commit is skipped while invalid. */
    error?: string;
    placeholder?: string;
    maxlength?: number;
    type?: "text" | "password";
    inputmode?: "text" | "numeric";
    label?: string;
    disabled?: boolean;
    monospace?: boolean;
  }>(),
  { error: "", placeholder: undefined, maxlength: undefined, type: "text", inputmode: "text", label: undefined, disabled: false, monospace: false }
);
const emit = defineEmits<{ "update:modelValue": [value: string]; "commit": [value: string] }>();
const row = useRow();
function input(event: Event) {
  emit("update:modelValue", (event.target as HTMLInputElement).value);
}
function change() {
  if (!props.error) emit("commit", props.modelValue);
}
</script>

<template>
  <div class="text-field" :class="{ invalid: !!error }">
    <input
      :type="type"
      :inputmode="inputmode"
      :value="modelValue"
      :placeholder="placeholder"
      :maxlength="maxlength"
      :disabled="disabled"
      :class="{ mono: monospace }"
      :aria-label="label"
      :aria-labelledby="label ? undefined : row?.labelId"
      :aria-describedby="row?.descriptionId"
      :aria-invalid="!!error || undefined"
      autocomplete="off"
      spellcheck="false"
      @input="input"
      @change="change"
      @keydown.enter="($event.target as HTMLInputElement).blur()"
    />
    <p v-if="error" class="field-error" role="alert"><span class="material-symbols-outlined" aria-hidden="true">error</span>{{ error }}</p>
  </div>
</template>

<style scoped>
.text-field {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: var(--space-2);
  width: min(100%, 300px);
  min-width: 0;
}
input {
  width: 100%;
  min-width: 0;
  height: 36px;
  padding: 0 var(--space-4);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-md);
  background: var(--bg);
  color: var(--text);
  font-size: var(--text-sm);
  transition:
    border-color var(--duration-fast) var(--ease-standard),
    box-shadow var(--duration-fast) var(--ease-standard);
}
input.mono {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
}
input::placeholder {
  color: var(--text-faint);
}
input:hover:not(:disabled) {
  border-color: var(--text-faint);
}
input:focus-visible {
  outline: none;
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
}
input:disabled {
  opacity: 0.5;
}
.invalid input {
  border-color: var(--danger);
}
.invalid input:focus-visible {
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--danger) 25%, transparent);
}
.field-error {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  margin: 0;
  color: var(--danger);
  font-size: var(--text-xs);
  line-height: var(--leading-normal);
}
.field-error .material-symbols-outlined {
  font-size: 15px;
  margin-top: 1px;
}
</style>
