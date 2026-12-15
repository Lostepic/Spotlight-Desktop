<script setup lang="ts">
// Floating panel anchored to a control. Teleported to <body> (so no parent overflow or stacking context can
// clip it), positioned next to the anchor with flip + viewport clamping, closes on outside pointer-down, Escape
// and window blur, moves focus in on open and back to the anchor on close. See docs/UI.md.
import { computed, nextTick, onBeforeUnmount, ref, toRef, watch } from "vue";
import { focusableIn, useFloating, type Placement } from "./floating";

// Extra attributes and listeners (class, @keydown, @click, data-*) go on the panel, not the Teleport.
defineOptions({ inheritAttrs: false });

const props = withDefaults(
  defineProps<{
    /** v-model:open */
    open: boolean;
    /** The control the panel belongs to. Clicks on it are not "outside" (so it can toggle). */
    anchor: HTMLElement | null | undefined;
    placement?: Placement;
    offset?: number;
    /** ARIA role of the panel: "dialog" (default), "menu", "listbox" or "region". */
    role?: string;
    label?: string;
    /** Layer: "dropdown" for menus, "popover" for pickers. */
    layer?: "dropdown" | "popover";
    /** Match the anchor's width (select-like lists). */
    matchWidth?: boolean;
    /** Focus the first focusable element on open (default true). Menus focus their first item. */
    autoFocus?: boolean;
    /** Close when the window loses focus (default true). */
    closeOnBlur?: boolean;
    panelClass?: string | string[] | Record<string, boolean>;
  }>(),
  {
    placement: "bottom-start",
    offset: 6,
    role: "dialog",
    label: undefined,
    layer: "popover",
    matchWidth: false,
    autoFocus: true,
    closeOnBlur: true,
    panelClass: undefined
  }
);
const emit = defineEmits<{ "update:open": [value: boolean]; "close": [reason: "outside" | "escape" | "blur" | "select"] }>();

const panel = ref<HTMLElement | null>(null);
const anchorRef = toRef(props, "anchor");
const openRef = toRef(props, "open");
const { position } = useFloating(anchorRef, panel, openRef, () => ({ placement: props.placement, offset: props.offset }));

const style = computed(() => {
  const value: Record<string, string> = {};
  if (position.value) {
    value.left = `${position.value.left}px`;
    value.top = `${position.value.top}px`;
    value.maxHeight = `${position.value.maxHeight}px`;
    value.maxWidth = `${position.value.maxWidth}px`;
  } else {
    // First frame: measure off-screen, then position.
    value.left = "-10000px";
    value.top = "0px";
  }
  if (props.matchWidth && props.anchor) value.minWidth = `${props.anchor.getBoundingClientRect().width}px`;
  return value;
});

function close(reason: "outside" | "escape" | "blur" | "select") {
  if (!props.open) return;
  emit("update:open", false);
  emit("close", reason);
}
function onPointerDown(event: PointerEvent) {
  const target = event.target as Node | null;
  if (!target || panel.value?.contains(target) || props.anchor?.contains(target)) return;
  close("outside");
}
function onKeydown(event: KeyboardEvent) {
  if (event.key === "Escape") {
    event.stopPropagation();
    event.preventDefault();
    close("escape");
  }
}
function onBlur() {
  if (props.closeOnBlur) close("blur");
}

let returnFocus: HTMLElement | null = null;
watch(
  () => props.open,
  async open => {
    if (open) {
      returnFocus = (document.activeElement as HTMLElement) ?? null;
      document.addEventListener("pointerdown", onPointerDown, true);
      window.addEventListener("blur", onBlur);
      if (props.autoFocus) {
        await nextTick();
        const target = panel.value ? (focusableIn(panel.value)[0] ?? panel.value) : null;
        target?.focus({ preventScroll: true });
      }
    } else {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("blur", onBlur);
      // Return focus only if it was inside the panel (do not steal it from wherever the user clicked).
      const active = document.activeElement;
      if (!active || active === document.body || panel.value?.contains(active)) (props.anchor ?? returnFocus)?.focus({ preventScroll: true });
    }
  },
  { immediate: true }
);
onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", onPointerDown, true);
  window.removeEventListener("blur", onBlur);
});

defineExpose({ panel, close: () => close("select") });
</script>

<template>
  <Teleport to="body">
    <Transition name="pop">
      <div
        v-if="open"
        ref="panel"
        class="ui-popover surface-overlay"
        :class="[`layer-${layer}`, `side-${position?.side ?? 'bottom'}`, panelClass]"
        :style="style"
        :role="role"
        :aria-label="label"
        tabindex="-1"
        v-bind="$attrs"
        @keydown="onKeydown"
      >
        <slot :close="() => close('select')" :side="position?.side ?? 'bottom'" />
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.ui-popover {
  position: fixed;
  z-index: var(--z-popover);
  min-width: 160px;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: var(--space-2);
  color: var(--text);
  font-size: var(--text-sm);
  outline: none;
  transform-origin: top left;
}
.ui-popover.layer-dropdown {
  z-index: var(--z-dropdown);
}
.ui-popover.side-top {
  transform-origin: bottom left;
}
</style>
