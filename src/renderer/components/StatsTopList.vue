<script setup lang="ts">
import { computed } from "vue";
import { formatMinutes, type HistoryTopItem, type SpotifyTopItem } from "~shared/history";

// Ranked list for top tracks / artists / albums (local history) or Spotify's own top lists.

type Item = (HistoryTopItem | SpotifyTopItem) & Partial<Pick<HistoryTopItem, "plays" | "minutes" | "firstPlayedAt">>;

const props = withDefaults(
  defineProps<{ items: Item[]; metric?: "plays" | "minutes" | "none"; limit?: number; round?: boolean; showFirst?: boolean; empty?: string }>(),
  {
    metric: "plays",
    limit: 10,
    round: false,
    showFirst: false,
    empty: "Nothing here yet."
  }
);
const emit = defineEmits<{ play: [uri: string] }>();

const rows = computed(() => props.items.slice(0, props.limit));
const max = computed(() => Math.max(1, ...rows.value.map(item => (props.metric === "minutes" ? (item.minutes ?? 0) : (item.plays ?? 0)))));

function value(item: Item): string {
  if (props.metric === "minutes") return formatMinutes(item.minutes ?? 0);
  if (props.metric === "plays") return `${item.plays ?? 0} ${item.plays === 1 ? "play" : "plays"}`;
  return "";
}

function share(item: Item): number {
  const amount = props.metric === "minutes" ? (item.minutes ?? 0) : (item.plays ?? 0);
  return Math.round((amount / max.value) * 100);
}

function firstHeard(item: Item): string {
  return item.firstPlayedAt
    ? `First heard ${new Date(item.firstPlayedAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}`
    : "";
}

function playable(item: Item): boolean {
  return !!item.uri && /^spotify:(track|episode|album|artist|playlist):[A-Za-z0-9]{22}$/.test(item.uri);
}
</script>

<template>
  <ol v-if="rows.length" class="top-list">
    <li v-for="(item, index) in rows" :key="('key' in item && item.key) || item.uri || `${item.title}-${index}`">
      <span class="rank">{{ index + 1 }}</span>
      <span class="art" :class="{ round }">
        <img v-if="item.artworkUrl" :src="item.artworkUrl" alt="" loading="lazy" referrerpolicy="no-referrer" />
        <span v-else class="material-symbols-outlined" aria-hidden="true">{{ round ? "person" : "music_note" }}</span>
      </span>
      <span class="copy">
        <strong :title="item.title">{{ item.title }}</strong>
        <small v-if="item.subtitle || (showFirst && item.firstPlayedAt)">{{ showFirst && item.firstPlayedAt ? firstHeard(item) : item.subtitle }}</small>
      </span>
      <span class="value">
        <template v-if="metric !== 'none'">
          <span>{{ value(item) }}</span>
          <span class="meter" aria-hidden="true"><span :style="{ width: `${share(item)}%` }" /></span>
        </template>
      </span>
      <button v-if="playable(item)" class="play" :aria-label="`Play ${item.title}`" @click="emit('play', item.uri as string)">
        <span class="material-symbols-outlined" aria-hidden="true">play_arrow</span>
      </button>
      <span v-else aria-hidden="true" />
    </li>
  </ol>
  <p v-else class="empty">{{ empty }}</p>
</template>

<style scoped>
.top-list {
  display: grid;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}

li {
  display: grid;
  grid-template-columns: 22px 44px minmax(0, 1fr) auto 32px;
  align-items: center;
  gap: 12px;
  padding: 6px 8px;
  border-radius: 8px;
}

li:hover {
  background: var(--surface-hover);
}

.rank {
  color: var(--text-faint);
  font-variant-numeric: tabular-nums;
  text-align: right;
}

li:first-child .rank {
  color: var(--accent);
  font-weight: 700;
}

.art {
  display: grid;
  width: 44px;
  height: 44px;
  overflow: hidden;
  place-items: center;
  border-radius: 6px;
  background: var(--surface-strong);
  color: var(--text-faint);
}

.art.round {
  border-radius: 50%;
}

.art img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.copy {
  display: grid;
  min-width: 0;
}

.copy strong,
.copy small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.copy strong {
  color: var(--text);
  font-weight: 600;
}

.copy small {
  color: var(--text-muted);
}

.value {
  display: grid;
  justify-items: end;
  gap: 4px;
  min-width: 0;
  color: var(--text-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.meter {
  width: 80px;
  height: 3px;
  overflow: hidden;
  border-radius: 2px;
  background: var(--surface-strong);
}

.meter span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--accent);
}

.play {
  display: grid;
  width: 32px;
  height: 32px;
  place-items: center;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
  opacity: 0;
  cursor: pointer;
}

li:hover .play,
.play:focus-visible {
  opacity: 1;
}

.play:hover {
  background: var(--accent);
  color: var(--accent-ink);
}

.empty {
  margin: 0;
  padding: 12px 8px;
  color: var(--text-faint);
}
</style>
