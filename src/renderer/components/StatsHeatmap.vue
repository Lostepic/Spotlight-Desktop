<script setup lang="ts">
import { computed } from "vue";
import { formatMinutes, type HistoryHeatmap } from "~shared/history";

// GitHub-style calendar: one column per week (Sunday first), one cell per day, five intensity levels.

const props = defineProps<{ heatmap: HistoryHeatmap }>();

const CELL = 11;
const GAP = 3;
const STEP = CELL + GAP;
const LEFT = 28;
const TOP = 18;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function startDate(): Date {
  const [year, month, day] = props.heatmap.start.split("-").map(Number);
  return new Date(year, month - 1, day);
}

const thresholds = computed(() => {
  const values = props.heatmap.minutes.filter(value => value > 0).sort((a, b) => a - b);
  if (!values.length) return [Infinity, Infinity, Infinity];
  const at = (fraction: number) => values[Math.min(values.length - 1, Math.floor(values.length * fraction))];
  return [at(0.25), at(0.5), at(0.75)];
});

function level(minutes: number): number {
  if (minutes <= 0) return 0;
  const [q1, q2, q3] = thresholds.value;
  if (minutes < q1) return 1;
  if (minutes < q2) return 2;
  if (minutes < q3) return 3;
  return 4;
}

const cells = computed(() => {
  const start = startDate();
  return props.heatmap.minutes.map((minutes, index) => {
    const offset = props.heatmap.startWeekday + index;
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index);
    return {
      key: index,
      x: LEFT + Math.floor(offset / 7) * STEP,
      y: TOP + (offset % 7) * STEP,
      level: level(minutes),
      label: `${date.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" })}: ${minutes > 0 ? formatMinutes(minutes) : "no listening"}`
    };
  });
});

const months = computed(() => {
  const start = startDate();
  const labels: { x: number; text: string }[] = [];
  props.heatmap.minutes.forEach((_, index) => {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index);
    if (date.getDate() !== 1 && index !== 0) return;
    const x = LEFT + Math.floor((props.heatmap.startWeekday + index) / 7) * STEP;
    if (labels.length && x - labels[labels.length - 1].x < STEP * 3) return;
    labels.push({ x, text: MONTHS[date.getMonth()] });
  });
  return labels;
});

const width = computed(() => LEFT + Math.ceil((props.heatmap.startWeekday + props.heatmap.minutes.length) / 7) * STEP);
const height = TOP + 7 * STEP;
const activeDays = computed(() => props.heatmap.minutes.filter(value => value > 0).length);
</script>

<template>
  <figure class="heatmap">
    <div class="scroll">
      <svg :viewBox="`0 0 ${width} ${height}`" :width="width" :height="height" role="img" :aria-label="`Listening calendar, ${activeDays} active days`">
        <text v-for="month in months" :key="`${month.x}-${month.text}`" :x="month.x" y="10" class="label">{{ month.text }}</text>
        <text v-for="row in [1, 3, 5]" :key="row" x="0" :y="TOP + row * STEP + CELL - 2" class="label">{{ DAYS[row] }}</text>
        <rect v-for="cell in cells" :key="cell.key" :x="cell.x" :y="cell.y" :width="CELL" :height="CELL" rx="2.5" :class="`cell level-${cell.level}`">
          <title>{{ cell.label }}</title>
        </rect>
      </svg>
    </div>
    <figcaption>
      <span>Less</span>
      <svg v-for="value in 5" :key="value" width="11" height="11" aria-hidden="true">
        <rect width="11" height="11" rx="2.5" :class="`cell level-${value - 1}`" />
      </svg>
      <span>More</span>
    </figcaption>
  </figure>
</template>

<style scoped>
.heatmap {
  margin: 0;
}

.scroll {
  overflow-x: auto;
  padding-bottom: 4px;
}

svg {
  display: block;
}

.label {
  fill: var(--text-faint);
  font-size: 9px;
}

.cell {
  fill: var(--accent);
  stroke: color-mix(in srgb, var(--text) 6%, transparent);
  stroke-width: 0.5;
}

.level-0 {
  fill: var(--surface-strong);
}

.level-1 {
  fill-opacity: 0.28;
}

.level-2 {
  fill-opacity: 0.5;
}

.level-3 {
  fill-opacity: 0.75;
}

.level-4 {
  fill-opacity: 1;
}

figcaption {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  margin-top: 8px;
  color: var(--text-faint);
  font-size: 11px;
}

figcaption span {
  margin: 0 4px;
}
</style>
