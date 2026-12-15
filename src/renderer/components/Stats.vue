<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import {
  formatMinutes,
  HISTORY_PRESET_RANGES,
  historyRangeLabel,
  type HistoryBridge,
  type HistoryRange,
  type HistoryStats,
  type HistorySummary,
  type SpotifyTopSummary
} from "~shared/history";
import StatsBarChart from "./StatsBarChart.vue";
import StatsHeatmap from "./StatsHeatmap.vue";
import StatsTopList from "./StatsTopList.vue";
import StatsRecapCard from "./StatsRecapCard.vue";

// "Listening recap": listening stats from the local history (src/main/history), plus Spotify's own
// top lists in a separate, clearly labelled section. Aggregation runs in the main process.

const history = (window.spotlight as unknown as { history?: HistoryBridge }).history;
const playback = (window.spotlight as unknown as { playback?: { execute(command: { type: "playUri"; uri: string }): void } }).playback;

const range = ref<HistoryRange>("month");
const stats = shallowRef<HistoryStats | null>(null);
const summary = shallowRef<HistorySummary | null>(null);
const spotify = shallowRef<SpotifyTopSummary | null>(null);
const loading = ref(true);
const spotifyLoading = ref(false);
const error = ref("");
const trackMetric = ref<"plays" | "minutes">("plays");
const artistMetric = ref<"plays" | "minutes">("plays");
const albumMetric = ref<"plays" | "minutes">("plays");
const recapOpen = ref(false);
const notice = ref("");
let generation = 0;
let unsubscribe: (() => void) | null = null;

const HOUR_LABELS = Array.from({ length: 24 }, (_, hour) => (hour === 0 ? "12a" : hour === 12 ? "12p" : hour < 12 ? `${hour}a` : `${hour - 12}p`));
const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const years = computed(() => stats.value?.years ?? []);
const yearValue = computed(() => (range.value.startsWith("year-") ? range.value : ""));
const rangeLabel = computed(() => {
  const label = historyRangeLabel(range.value);
  return range.value === "all" ? "All time" : range.value.startsWith("year-") ? `My ${label}` : `Last ${label}`;
});
const hasPlays = computed(() => (stats.value?.totals.plays ?? 0) > 0);
/** Nothing recorded at all (not just in this range): show a first-run explanation instead of a page of zeros. */
const noHistory = computed(() => !hasPlays.value && (summary.value?.plays ?? 0) === 0);
const topTracks = computed(() => (trackMetric.value === "plays" ? stats.value?.topTracks : stats.value?.topTracksByMinutes) ?? []);
const topArtists = computed(() => (artistMetric.value === "plays" ? stats.value?.topArtists : stats.value?.topArtistsByMinutes) ?? []);
const topAlbums = computed(() => (albumMetric.value === "plays" ? stats.value?.topAlbums : stats.value?.topAlbumsByMinutes) ?? []);
const peakHour = computed(() => {
  const hours = stats.value?.hours ?? [];
  const max = Math.max(0, ...hours);
  if (!max) return "";
  const hour = hours.indexOf(max);
  return new Date(2000, 0, 1, hour).toLocaleTimeString(undefined, { hour: "numeric" });
});
const averagePerDay = computed(() => {
  const totals = stats.value?.totals;
  return totals && totals.activeDays ? totals.minutes / totals.activeDays : 0;
});
const topDayLabel = computed(() => {
  const day = stats.value?.totals.topDay;
  if (!day) return "";
  const [year, month, date] = day.date.split("-").map(Number);
  return new Date(year, month - 1, date).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
});
const since = computed(() =>
  summary.value?.firstPlayedAt ? new Date(summary.value.firstPlayedAt).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" }) : ""
);

async function load(): Promise<void> {
  if (!history) {
    loading.value = false;
    error.value = "Listening stats are not available in this window.";
    return;
  }
  const current = ++generation;
  loading.value = !stats.value;
  error.value = "";
  try {
    const [nextStats, nextSummary] = await Promise.all([history.getStats(range.value), history.getSummary()]);
    if (current !== generation) return;
    stats.value = nextStats;
    summary.value = nextSummary;
    if (!nextStats) error.value = "Could not load your listening stats.";
  } catch {
    if (current === generation) error.value = "Could not load your listening stats.";
  } finally {
    if (current === generation) loading.value = false;
  }
}

