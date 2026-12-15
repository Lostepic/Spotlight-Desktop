<script setup lang="ts">
// One row of a UiMenu. Renders a <button role="menuitem"> (or menuitemradio/checkbox when `checked` is set).
const props = withDefaults(
  defineProps<{
    icon?: string;
    /** Secondary text on the right (a shortcut or value). */
    hint?: string;
    /** Set for radio/check items; shows a check mark when true. */
    checked?: boolean | undefined;
    radio?: boolean;
    danger?: boolean;
    disabled?: boolean;
    /** Keep the menu open after choosing this item. */
    keepOpen?: boolean;
  }>(),
  { icon: undefined, hint: undefined, checked: undefined, radio: false, danger: false, disabled: false, keepOpen: false }
);
const role = props.checked === undefined ? "menuitem" : props.radio ? "menuitemradio" : "menuitemcheckbox";
</script>

<template>
  <button
    type="button"
    class="ui-menu-item"
    :class="{ danger }"
    :role="role"
    :aria-checked="checked === undefined ? undefined : checked"
    :aria-disabled="disabled || undefined"
    :disabled="disabled"
    :data-keep-open="keepOpen || undefined"
    tabindex="-1"
  >
    <span v-if="icon" class="material-symbols-outlined icon" aria-hidden="true">{{ icon }}</span>
    <span class="label"><slot /></span>
    <span v-if="hint" class="hint">{{ hint }}</span>
    <span v-if="checked" class="material-symbols-outlined check" aria-hidden="true">check</span>
  </button>
</template>

<style scoped>
.ui-menu-item {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  width: 100%;
  min-height: 36px;
  padding: var(--space-3) var(--space-4);
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text);
  font-size: var(--text-sm);
  text-align: left;
  cursor: pointer;
}
.ui-menu-item:hover:not(:disabled),
.ui-menu-item:focus-visible {
  background: var(--surface-hover);
  outline: none;
}
.ui-menu-item:disabled {
  opacity: 0.45;
  cursor: default;
}
.ui-menu-item.danger {
  color: var(--danger);
}
.icon {
  font-size: 20px;
  color: var(--text-muted);
}
.label {
  flex: 1 1 auto;
  min-width: 0;
  overflow-wrap: break-word;
}
.hint {
  color: var(--text-faint);
  font-size: var(--text-xs);
  white-space: nowrap;
}
.check {
  font-size: 18px;
  color: var(--accent);
}
</style>
