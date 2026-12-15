<script setup lang="ts">
// Text that never pushes its container wider. Default: one line with an ellipsis and the full text as a tooltip
// when it is cut. lines > 1 clamps to that many lines. marquee scrolls the cut text sideways (on hover/focus, or
// always with marquee="always") for now-playing titles; it stays still under prefers-reduced-motion.
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";

const props = withDefaults(
  defineProps<{
    text: string;
    /** Maximum lines (1 = single line with ellipsis). */
    lines?: number;
    /** false | "hover" (default when true) | "always" */
    marquee?: boolean | "hover" | "always";
    /** Element to render, e.g. "h1" or "span". */
    as?: string;
  }>(),
  { lines: 1, marquee: false, as: "span" }
);
const root = ref<HTMLElement | null>(null);
const overflowing = ref(false);
const distance = ref(0);
const marqueeMode = computed(() => (props.marquee === true ? "hover" : props.marquee || null));

function measure() {
  const el = root.value;
  if (!el) return;
  if (props.lines > 1) overflowing.value = el.scrollHeight > el.clientHeight + 1;
  else {
    // The root clips (overflow: hidden), so its scrollWidth is the full text width.
    overflowing.value = el.scrollWidth > el.clientWidth + 1;
    distance.value = Math.max(0, el.scrollWidth - el.clientWidth);
  }
}
let observer: ResizeObserver | undefined;
onMounted(() => {
  measure();
  observer = new ResizeObserver(measure);
  if (root.value) observer.observe(root.value);
});
onBeforeUnmount(() => observer?.disconnect());
watch(
  () => props.text,
  () => requestAnimationFrame(measure)
);
// About 40 px per second, never shorter than 4 s.
const duration = computed(() => `${Math.max(4, distance.value / 40 + 2)}s`);
</script>

<template>
  <component
    :is="as"
    ref="root"
    class="ui-truncate"
    :class="[lines > 1 ? 'clamp' : 'single', marqueeMode && overflowing ? `marquee marquee-${marqueeMode}` : '']"
    :style="{ '--lines': lines, '--marquee-distance': `-${distance}px`, '--marquee-duration': duration }"
    :title="overflowing ? text : undefined"
    data-ui-allow-overflow
  >
    <span class="ui-truncate-inner">{{ text }}</span>
  </component>
</template>

<style scoped>
.ui-truncate {
  display: block;
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
}
.single {
  white-space: nowrap;
  text-overflow: ellipsis;
}
.single .ui-truncate-inner {
  white-space: nowrap;
}
.clamp {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: var(--lines);
  line-clamp: var(--lines);
  overflow-wrap: anywhere;
}
/* At rest a marquee title shows an ellipsis like any other cut text; it only clips, fades and scrolls while it moves. */
.marquee .ui-truncate-inner {
  display: inline;
}
.marquee-always,
.marquee-hover:hover,
:focus-visible > .marquee-hover,
.marquee-hover:focus-within {
  text-overflow: clip;
  mask-image: linear-gradient(to right, #000 calc(100% - 24px), transparent);
}
.marquee-always .ui-truncate-inner,
.marquee-hover:hover .ui-truncate-inner,
:focus-visible > .marquee-hover .ui-truncate-inner,
.marquee-hover:focus-within .ui-truncate-inner {
  display: inline-block;
  padding-right: 24px;
  animation: ui-marquee var(--marquee-duration) ease-in-out 1s infinite alternate;
}
@keyframes ui-marquee {
  0%,
  12% {
    transform: translateX(0);
  }
  88%,
  100% {
    transform: translateX(calc(var(--marquee-distance) - 24px));
  }
}
@media (prefers-reduced-motion: reduce) {
  .marquee .ui-truncate-inner {
    display: inline !important;
    padding-right: 0 !important;
    animation: none !important;
  }
  .marquee {
    text-overflow: ellipsis !important;
    mask-image: none !important;
  }
}
</style>