async function loadSpotify(): Promise<void> {
  if (!history) return;
  const requested = range.value;
  spotifyLoading.value = true;
  try {
    const value = await history.fromSpotify(requested);
    if (requested === range.value) spotify.value = value;
  } catch {
    spotify.value = null;
  } finally {
    spotifyLoading.value = false;
  }
}

function setRange(value: HistoryRange): void {
  range.value = value;
}

function chooseYear(event: Event): void {
  const value = (event.target as HTMLSelectElement).value;
  if (value) range.value = value as HistoryRange;
}

function play(uri: string): void {
  playback?.execute({ type: "playUri", uri });
}

async function exportHistory(format: "csv" | "json"): Promise<void> {
  if (!history) return;
  const saved = await history.exportHistory(format).catch(() => false);
  notice.value = saved ? `Exported your history as ${format.toUpperCase()}.` : "";
}

async function clearHistory(): Promise<void> {
  if (!history) return;
  const cleared = await history.clear().catch(() => false);
  if (cleared) {
    notice.value = "Your listening history was cleared.";
    stats.value = null;
    await load();
  }
}

watch(range, () => {
  void load();
  void loadSpotify();
});

onMounted(() => {
  void load();
  void loadSpotify();
  unsubscribe = history?.onChanged(() => void load()) ?? null;
});
onBeforeUnmount(() => unsubscribe?.());
</script>

