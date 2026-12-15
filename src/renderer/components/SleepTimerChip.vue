<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  formatCountdown,
  INACTIVE_SLEEP_TIMER,
  SLEEP_TIMER_PRESETS,
  type PartialPowerBridge,
  type SleepTimerRequest,
  type SleepTimerStatus
} from "~shared/palette";

// Sleep timer chip for the player bar and Small Display. Shows the countdown while a timer runs
// (a moon that dims while the volume fades) and opens a small menu to start, change or cancel it.
// With `idleButton` it also shows a plain bedtime button while no timer runs.

const props = withDefaults(defineProps<{ idleButton?: boolean; large?: boolean }>(), { idleButton: true, large: false });

const bridge = window.spotlight as unknown as PartialPowerBridge;
const available = typeof bridge.sleepTimer?.start === "function";
const status = ref<SleepTimerStatus>(INACTIVE_SLEEP_TIMER);
const now = ref(Date.now());
const menuOpen = ref(false);
const root = ref<HTMLElement>(null);
const trigger = ref<HTMLButtonElement>(null);
const menu = ref<HTMLElement>(null);
const menuId = `sleep-menu-${Math.random().toString(36).slice(2, 8)}`;
let ticker: ReturnType<typeof setInterval> | undefined;

const label = computed(() => {
  if (!status.value.active) return "Sleep timer";
  if (status.value.kind === "endOfTrack") return status.value.fading ? "Fading out" : "End of song";
  return status.value.endsAt ? formatCountdown(status.value.endsAt - now.value) : "Sleep timer";
});
const description = computed(() => {
  if (!status.value.active) return "Sleep timer off";
  if (status.value.kind === "endOfTrack") return `Sleep timer: pauses at the end of this song${status.value.fading ? ", fading out" : ""}`;
  return `Sleep timer: pauses in ${label.value}${status.value.fading ? ", fading out" : ""}`;
});

watch(
  () => status.value.active,
  activeTimer => {
    if (activeTimer && !ticker) ticker = setInterval(() => (now.value = Date.now()), 1000);
    else if (!activeTimer && ticker) {
      clearInterval(ticker);
      ticker = undefined;
    }
  },
  { immediate: true }
);

function start(request: SleepTimerRequest) {
  bridge.sleepTimer?.start?.(request);
  closeMenu(true);
}
function cancel() {
  bridge.sleepTimer?.cancel?.();
  closeMenu(true);
}
function toggleMenu() {
  if (menuOpen.value) return closeMenu(true);
  menuOpen.value = true;
  void nextTick(() => menu.value?.querySelector<HTMLElement>("[role=menuitem]")?.focus());
}
function closeMenu(focusTrigger = false) {
  menuOpen.value = false;
  if (focusTrigger) void nextTick(() => trigger.value?.focus());
}
function menuKeydown(event: KeyboardEvent) {
  const items = [...(menu.value?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
  const index = items.indexOf(document.activeElement as HTMLElement);
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    closeMenu(true);
  } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const next = (index + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length;
    items[next]?.focus();
  } else if (event.key === "Home" || event.key === "End") {
    event.preventDefault();
    items[event.key === "Home" ? 0 : items.length - 1]?.focus();
  } else if (event.key === "Tab") closeMenu();
}
function outside(event: PointerEvent) {
  if (menuOpen.value && root.value && !root.value.contains(event.target as Node)) closeMenu();
}

let removeStatus: (() => void) | undefined;
onMounted(() => {
  removeStatus = bridge.sleepTimer?.onStatus?.(value => (status.value = value));
  void bridge.sleepTimer
    ?.getStatus?.()
    .then(value => value && (status.value = value))
    .catch((): void => undefined);
  document.addEventListener("pointerdown", outside, true);
});
onBeforeUnmount(() => {
  removeStatus?.();
  if (ticker) clearInterval(ticker);
  document.removeEventListener("pointerdown", outside, true);
});
</script>

<template>
  <div v-if="available && (status.active || props.idleButton)" ref="root" class="sleep-timer" :class="{ large: props.large }">
    <button
      ref="trigger"
      class="chip"
      :class="{ active: status.active, fading: status.fading }"
      :aria-label="description"
      :title="description"
      aria-haspopup="menu"
      :aria-expanded="menuOpen"
      :aria-controls="menuOpen ? menuId : undefined"
      @click="toggleMenu"
    >
      <span class="material-symbols-outlined" aria-hidden="true">bedtime</span>
      <span v-if="status.active" class="time">{{ label }}</span>
    </button>
    <div v-if="menuOpen" :id="menuId" ref="menu" class="menu" role="menu" aria-label="Sleep timer" @keydown="menuKeydown">
      <button v-for="minutes in SLEEP_TIMER_PRESETS" :key="minutes" role="menuitem" @click="start({ kind: 'minutes', minutes })">{{ minutes }} minutes</button>
      <button role="menuitem" @click="start({ kind: 'endOfTrack' })">End of this song</button>
      <button v-if="status.active" role="menuitem" class="cancel" @click="cancel">Turn off timer</button>
      <p class="note">Fades out over the last {{ status.fadeSeconds }} s, then pauses.</p>
    </div>
  </div>
</template>

<style scoped>
.sleep-timer {
  position: relative;
  display: inline-flex;
}
.chip {
  height: 32px;
  min-width: 32px;
  padding: 0 8px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--text-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  font: inherit;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}
.chip:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.chip.active {
  background: var(--accent-soft);
  color: var(--accent);
  box-shadow: inset 0 0 0 1px var(--accent-line, transparent);
}
.chip .material-symbols-outlined {
  font-size: 18px;
}
.chip.fading .material-symbols-outlined {
  animation: sleep-dim 2.4s ease-in-out infinite;
}
@keyframes sleep-dim {
  50% {
    opacity: 0.35;
  }
}
.large .chip {
  height: 44px;
  min-width: 44px;
  padding: 0 12px;
  font-size: 15px;
}
.large .chip .material-symbols-outlined {
  font-size: 24px;
}
.menu {
  position: absolute;
  right: 0;
  bottom: calc(100% + 8px);
  z-index: 30;
  min-width: 200px;
  display: grid;
  gap: 2px;
  padding: 6px;
  border-radius: 12px;
  border: 1px solid var(--border-strong);
  background: var(--bg-elevated);
  color: var(--text);
  box-shadow: 0 16px 40px #00000070;
}
.menu button {
  min-height: 36px;
  padding: 0 12px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 14px;
  text-align: left;
  cursor: pointer;
}
.large .menu button {
  min-height: 48px;
  font-size: 16px;
}
.menu button:hover,
.menu button:focus-visible {
  background: var(--surface-hover);
  outline: none;
}
.menu .cancel {
  color: var(--danger, var(--accent));
}
.note {
  margin: 4px 12px 4px;
  font-size: 11px;
  color: var(--text-faint);
}
@media (prefers-reduced-motion: reduce) {
  .chip.fading .material-symbols-outlined {
    animation: none;
    opacity: 0.6;
  }
}
</style>
