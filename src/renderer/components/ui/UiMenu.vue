<script setup lang="ts">
// A menu anchored to a button: UiPopover with role="menu", arrow-key / Home / End / type-ahead navigation and
// close-on-select. Put UiMenuItem (and optional UiMenuSeparator-style <hr>) children in the default slot.
import { nextTick, ref, watch } from "vue";
import UiPopover from "./UiPopover.vue";
import type { Placement } from "./floating";

const props = withDefaults(
  defineProps<{ open: boolean; anchor: HTMLElement | null | undefined; label: string; placement?: Placement; matchWidth?: boolean }>(),
  { placement: "bottom-start", matchWidth: false }
);
const emit = defineEmits<{ "update:open": [value: boolean] }>();
const popover = ref<InstanceType<typeof UiPopover> | null>(null);

function items(): HTMLElement[] {
  const panel = popover.value?.panel as HTMLElement | null | undefined;
  return panel ? [...panel.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"]):not(:disabled)')] : [];
}
function move(delta: number | "first" | "last") {
  const list = items();
  if (!list.length) return;
  const index = list.indexOf(document.activeElement as HTMLElement);
  const next = delta === "first" ? 0 : delta === "last" ? list.length - 1 : (index + delta + list.length) % list.length;
  list[next].focus();
}
/** Moves focus to the first enabled item (after the menu's content changed). */
function focusFirst() {
  move("first");
}
defineExpose({ focusFirst });
let typed = "";
let typedTimer: ReturnType<typeof setTimeout> | undefined;
function keydown(event: KeyboardEvent) {
  if (event.key === "ArrowDown") move(1);
  else if (event.key === "ArrowUp") move(-1);
  else if (event.key === "Home") move("first");
  else if (event.key === "End") move("last");
  else if (event.key === "Tab") emit("update:open", false);
  else if (event.key.length === 1 && /\S/.test(event.key)) {
    typed += event.key.toLowerCase();
    if (typedTimer) clearTimeout(typedTimer);
    typedTimer = setTimeout(() => (typed = ""), 600);
    items()
      .find(item => item.textContent?.trim().toLowerCase().startsWith(typed))
      ?.focus();
    return;
  } else return;
  event.preventDefault();
}
// Selecting an item (click on a menuitem) closes the menu.
function click(event: MouseEvent) {
  const item = (event.target as HTMLElement).closest('[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]');
  if (item && item.getAttribute("aria-disabled") !== "true" && !item.hasAttribute("data-keep-open")) emit("update:open", false);
}
watch(
  () => props.open,
  async open => {
    if (!open) return;
    await nextTick();
    move("first");
  }
);
</script>

<template>
  <UiPopover
    ref="popover"
    :open="open"
    :anchor="anchor"
    :placement="placement"
    :match-width="matchWidth"
    role="menu"
    :label="label"
    layer="dropdown"
    :auto-focus="false"
    panel-class="ui-menu"
    @update:open="emit('update:open', $event)"
    @keydown="keydown"
    @click="click"
  >
    <slot />
  </UiPopover>
</template>