<template>
  <div class="stats">
    <header class="sticky-header translucent stats-head">
      <div class="head-inner">
        <div class="headline">
          <p class="eyebrow">Listening recap</p>
          <h1>Your listening</h1>
        </div>
        <div class="controls">
          <div class="segmented" role="tablist" aria-label="Time range">
            <button
              v-for="preset in HISTORY_PRESET_RANGES"
              :key="preset.range"
              role="tab"
              :aria-selected="range === preset.range"
              :class="{ active: range === preset.range }"
              @click="setRange(preset.range)"
            >
              {{ preset.label }}
            </button>
            <select v-if="years.length" :value="yearValue" aria-label="Calendar year" :class="{ active: !!yearValue }" @change="chooseYear">
              <option value="" disabled>Year</option>
              <option v-for="year in years" :key="year" :value="`year-${year}`">{{ year }}</option>
            </select>
          </div>
          <button class="primary" :disabled="!hasPlays" @click="recapOpen = true">
            <span class="material-symbols-outlined" aria-hidden="true">auto_awesome</span>Recap card
          </button>
        </div>
      </div>
    </header>

    <div class="body">
      <p class="sub">
        <template v-if="since">Recorded on this computer since {{ since }}.</template>
        <template v-else>Plays are recorded on this computer once a song has played for 30 seconds.</template>
        <span v-if="summary && !summary.enabled" class="paused-pill">Recording is off</span>
      </p>

      <p v-if="error" class="banner" role="alert">{{ error }}</p>
      <p v-if="notice" class="banner subtle" role="status">{{ notice }}</p>

      <div v-if="loading" class="state-panel" role="status">
        <span class="material-symbols-outlined spin" aria-hidden="true">progress_activity</span>
        <p>Crunching your plays…</p>
      </div>

      <template v-else-if="stats">
        <section v-if="noHistory" class="state-panel first-run">
          <span class="material-symbols-outlined" aria-hidden="true">equalizer</span>
          <h2>Your stats start with your next song</h2>
          <p>
            Spotlight records a play on this computer once a song has played for 30 seconds. Come back after some listening to see your top artists, songs,
            streaks and habits.
          </p>
        </section>
        <section v-else class="tiles" aria-label="Summary">
          <div class="tile big">
            <span class="label">Minutes listened</span>
            <strong>{{ Math.round(stats.totals.minutes).toLocaleString() }}</strong>
            <span class="hint">{{ formatMinutes(stats.totals.minutes) }} · {{ stats.totals.plays.toLocaleString() }} plays</span>
          </div>
          <div class="tile">
            <span class="label">Streak</span>
            <strong>{{ stats.streaks.current }}<small> days</small></strong>
            <span class="hint">Longest {{ stats.streaks.longest }} days</span>
          </div>
          <div class="tile">
            <span class="label">Artists</span>
            <strong>{{ stats.totals.artists.toLocaleString() }}</strong>
            <span class="hint">{{ stats.totals.newArtists }} new to you</span>
          </div>
          <div class="tile">
            <span class="label">Songs</span>
            <strong>{{ stats.totals.tracks.toLocaleString() }}</strong>
            <span class="hint">{{ stats.totals.newTracks }} first listens</span>
          </div>
          <div class="tile">
            <span class="label">Biggest day</span>
            <strong>{{ stats.totals.topDay ? Math.round(stats.totals.topDay.minutes) : 0 }}<small> min</small></strong>
            <span class="hint">{{ topDayLabel || "—" }}</span>
          </div>
          <div class="tile">
            <span class="label">Daily average</span>
            <strong>{{ Math.round(averagePerDay) }}<small> min</small></strong>
            <span class="hint">{{ peakHour ? `Peak hour ${peakHour}` : "on active days" }}</span>
          </div>
        </section>

        <section v-if="!hasPlays && !noHistory" class="state-panel">
          <span class="material-symbols-outlined" aria-hidden="true">equalizer</span>
          <h2>No plays in this range yet</h2>
          <p>Play some music and your top artists, songs and listening habits will appear here.</p>
        </section>

        <template v-else-if="hasPlays">
          <div class="grid">
            <section class="card">
              <header>
                <h2>Top artists</h2>
                <div class="toggle" role="group" aria-label="Rank artists by">
                  <button :class="{ active: artistMetric === 'plays' }" @click="artistMetric = 'plays'">Plays</button>
                  <button :class="{ active: artistMetric === 'minutes' }" @click="artistMetric = 'minutes'">Minutes</button>
                </div>
              </header>
              <StatsTopList :items="topArtists" :metric="artistMetric" round @play="play" />
            </section>
            <section class="card">
              <header>
                <h2>Top songs</h2>
                <div class="toggle" role="group" aria-label="Rank songs by">
                  <button :class="{ active: trackMetric === 'plays' }" @click="trackMetric = 'plays'">Plays</button>
                  <button :class="{ active: trackMetric === 'minutes' }" @click="trackMetric = 'minutes'">Minutes</button>
                </div>
              </header>
              <StatsTopList :items="topTracks" :metric="trackMetric" @play="play" />
            </section>
            <section class="card">
              <header>
                <h2>Top albums</h2>
                <div class="toggle" role="group" aria-label="Rank albums by">
                  <button :class="{ active: albumMetric === 'plays' }" @click="albumMetric = 'plays'">Plays</button>
                  <button :class="{ active: albumMetric === 'minutes' }" @click="albumMetric = 'minutes'">Minutes</button>
                </div>
              </header>
              <StatsTopList :items="topAlbums" :metric="albumMetric" @play="play" />
            </section>
            <section class="card">
              <header>
                <h2>On repeat</h2>
                <span class="caption">Last 14 days</span>
              </header>
              <StatsTopList :items="stats.onRepeat" empty="Songs you play more than once in two weeks show up here." @play="play" />
            </section>
          </div>

          <section class="card wide">
            <header>
              <h2>Listening calendar</h2>
              <span class="caption">{{ range.startsWith("year-") ? range.slice(5) : "Last 12 months" }}</span>
            </header>
            <StatsHeatmap :heatmap="stats.heatmap" />
          </section>

          <div class="grid">
            <section class="card">
              <header>
                <h2>When you listen</h2>
                <span class="caption">Minutes by hour</span>
              </header>
              <StatsBarChart :values="stats.hours" :labels="HOUR_LABELS" :label-every="3" title="Listening minutes by hour of day" />
            </section>
            <section class="card">
              <header>
                <h2>Your week</h2>
                <span class="caption">Minutes by weekday</span>
              </header>
              <StatsBarChart :values="stats.weekdays" :labels="WEEKDAY_LABELS" title="Listening minutes by weekday" />
            </section>
          </div>

          <section v-if="stats.discoveries.length" class="card wide">
            <header>
              <h2>New discoveries</h2>
              <span class="caption">Artists you first heard in this range</span>
            </header>
            <StatsTopList :items="stats.discoveries" round show-first :limit="8" @play="play" />
          </section>
        </template>

        <section class="card wide from-spotify" aria-labelledby="from-spotify-title">
          <header>
            <h2 id="from-spotify-title"><span class="badge">From Spotify</span> Spotify's own top lists</h2>
            <span class="caption">{{ spotify?.rangeLabel ?? "" }} · not part of your local stats</span>
          </header>
          <p v-if="spotifyLoading && !spotify" class="muted">Asking Spotify…</p>
          <p v-else-if="!spotify || spotify.state !== 'available'" class="muted">
            {{ spotify?.message ?? "Sign in to Spotify in Settings to compare with Spotify's own top lists." }}
          </p>
          <div v-else class="grid three">
            <div>
              <h3>Top artists</h3>
              <StatsTopList :items="spotify.topArtists" metric="none" round :limit="10" @play="play" />
            </div>
            <div>
              <h3>Top songs</h3>
              <StatsTopList :items="spotify.topTracks" metric="none" :limit="10" @play="play" />
            </div>
            <div>
              <h3>Recently played</h3>
              <StatsTopList :items="spotify.recent" metric="none" :limit="10" @play="play" />
            </div>
          </div>
        </section>

        <footer v-if="!noHistory" class="manage">
          <span>Your history stays on this computer.</span>
          <div>
            <button @click="exportHistory('csv')"><span class="material-symbols-outlined" aria-hidden="true">table_view</span>Export CSV</button>
            <button @click="exportHistory('json')"><span class="material-symbols-outlined" aria-hidden="true">data_object</span>Export JSON</button>
            <button class="danger" :disabled="!summary?.plays" @click="clearHistory">
              <span class="material-symbols-outlined" aria-hidden="true">delete</span>Clear history
            </button>
          </div>
        </footer>
      </template>
    </div>

    <StatsRecapCard v-if="recapOpen && stats" :stats="stats" :range-label="rangeLabel" @close="recapOpen = false" />
  </div>
