<script setup lang="ts">
// Icon-only button with a required accessible label (also the tooltip). Sizes: "sm" 28 px (dense desktop chrome,
// hit area padded to 32), "md" 36 px (default), "lg" 48 px, "touch" 48 px with a 44 px minimum (Small Display).
// pressed makes it a toggle (aria-pressed) and fills the icon.
const props = withDefaults(
  defineProps<{
    icon: string;
    label: string;
    size?: "sm" | "md" | "lg" | "touch";
    variant?: "ghost" | "soft" | "solid";
    pressed?: boolean | undefined;
    /** Show a tooltip (title). Default true; set false when a visible label sits next to it. */
    tooltip?: boolean;
    disabled?: boolean;
    type?: "button" | "submit";
  }>(),
  { size: "md", variant: "ghost", pressed: undefined, tooltip: true, disabled: false, type: "button" }
);
void props;
</script>

<template>
  <button
    :type="type"
    class="ui-icon-button"
    :class="[`size-${size}`, `variant-${variant}`, { pressed }]"
    :aria-label="label"
    :aria-pressed="pressed"
    :title="tooltip ? label : undefined"
    :disabled="disabled"
  >
    <span class="material-symbols-outlined" :class="{ filled: pressed }" aria-hidden="true">{{ icon }}</span>
    <slot />
  </button>
</template>

<style scoped>
.ui-icon-button {
  --size: 36px;
  --icon: 22px;
  position: relative;
  flex: none;
  display: inline-grid;
  place-items: center;
  width: var(--size);
  height: var(--size);
  padding: 0;
  border: 0;
  border-radius: var(--radius-pill);
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard),
    transform var(--duration-fast) var(--ease-standard);
}
.ui-icon-button .material-symbols-outlined {
  font-size: var(--icon);
}
.size-sm {
  --size: 28px;
  --icon: 18px;
}
/* Keep a 32 px hit area around small buttons without changing their layout size. */
.size-sm::after {
  content: "";
  position: absolute;
  inset: -2px;
}
.size-lg {
  --size: 48px;
  --icon: 26px;
}
.size-touch {
  --size: max(48px, var(--hit-touch));
  --icon: 28px;
}
.ui-icon-button:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text);
}
.ui-icon-button:active:not(:disabled) {
  transform: scale(0.94);
}
.ui-icon-button:disabled {
  opacity: 0.4;
  cursor: default;
}
.variant-soft {
  background: var(--surface);
  color: var(--text);
}
.variant-solid {
  background: var(--accent);
  color: var(--accent-ink);
}
.variant-solid:hover:not(:disabled) {
  background: color-mix(in srgb, var(--accent) 88%, var(--text));
  color: var(--accent-ink);
}
.pressed {
  color: var(--accent);
}
</style>
