<script setup lang="ts">
import { computed } from "vue";
import { formatMinutes } from "~shared/history";

// Small vertical bar chart (hour of day, weekday). Hand-written SVG; the peak bar is highlighted.

const props = withDefaults(defineProps<{ values: number[]; labels: string[]; title: string; height?: number; labelEvery?: number }>(), {
  height: 120,
  labelEvery: 1
});

const BAR_GAP = 4;
const LABEL_SPACE = 18;
const width = computed(() => Math.max(props.values.length * 22, 160));
const peak = computed(() => Math.max(0, ...props.values));
const peakIndex = computed(() => (peak.value > 0 ? props.values.indexOf(peak.value) : -1));

const bars = computed(() => {
  const slot = width.value / props.values.length;
  const chartHeight = props.height - LABEL_SPACE;
  return props.values.map((value, index) => {
    const barHeight = peak.value > 0 ? Math.max(value > 0 ? 2 : 0, (value / peak.value) * (chartHeight - 4)) : 0;
    return {
      index,
      x: index * slot + BAR_GAP / 2,
      width: Math.max(2, slot - BAR_GAP),
      y: chartHeight - barHeight,
      height: barHeight,
      centre: index * slot + slot / 2,
      label: props.labels[index] ?? "",
      showLabel: index % props.labelEvery === 0,
      tooltip: `${props.labels[index] ?? ""}: ${value > 0 ? formatMinutes(value) : "no listening"}`
    };
  });
});
</script>

<template>
  <svg class="bars" :viewBox="`0 0 ${width} ${height}`" role="img" :aria-label="title">
    <line :x1="0" :x2="width" :y1="height - LABEL_SPACE + 0.5" :y2="height - LABEL_SPACE + 0.5" class="axis" />
    <g v-for="bar in bars" :key="bar.index">
      <rect :x="bar.x" :y="bar.y" :width="bar.width" :height="bar.height" rx="3" :class="{ peak: bar.index === peakIndex }">
        <title>{{ bar.tooltip }}</title>
      </rect>
      <text v-if="bar.showLabel" :x="bar.centre" :y="height - 4" text-anchor="middle">{{ bar.label }}</text>
    </g>
  </svg>
</template>

<style scoped>
.bars {
  display: block;
  width: 100%;
  height: auto;
  overflow: visible;
}

rect {
  fill: color-mix(in srgb, var(--accent) 45%, var(--surface-strong));
  transition: fill 120ms ease;
}

rect.peak,
rect:hover {
  fill: var(--accent);
}

.axis {
  stroke: var(--border);
}

text {
  fill: var(--text-faint);
  font-size: 9px;
}
</style>