</template>

<style scoped>
/* One page in the main window's scroll area: a sticky, blurred header (title + range) and a centred body. */
.stats {
  min-height: 100%;
  background: linear-gradient(180deg, color-mix(in srgb, var(--wash) 55%, var(--bg)) 0%, var(--bg) 360px);
  color: var(--text);
}

.stats-head {
  /* Same colour as the top of the page gradient, slightly see-through: content blurs as it passes under. */
  background: color-mix(in srgb, color-mix(in srgb, var(--wash) 55%, var(--bg)) 84%, transparent);
}

.head-inner,
.body {
  width: 100%;
  max-width: var(--content-max);
  margin-inline: auto;
  padding-inline: var(--gutter);
}

.head-inner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3) var(--space-5);
  padding-block: var(--space-5) var(--space-4);
}

.headline {
  min-width: 0;
}

.body {
  display: grid;
  gap: var(--space-6);
  align-content: start;
  padding-top: var(--space-2);
  padding-bottom: var(--space-8);
  container-type: inline-size;
}

.eyebrow {
  margin: 0 0 2px;
  color: var(--accent);
  font-size: var(--text-xs);
  font-weight: 800;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}

h1 {
  margin: 0;
  font-size: var(--text-2xl);
  font-weight: 800;
  letter-spacing: -0.025em;
  line-height: 1.1;
}

.sub {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3);
  margin: 0;
  color: var(--text-muted);
  font-size: var(--text-sm);
}

