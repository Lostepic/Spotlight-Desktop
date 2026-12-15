<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import UiMenu from "./ui/UiMenu.vue";
import { pageHidden } from "./page-visibility";
import UiMenuItem from "./ui/UiMenuItem.vue";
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
// With `idleButton` it also shows a plain bedtime button while no timer runs. The menu is a shared UiMenu
// (teleported, above the player bar, kept inside the window); `large` gives touch-sized rows (Small Display).

const props = withDefaults(defineProps<{ idleButton?: boolean; large?: boolean }>(), { idleButton: true, large: false });

const bridge = window.spotlight as unknown as PartialPowerBridge;
const available = typeof bridge.sleepTimer?.start === "function";
const status = ref<SleepTimerStatus>(INACTIVE_SLEEP_TIMER);
const now = ref(Date.now());
const menuOpen = ref(false);
const trigger = ref<HTMLButtonElement>(null);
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

// The countdown only needs to tick while the window is visible; it catches up the moment it shows again.
watch(
  () => [status.value.active, pageHidden.value] as const,
  ([activeTimer, hidden]) => {
    if (activeTimer && !hidden && !ticker) {
      now.value = Date.now();
      ticker = setInterval(() => (now.value = Date.now()), 1000);
    } else if ((!activeTimer || hidden) && ticker) {
      clearInterval(ticker);
      ticker = undefined;
    }
  },
  { immediate: true }
);

function start(request: SleepTimerRequest) {
  bridge.sleepTimer?.start?.(request);
}
function cancel() {
  bridge.sleepTimer?.cancel?.();
}

let removeStatus: (() => void) | undefined;
onMounted(() => {
  removeStatus = bridge.sleepTimer?.onStatus?.(value => (status.value = value));
  void bridge.sleepTimer
    ?.getStatus?.()
    .then(value => value && (status.value = value))
    .catch((): void => undefined);
});
onBeforeUnmount(() => {
  removeStatus?.();
  if (ticker) clearInterval(ticker);
});
</script>

<template>
  <div v-if="available && (status.active || props.idleButton)" class="sleep-timer" :class="{ large: props.large }">
    <button
      ref="trigger"
      class="chip"
      :class="{ active: status.active, fading: status.fading }"
      :aria-label="description"
      :title="description"
      aria-haspopup="menu"
      :aria-expanded="menuOpen"
      @click="menuOpen = !menuOpen"
    >
      <span class="material-symbols-outlined" :class="{ filled: status.active }" aria-hidden="true">bedtime</span>
      <span v-if="status.active" class="time">{{ label }}</span>
    </button>
    <UiMenu v-model:open="menuOpen" :anchor="trigger" label="Sleep timer" placement="top-end" class="sleep-menu" :class="{ 'touch-menu': props.large }">
      <p class="sleep-menu-title" aria-hidden="true">
        <span>Sleep timer</span><span v-if="status.active" class="sleep-menu-state">{{ label }}</span>
      </p>
      <UiMenuItem v-for="minutes in SLEEP_TIMER_PRESETS" :key="minutes" icon="timer" @click="start({ kind: 'minutes', minutes })">
        {{ minutes }} minutes
      </UiMenuItem>
      <UiMenuItem icon="music_note" :checked="status.active && status.kind === 'endOfTrack' ? true : undefined" @click="start({ kind: 'endOfTrack' })">
        End of this song
      </UiMenuItem>
      <template v-if="status.active">
        <hr class="sleep-menu-divider" />
        <UiMenuItem icon="timer_off" danger @click="cancel">Turn off timer</UiMenuItem>
      </template>
      <p class="sleep-menu-note">Fades out over the last {{ status.fadeSeconds }} s, then pauses.</p>
    </UiMenu>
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
@media (prefers-reduced-motion: reduce) {
  .chip.fading .material-symbols-outlined {
    animation: none;
    opacity: 0.6;
  }
}
</style>

<style>
/* Teleported menu (UiMenu): not scoped. */
.ui-popover.sleep-menu {
  min-width: 220px;
  max-width: min(300px, calc(100vw - 16px));
}
.sleep-menu-title {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-3);
  margin: 0;
  padding: var(--space-3) var(--space-4) var(--space-2);
  font-size: var(--text-xs);
  font-weight: var(--weight-semibold);
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--text-faint);
}
.sleep-menu-state {
  color: var(--accent);
  font-variant-numeric: tabular-nums;
  letter-spacing: 0;
}
.sleep-menu-divider {
  margin: var(--space-2) var(--space-3);
  border: 0;
  border-top: 1px solid var(--border);
}
.sleep-menu-note {
  margin: var(--space-2) 0 0;
  padding: var(--space-3) var(--space-4) var(--space-2);
  border-top: 1px solid var(--border);
  font-size: var(--text-xs);
  line-height: var(--leading-normal);
  color: var(--text-faint);
}
</style>
