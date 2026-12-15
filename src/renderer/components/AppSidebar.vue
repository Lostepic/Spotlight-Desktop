<script setup lang="ts">
import { computed, ref } from "vue";
import { deviceBadge, type SmallDisplayPlayer } from "~shared/small-display";
import DevicePicker from "./DevicePicker.vue";

// Main window sidebar: the player views (Now Playing, Lyrics, Up Next), the browse views and the "Playing on" card.
// Below 1000 px it collapses to an icon rail (labels stay in the accessibility tree and show as tooltips).
// The nav scrolls on its own if the window is very short, so the device card is never pushed out of view.
// The device card opens the Play on picker as a popover beside it.

type SidebarItem = { view: string; label: string; icon: string };

const props = defineProps<{
  view: string;
  player: SmallDisplayPlayer;
  primary: SidebarItem[];
  browse: SidebarItem[];
  /** Small counts beside a view (songs up next). */
  badges?: Record<string, number>;
}>();
/** keyboard: the click came from the keyboard (Enter or Space), so the page heading takes focus afterwards. */
const emit = defineEmits<{ open: [view: string, keyboard: boolean] }>();
const badgeText = (count: number) => (count > 99 ? "99+" : String(count));
const itemLabel = (item: SidebarItem) => {
  const count = props.badges?.[item.view];
  return count ? `${item.label}, ${count} ${count === 1 ? "song" : "songs"}` : undefined;
};

const badge = computed(() => deviceBadge(props.player));
const devicesOpen = ref(false);
const deviceCard = ref<HTMLButtonElement | null>(null);
</script>

<template>
  <aside class="sidebar" aria-label="Library navigation">
    <nav class="sidebar-nav">
      <button
        v-for="item in primary"
        :key="item.view"
        class="nav-item"
        :aria-current="view === item.view ? 'page' : undefined"
        :aria-label="itemLabel(item)"
        :title="item.label"
        @click="emit('open', item.view, $event.detail === 0)"
      >
        <span class="material-symbols-outlined" aria-hidden="true">{{ item.icon }}</span><span class="nav-label">{{ item.label }}</span
        ><span v-if="badges?.[item.view]" class="badge" aria-hidden="true">{{ badgeText(badges[item.view]) }}</span>
      </button>
      <hr />
      <button
        v-for="item in browse"
        :key="item.view"
        class="nav-item"
        :aria-current="view === item.view ? 'page' : undefined"
        :aria-label="itemLabel(item)"
        :title="item.label"
        @click="emit('open', item.view, $event.detail === 0)"
      >
        <span class="material-symbols-outlined" aria-hidden="true">{{ item.icon }}</span><span class="nav-label">{{ item.label }}</span
        ><span v-if="badges?.[item.view]" class="badge" aria-hidden="true">{{ badgeText(badges[item.view]) }}</span>
      </button>
    </nav>
    <button
      ref="deviceCard"
      class="device-card"
      :class="{ remote: player.device && !player.engine, none: !player.device && !player.engine }"
      :aria-label="`Playing on ${badge.label}. Choose where to play`"
      :title="`Playing on ${badge.label} · ${badge.hint}`"
      aria-haspopup="dialog"
      :aria-expanded="devicesOpen"
      @click="devicesOpen = !devicesOpen"
    >
      <span class="material-symbols-outlined" aria-hidden="true">{{ badge.icon }}</span>
      <span class="device-copy"
        ><small>Playing on</small><strong>{{ badge.label }}</strong
        ><span class="quality">{{ badge.hint }}</span></span
      >
    </button>
    <DevicePicker v-if="devicesOpen" :anchor="deviceCard" placement="right-end" @close="devicesOpen = false" />
  </aside>
</template>

<style scoped>
.sidebar {
  width: var(--sidebar-width);
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  padding: var(--space-4) var(--space-3);
  background: var(--bg-sunken);
  border-right: 1px solid var(--border);
  overflow: hidden;
}
.sidebar-nav {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  overflow-x: hidden;
  overflow-y: auto;
  scrollbar-width: none;
}
.nav-item {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--space-4);
  height: 40px;
  min-width: 0;
  padding: 0 var(--space-4);
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-muted);
  font-weight: var(--weight-semibold);
  font-size: var(--text-md);
  text-align: left;
  cursor: pointer;
  transition:
    background var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}
.nav-label {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.nav-item {
  position: relative;
}
.badge {
  flex: none;
  min-width: 22px;
  padding: 1px 7px;
  margin-left: auto;
  border-radius: var(--radius-pill);
  background: var(--surface-strong);
  color: var(--text);
  font-size: var(--text-xs);
  font-weight: var(--weight-semibold);
  font-variant-numeric: tabular-nums;
  text-align: center;
}
.nav-item:hover {
  color: var(--text);
  background: var(--surface);
}
.nav-item[aria-current="page"] {
  color: var(--text);
  background: var(--surface-strong);
}
.nav-item[aria-current="page"] .material-symbols-outlined {
  color: var(--accent);
  font-variation-settings: "FILL" 1;
}
.nav-item:focus-visible,
.device-card:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
hr {
  flex: none;
  width: 100%;
  border: 0;
  border-top: 1px solid var(--border);
  margin: var(--space-3) 0;
}
.device-card {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--space-4);
  min-width: 0;
  padding: var(--space-4);
  border-radius: var(--radius-lg);
  border: 1px solid var(--accent-line);
  background: var(--accent-soft);
  color: var(--accent);
  text-align: left;
  cursor: pointer;
  transition: filter var(--duration-fast) var(--ease-standard);
}
.device-card:hover,
.device-card[aria-expanded="true"] {
  filter: brightness(1.12);
}
.device-card.none {
  border-color: var(--border-strong);
  background: var(--surface);
  color: var(--text-muted);
}
.device-copy {
  display: grid;
  min-width: 0;
  line-height: 1.25;
}
.device-copy > * {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.device-copy small {
  font-size: 10.5px;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--text-faint);
}
.device-copy strong {
  color: var(--text);
  font-size: var(--text-sm);
}
.quality {
  font-size: 11px;
}

/* Icon rail below 1000 px. */
@media (max-width: 999px) {
  .sidebar {
    width: 68px;
    padding: var(--space-4) var(--space-3);
    align-items: stretch;
  }
  .nav-item {
    justify-content: center;
    padding: 0;
    height: 44px;
  }
  .badge {
    position: absolute;
    top: 2px;
    right: 2px;
    min-width: 18px;
    padding: 0 4px;
    margin: 0;
    font-size: 10px;
    background: var(--accent);
    color: var(--accent-ink);
  }
  .nav-label,
  .device-copy {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .device-card {
    justify-content: center;
    height: 48px;
    padding: 0;
    border-radius: var(--radius-md);
  }
}

/* Forced colors (high contrast): the current view is the Highlight row; the device card is outlined. */
@media (forced-colors: active) {
  .sidebar {
    border-right: 1px solid CanvasText;
  }
  .nav-item {
    border: 1px solid transparent;
    color: ButtonText;
  }
  .nav-item[aria-current="page"] .material-symbols-outlined {
    color: inherit;
  }
  .nav-item:hover {
    border-color: Highlight;
  }
  hr {
    border-top-color: CanvasText;
  }
  .device-card,
  .device-card.none {
    border: 1px solid ButtonText;
    background: ButtonFace;
    color: ButtonText;
  }
  .device-card .device-copy > *,
  .device-copy strong,
  .device-copy small {
    color: ButtonText;
  }
}
</style>