.paused-pill,
.badge {
  padding: 2px 8px;
  border: 1px solid var(--accent-line);
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 11px;
  font-weight: 700;
}

.controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.segmented {
  display: flex;
  align-items: center;
  height: 40px;
  padding: 3px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface);
}

.segmented button,
.segmented select,
.toggle button {
  height: 100%;
  padding: 0 12px;
  white-space: nowrap;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  font: inherit;
  font-size: 13px;
}

.segmented select {
  appearance: none;
  padding-right: 12px;
}

.segmented select option {
  background: var(--bg-elevated);
  color: var(--text);
}

.segmented .active,
.toggle .active {
  background: var(--surface-strong);
  color: var(--text);
  font-weight: 600;
}

button.primary {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 40px;
  padding: 0 18px;
  white-space: nowrap;
  border: 0;
  border-radius: 999px;
  background: var(--accent);
  color: var(--accent-ink);
  cursor: pointer;
  font: inherit;
  font-weight: 700;
}

button.primary:disabled {
  opacity: 0.5;
  cursor: default;
}

.banner {
  margin: 0;
  padding: 10px 14px;
  border: 1px solid var(--danger);
  border-radius: 10px;
  color: var(--text);
}

.banner.subtle {
  border-color: var(--accent-line);
  background: var(--accent-soft);
}

/* Six tiles: one row of six, two rows of three or three rows of two, never an orphan. */
.tiles {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-4);
}
@container (min-width: 560px) {
  .tiles {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
@container (min-width: 1080px) {
  .tiles {
    grid-template-columns: repeat(6, minmax(0, 1fr));
  }
}

.tile {
  min-width: 0;
  display: grid;
  align-content: start;
  gap: 4px;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: 14px;
  background: var(--surface);
}

.tile.big {
  border-color: var(--accent-line);
  background: linear-gradient(135deg, var(--accent-soft), var(--surface));
}

.tile .label {
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
}

.tile strong {
  font-size: clamp(24px, 2.2vw, 32px);
  white-space: nowrap;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.02em;
}

.tile.big strong {
  color: var(--accent);
}

.tile small {
  color: var(--text-muted);
  font-size: 14px;
  font-weight: 600;
}

.tile .hint {
  color: var(--text-faint);
  font-size: 12px;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr));
  gap: var(--space-5);
}

.grid.three {
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr));
}

.card {
  min-width: 0;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: 14px;
  background: var(--surface);
}

.card > header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}

.card h2 {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  font-size: 17px;
  font-weight: 700;
}

.card h3 {
  margin: 4px 8px 6px;
  color: var(--text-muted);
  font-size: 13px;
  font-weight: 600;
}

.caption,
.muted {
  color: var(--text-faint);
  font-size: 12px;
}

.muted {
  margin: 0;
  padding: 8px;
  font-size: 13px;
}

.toggle {
  display: flex;
  height: 30px;
  padding: 2px;
  border-radius: 999px;
  background: var(--bg-sunken);
}

.toggle button {
  padding: 0 10px;
  font-size: 12px;
}

.from-spotify {
  border-style: dashed;
}

.state-panel.first-run {
  min-height: 300px;
  border: 1px dashed var(--border-strong);
  border-radius: var(--radius-lg);
  background: var(--surface);
}

.state-panel.first-run .material-symbols-outlined {
  color: var(--accent);
}

.manage {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-top: 8px;
  border-top: 1px solid var(--border);
  color: var(--text-faint);
  font-size: 12px;
}

.manage div {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.manage button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border: 1px solid var(--border-strong);
  border-radius: 999px;
  background: var(--surface);
  color: var(--text-muted);
  cursor: pointer;
  font: inherit;
  font-size: 12px;
}

.manage button:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text);
}

.manage button.danger:hover:not(:disabled) {
  border-color: var(--danger);
  color: var(--danger);
}

.manage button:disabled {
  opacity: 0.5;
  cursor: default;
}

.manage .material-symbols-outlined {
  font-size: 16px;
}
</style>
