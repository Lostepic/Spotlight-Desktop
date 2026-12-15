<script setup lang="ts">
// The one scroll container of a view. Sticky or floating chrome tells it how much room to keep clear with
// pad-top / pad-bottom (numbers are px, strings any CSS length), so the first and last items are never hidden
// behind a header, toolbar or player bar. Optional edge fades hint that there is more to scroll.
import { computed, onBeforeUnmount, onMounted, ref } from "vue";

const props = withDefaults(
  defineProps<{
    padTop?: number | string;
    padBottom?: number | string;
    /** Fade the top/bottom edge while there is more content that way. */
    fade?: boolean;
    /** "y" (default) or "x" for a horizontal shelf. */
    axis?: "x" | "y";
    /** Element to render (main, section, ul, …). */
    as?: string;
  }>(),
  { padTop: 0, padBottom: 24, fade: false, axis: "y", as: "div" }
);
const emit = defineEmits<{ scroll: [event: Event] }>();
const el = ref<HTMLElement | null>(null);
const atStart = ref(true);
const atEnd = ref(true);

const length = (value: number | string) => (typeof value === "number" ? `${value}px` : value);
const style = computed(() => ({ "--scroll-pad-top": length(props.padTop), "--scroll-pad-bottom": length(props.padBottom) }));

function measure() {
  const node = el.value;
  if (!node) return;
  if (props.axis === "x") {
    atStart.value = node.scrollLeft <= 1;
    atEnd.value = node.scrollLeft + node.clientWidth >= node.scrollWidth - 1;
  } else {
    atStart.value = node.scrollTop <= 1;
    atEnd.value = node.scrollTop + node.clientHeight >= node.scrollHeight - 1;
  }
}
function onScroll(event: Event) {
  if (props.fade) measure();
  emit("scroll", event);
}
let observer: ResizeObserver | undefined;
onMounted(() => {
  if (!props.fade || !el.value) return;
  measure();
  observer = new ResizeObserver(measure);
  observer.observe(el.value);
  if (el.value.firstElementChild) observer.observe(el.value.firstElementChild);
});
onBeforeUnmount(() => observer?.disconnect());

/** Scrolls so `target` is visible, respecting the padding. */
function reveal(target: Element, block: "start" | "center" | "end" | "nearest" = "nearest") {
  target.scrollIntoView({ block, inline: "nearest" });
}
defineExpose({ el, reveal, measure });
</script>

<template>
  <component
    :is="as"
    ref="el"
    class="scroll-area ui-scroll-area"
    :class="{ 'horizontal': axis === 'x', fade, 'at-start': atStart, 'at-end': atEnd }"
    :style="style"
    @scroll.passive="onScroll"
  >
    <slot />
  </component>
</template>

<style scoped>
.ui-scroll-area {
  position: relative;
}
.ui-scroll-area.horizontal {
  padding: 0;
  scroll-padding-inline: var(--gutter);
}
.ui-scroll-area.fade:not(.horizontal) {
  --fade-size: 28px;
  mask-image: linear-gradient(
    to bottom,
    transparent var(--scroll-pad-top),
    #000 calc(var(--scroll-pad-top) + var(--fade-size)),
    #000 calc(100% - var(--fade-size)),
    transparent 100%
  );
}
.ui-scroll-area.fade.at-start:not(.horizontal) {
  mask-image: linear-gradient(to bottom, #000 calc(100% - var(--fade-size)), transparent 100%);
}
.ui-scroll-area.fade.at-end:not(.horizontal) {
  mask-image: linear-gradient(to bottom, transparent var(--scroll-pad-top), #000 calc(var(--scroll-pad-top) + var(--fade-size)));
}
.ui-scroll-area.fade.at-start.at-end {
  mask-image: none;
}
.ui-scroll-area.fade.horizontal {
  --fade-size: 32px;
  mask-image: linear-gradient(to right, transparent, #000 var(--fade-size), #000 calc(100% - var(--fade-size)), transparent);
}
.ui-scroll-area.fade.horizontal.at-start {
  mask-image: linear-gradient(to right, #000 calc(100% - var(--fade-size)), transparent);
}
.ui-scroll-area.fade.horizontal.at-end {
  mask-image: linear-gradient(to right, transparent, #000 var(--fade-size));
}
.ui-scroll-area.fade.horizontal.at-start.at-end {
  mask-image: none;
}
</style>
