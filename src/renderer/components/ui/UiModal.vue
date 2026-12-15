<script setup lang="ts">
// Modal dialog or sheet. Teleported to <body> on the --z-modal layer with a scrim; traps Tab, closes on Escape and
// scrim click (unless `persistent`), restores focus on close, and keeps its body as the only scroll area so the
// header and footer never scroll away. variant "dialog" is centred; "sheet" rises from the bottom (Small Display,
// narrow windows) and becomes full-height under 520 px. See docs/UI.md.
import { nextTick, onBeforeUnmount, ref, useId, watch } from "vue";
import { focusableIn, trapTab } from "./floating";

defineOptions({ inheritAttrs: false });
const props = withDefaults(
  defineProps<{
    open: boolean;
    title?: string;
    /** Accessible label when there is no visible title. */
    label?: string;
    variant?: "dialog" | "sheet";
    /** "sm" 400, "md" 560 (default), "lg" 760, "xl" 1040 px max width. */
    size?: "sm" | "md" | "lg" | "xl";
    /** Ignore Escape and scrim clicks (forms with unsaved input). */
    persistent?: boolean;
    /** Show the close button in the header (default true). */
    closable?: boolean;
    /** Use the palette layer instead of the modal layer (command palette). */
    layer?: "modal" | "palette";
  }>(),
  { title: undefined, label: undefined, variant: "dialog", size: "md", persistent: false, closable: true, layer: "modal" }
);
const emit = defineEmits<{ "update:open": [value: boolean]; "close": [] }>();
const dialog = ref<HTMLElement | null>(null);
const titleId = useId();

function close() {
  if (!props.open) return;
  emit("update:open", false);
  emit("close");
}
function keydown(event: KeyboardEvent) {
  if (event.key === "Escape" && !props.persistent) {
    event.stopPropagation();
    event.preventDefault();
    close();
  } else if (dialog.value) trapTab(event, dialog.value);
}
let returnFocus: HTMLElement | null = null;
watch(
  () => props.open,
  async open => {
    if (open) {
      returnFocus = document.activeElement as HTMLElement | null;
      await nextTick();
      if (!dialog.value) return;
      const preferred = dialog.value.querySelector<HTMLElement>("[autofocus], [data-autofocus]");
      (preferred ?? focusableIn(dialog.value).find(el => !el.classList.contains("ui-modal-close")) ?? dialog.value).focus({ preventScroll: true });
    } else if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
  },
  { immediate: true }
);
onBeforeUnmount(() => {
  if (props.open && returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
});
defineExpose({ close, dialog });
</script>

<template>
  <Teleport to="body">
    <Transition :name="variant === 'sheet' ? 'sheet' : 'pop'" appear>
      <div v-if="open" class="ui-modal-layer" :class="[`layer-${layer}`, `variant-${variant}`]" @keydown="keydown">
        <div class="ui-modal-scrim" aria-hidden="true" @click="!persistent && close()" />
        <section
          ref="dialog"
          class="ui-modal surface-overlay"
          :class="[`size-${size}`]"
          role="dialog"
          aria-modal="true"
          :aria-labelledby="title ? titleId : undefined"
          :aria-label="title ? undefined : label"
          tabindex="-1"
          v-bind="$attrs"
        >
          <header v-if="title || closable || $slots.header" class="ui-modal-header">
            <slot name="header">
              <h2 v-if="title" :id="titleId" class="ui-modal-title">{{ title }}</h2>
            </slot>
            <button v-if="closable" type="button" class="ui-modal-close" aria-label="Close" title="Close (Esc)" @click="close">
              <span class="material-symbols-outlined" aria-hidden="true">close</span>
            </button>
          </header>
          <div class="ui-modal-body">
            <slot :close="close" />
          </div>
          <footer v-if="$slots.footer" class="ui-modal-footer">
            <slot name="footer" :close="close" />
          </footer>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.ui-modal-layer {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal);
  display: grid;
  place-items: center;
  padding: var(--space-7) var(--space-5);
}
.ui-modal-layer.layer-palette {
  z-index: var(--z-palette);
  align-items: start;
  padding-top: clamp(24px, 12vh, 140px);
}
.ui-modal-scrim {
  position: absolute;
  inset: 0;
  background: var(--scrim);
  backdrop-filter: blur(4px);
}
.ui-modal {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  max-height: 100%;
  min-height: 0;
  overflow: hidden;
  outline: none;
}
.size-sm {
  max-width: 400px;
}
.size-md {
  max-width: 560px;
}
.size-lg {
  max-width: 760px;
}
.size-xl {
  max-width: 1040px;
}
.ui-modal-header {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  padding: var(--space-5) var(--space-5) var(--space-3) var(--space-6);
  flex: none;
}
.ui-modal-title {
  flex: 1 1 auto;
  min-width: 0;
  margin: 0;
  font-size: var(--text-lg);
  font-weight: var(--weight-bold);
}
.ui-modal-close {
  flex: none;
  display: grid;
  place-items: center;
  width: var(--hit-min);
  height: var(--hit-min);
  margin-left: auto;
  border: 0;
  border-radius: var(--radius-pill);
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.ui-modal-close:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.ui-modal-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: var(--space-3) var(--space-6) var(--space-6);
}
.ui-modal-footer {
  flex: none;
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-3);
  padding: var(--space-4) var(--space-6) var(--space-5);
  border-top: 1px solid var(--border);
}

/* Sheet: anchored to the bottom edge, full width on narrow screens. */
.variant-sheet {
  place-items: end center;
  padding: var(--space-5) var(--space-5) 0;
}
.variant-sheet .ui-modal {
  border-bottom-left-radius: 0;
  border-bottom-right-radius: 0;
  max-height: calc(100% - var(--space-5));
}
@media (max-width: 520px) {
  .variant-sheet {
    padding: 0;
  }
  .variant-sheet .ui-modal {
    max-width: none;
    max-height: 100%;
    height: 100%;
    border-radius: 0;
  }
  .ui-modal-layer:not(.variant-sheet) {
    padding: var(--space-4);
  }
}
@media (pointer: coarse) {
  .ui-modal-close {
    width: var(--hit-touch);
    height: var(--hit-touch);
  }
}
</style>
