<script setup lang="ts">
// Settings window shell: sidebar (logo, search, account card, sections) and one scrolling content column with a
// sticky page header. Pages live in ./pages and share the state created in ./state.ts. Search covers every row in
// ./catalog.ts; choosing a result opens its page, scrolls the row into view and highlights it.
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, watch, type Component } from "vue";
import logo from "~assets/icons/spotlight.png";
import { useMemoryState } from "../../memory-state";
import { createSettingsState, SETTINGS_KEY } from "./state";
import { PAGES, pageById, searchSettings, type CatalogEntry, type PageId } from "./catalog";
import PlaybackPage from "./pages/PlaybackPage.vue";
import AppearancePage from "./pages/AppearancePage.vue";
import AudioPage from "./pages/AudioPage.vue";
import ShortcutsPage from "./pages/ShortcutsPage.vue";
import SmallDisplayPage from "./pages/SmallDisplayPage.vue";
import DiscordPage from "./pages/DiscordPage.vue";
import StreamDeckPage from "./pages/StreamDeckPage.vue";
import LyricsStatsPage from "./pages/LyricsStatsPage.vue";
import AccountPage from "./pages/AccountPage.vue";
import GeneralPage from "./pages/GeneralPage.vue";
import AboutPage from "./pages/AboutPage.vue";

const memory = useMemoryState();
const s = await createSettingsState(memory);
provide(SETTINGS_KEY, s);
onBeforeUnmount(() => s.dispose());

const PAGE_COMPONENTS: Record<PageId, Component> = {
  playback: PlaybackPage,
  appearance: AppearancePage,
  audio: AudioPage,
  shortcuts: ShortcutsPage,
  smallDisplay: SmallDisplayPage,
  discord: DiscordPage,
  streamDeck: StreamDeckPage,
  lyrics: LyricsStatsPage,
  account: AccountPage,
  general: GeneralPage,
  about: AboutPage
};

// Theme: the same [data-theme] tokens as the player window.
watch(
  () => s.themePreset,
  theme => (document.documentElement.dataset.theme = String(theme)),
  { immediate: true }
);

// Layout: the sidebar collapses to icons in narrow windows (the search field then moves into the page header).
const COMPACT_BELOW = 760;
const width = ref(window.innerWidth);
const compact = computed(() => width.value < COMPACT_BELOW);
const onResize = () => (width.value = window.innerWidth);
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

const scroller = ref<HTMLElement | null>(null);
const header = ref<HTMLElement | null>(null);
const searchInput = ref<HTMLInputElement | null>(null);
const navButtons = ref<HTMLButtonElement[]>([]);
const scrolled = ref(false);
const headerHeight = ref(96);
let headerObserver: ResizeObserver | null = null;

function onScroll() {
  scrolled.value = (scroller.value?.scrollTop ?? 0) > 2;
}

// Navigation
const meta = computed(() => pageById(s.page));
function go(page: PageId) {
  query.value = "";
  s.page = page;
}
watch(
  () => s.page,
  page => void s.refreshPageData(page),
  { immediate: true }
);
function navKeydown(event: KeyboardEvent, index: number) {
  const count = PAGES.length;
  const next =
    event.key === "ArrowDown"
      ? (index + 1) % count
      : event.key === "ArrowUp"
        ? (index - 1 + count) % count
        : event.key === "Home"
          ? 0
          : event.key === "End"
            ? count - 1
            : -1;
  if (next < 0) return;
  event.preventDefault();
  navButtons.value[next]?.focus();
}

// Search
const query = ref("");
const searching = computed(() => query.value.trim() !== "");
const results = computed(() => searchSettings(query.value, s.platform));
const flatResults = computed(() => results.value.flatMap(group => group.entries));
const activeIndex = ref(0);
watch(query, () => (activeIndex.value = 0));
const activeId = computed(() => (searching.value && flatResults.value[activeIndex.value] ? `result-${flatResults.value[activeIndex.value].id}` : undefined));
const resultCount = computed(() => flatResults.value.length);

function searchKeydown(event: KeyboardEvent) {
  const count = flatResults.value.length;
  if (event.key === "ArrowDown" && count) {
    event.preventDefault();
    activeIndex.value = (activeIndex.value + 1) % count;
    scrollResultIntoView();
  } else if (event.key === "ArrowUp" && count) {
    event.preventDefault();
    activeIndex.value = (activeIndex.value - 1 + count) % count;
    scrollResultIntoView();
  } else if (event.key === "Enter") {
    event.preventDefault();
    const entry = flatResults.value[activeIndex.value];
    if (entry) void jumpTo(entry);
  } else if (event.key === "Escape") {
    if (query.value) {
      event.preventDefault();
      event.stopPropagation();
      query.value = "";
    } else searchInput.value?.blur();
  }
}
function scrollResultIntoView() {
  void nextTick(() => document.getElementById(activeId.value ?? "")?.scrollIntoView({ block: "nearest" }));
}

let pendingReveal: string | null = null;
async function jumpTo(entry: CatalogEntry) {
  pendingReveal = entry.id;
  query.value = "";
  s.page = entry.page;
}
/** After the page transition: scroll the searched row into view, highlight it and focus its control. */
function revealPending() {
  const id = pendingReveal;
  pendingReveal = null;
  if (!id) return;
  const row = scroller.value?.querySelector<HTMLElement>(`[data-setting="${CSS.escape(id)}"]`);
  if (!row) return;
  row.scrollIntoView({ block: "center", behavior: reducedMotion.matches ? "auto" : "smooth" });
  row.classList.remove("is-highlighted");
  void row.offsetWidth;
  row.classList.add("is-highlighted");
  setTimeout(() => row.classList.remove("is-highlighted"), 2000);
  const control = row.querySelector<HTMLElement>("button:not([disabled]), input:not([disabled]):not([type=file]), select, [tabindex='0']");
  control?.focus({ preventScroll: true });
}
function afterLeave() {
  if (scroller.value) scroller.value.scrollTop = 0;
}

function globalKeydown(event: KeyboardEvent) {
  const mod = event.ctrlKey || event.metaKey;
  if ((mod && (event.key === "f" || event.key === "k")) || (event.key === "/" && !(event.target instanceof HTMLInputElement))) {
    event.preventDefault();
    searchInput.value?.focus();
    searchInput.value?.select();
  }
}

// Account card
const status = computed(() => s.connectStatus);
const accountName = computed(() => (status.value.state === "signedIn" ? status.value.displayName || "Spotify user" : "Not signed in"));
const accountDetail = computed(() => {
  const value = status.value;
  if (value.state === "signedIn") {
    if (value.needsConsent) return "Sign in again needed";
    const plan = s.isPremium ? "Premium" : value.product ? value.product.charAt(0).toUpperCase() + value.product.slice(1) : "";
    return plan ? `${plan} · signed in` : "Signed in";
  }
  if (value.state === "signingIn") return "Waiting for browser…";
  if (value.state === "error") return "Sign-in failed";
  return "Sign in to Spotify";
});
const accountInitial = computed(() => (status.value.state === "signedIn" ? (status.value.displayName?.trim()?.[0] ?? "S").toUpperCase() : ""));
const accountWarn = computed(() => status.value.state !== "signedIn" || !!status.value.needsConsent);

// "Saved" confirmation
const savedVisible = ref(false);
let savedTimer: ReturnType<typeof setTimeout> | undefined;
watch(
  () => s.savedTick,
  () => {
    savedVisible.value = true;
    clearTimeout(savedTimer);
    savedTimer = setTimeout(() => (savedVisible.value = false), 1600);
  }
);

onMounted(() => {
  window.addEventListener("resize", onResize);
  window.addEventListener("keydown", globalKeydown);
  headerObserver = new ResizeObserver(() => (headerHeight.value = header.value?.offsetHeight ?? 96));
  if (header.value) headerObserver.observe(header.value);
});
onBeforeUnmount(() => {
  window.removeEventListener("resize", onResize);
  window.removeEventListener("keydown", globalKeydown);
  headerObserver?.disconnect();
  clearTimeout(savedTimer);
});
</script>

<template>
  <div class="settings-shell" :class="{ compact }">
    <aside class="sidebar" aria-label="Settings">
      <div v-if="!compact" class="brand">
        <img class="brand-logo" :src="logo" alt="" />
        <span class="brand-text">Settings</span>
      </div>

      <div v-if="!compact" class="search" role="search">
        <span class="material-symbols-outlined" aria-hidden="true">search</span>
        <input
          ref="searchInput"
          v-model="query"
          type="search"
          role="combobox"
          placeholder="Search settings"
          aria-label="Search settings"
          aria-controls="settings-search-results"
          :aria-expanded="searching"
          :aria-activedescendant="activeId"
          autocomplete="off"
          spellcheck="false"
          @keydown="searchKeydown"
        />
        <kbd v-if="!query" class="search-key" aria-hidden="true">{{ s.platform.isDarwin ? "⌘F" : "Ctrl F" }}</kbd>
      </div>

      <button
        type="button"
        class="account"
        :class="{ current: s.page === 'account' && !searching, warn: accountWarn }"
        :title="compact ? `${accountName} · ${accountDetail}` : undefined"
        :aria-label="`Account: ${accountName}, ${accountDetail}`"
        @click="go('account')"
      >
        <span class="avatar" aria-hidden="true">
          <template v-if="accountInitial">{{ accountInitial }}</template>
          <span v-else class="material-symbols-outlined">person</span>
          <span v-if="accountWarn" class="avatar-badge"></span>
        </span>
        <span v-if="!compact" class="account-text">
          <span class="account-name truncate">{{ accountName }}</span>
          <span class="account-detail truncate">{{ accountDetail }}</span>
        </span>
      </button>

      <nav class="nav" aria-label="Settings sections">
        <ul>
          <li v-for="(page, index) in PAGES" :key="page.id">
            <button
              ref="navButtons"
              type="button"
              class="nav-item"
              :class="{ current: s.page === page.id && !searching }"
              :aria-current="s.page === page.id && !searching ? 'page' : undefined"
              :title="compact ? page.label : undefined"
              @click="go(page.id)"
              @keydown="navKeydown($event, index)"
            >
              <span class="tile" :style="{ background: page.tile }" aria-hidden="true"
                ><span class="material-symbols-outlined filled">{{ page.icon }}</span></span
              >
              <span class="nav-text" :class="compact ? 'visually-hidden' : 'nav-label truncate'">{{ page.label }}</span>
            </button>
          </li>
        </ul>
      </nav>
    </aside>

    <main ref="scroller" class="content scroll-area" :style="{ '--header-h': `${headerHeight}px` }" @scroll.passive="onScroll">
      <header ref="header" class="page-header sticky-header" :class="{ scrolled }">
        <div class="page-width header-inner">
          <div class="heading">
            <h1 class="title">{{ searching ? "Search" : meta.title }}</h1>
            <p class="subtitle">
              <template v-if="searching">{{ resultCount ? `${resultCount} setting${resultCount === 1 ? "" : "s"} found` : "No settings found" }}</template>
              <template v-else>{{ meta.subtitle }}</template>
            </p>
          </div>
          <div class="header-actions">
            <div v-if="compact" class="search header-search" role="search">
              <span class="material-symbols-outlined" aria-hidden="true">search</span>
              <input
                ref="searchInput"
                v-model="query"
                type="search"
                role="combobox"
                placeholder="Search"
                aria-label="Search settings"
                aria-controls="settings-search-results"
                :aria-expanded="searching"
                :aria-activedescendant="activeId"
                autocomplete="off"
                spellcheck="false"
                @keydown="searchKeydown"
              />
            </div>
            <Transition name="pop">
              <button v-if="s.requiresRestart" type="button" class="btn primary small restart" @click="s.restartApplication">
                <span class="material-symbols-outlined" aria-hidden="true">restart_alt</span>Restart to apply
              </button>
            </Transition>
          </div>
        </div>
      </header>

      <div class="page-width page-body">
        <Transition name="page" mode="out-in" @after-leave="afterLeave" @after-enter="revealPending">
          <section v-if="searching" id="settings-search-results" key="search" class="search-results" role="listbox" aria-label="Search results">
            <div v-if="!results.length" class="state-panel">
              <span class="material-symbols-outlined" aria-hidden="true">search_off</span>
              <h2>No settings match “{{ query.trim() }}”</h2>
              <p>Try a different word, like “theme”, “Discord” or “shortcut”.</p>
            </div>
            <div v-for="group in results" :key="group.page.id" class="result-group" role="group" :aria-label="group.page.label">
              <h2 class="result-page">
                <span class="tile small" :style="{ background: group.page.tile }" aria-hidden="true"
                  ><span class="material-symbols-outlined filled">{{ group.page.icon }}</span></span
                >{{ group.page.label }}
              </h2>
              <div class="result-card">
                <button
                  v-for="entry in group.entries"
                  :id="`result-${entry.id}`"
                  :key="entry.id"
                  type="button"
                  role="option"
                  tabindex="-1"
                  class="result"
                  :class="{ active: activeId === `result-${entry.id}` }"
                  :aria-selected="activeId === `result-${entry.id}`"
                  @click="jumpTo(entry)"
                  @mousemove="activeIndex = flatResults.indexOf(entry)"
                >
                  <span class="result-text">
                    <span class="result-title">{{ entry.title }}</span>
                    <span v-if="entry.description" class="result-description line-clamp-2">{{ entry.description }}</span>
                  </span>
                  <span class="material-symbols-outlined result-go" aria-hidden="true">arrow_forward</span>
                </button>
              </div>
            </div>
          </section>
          <component :is="PAGE_COMPONENTS[s.page]" v-else :key="s.page" class="page-view" />
        </Transition>
      </div>
    </main>

    <div class="saved-toast-region" aria-live="polite">
      <Transition name="pop">
        <div v-if="savedVisible" class="saved-toast"><span class="material-symbols-outlined" aria-hidden="true">check_circle</span>Saved</div>
      </Transition>
    </div>
  </div>
</template>

<style scoped>
.settings-shell {
  --side-width: 264px;
  display: grid;
  grid-template-columns: var(--side-width) minmax(0, 1fr);
  height: 100%;
  min-height: 0;
  overflow: hidden;
  background: var(--bg);
  color: var(--text);
}
.settings-shell.compact {
  --side-width: 68px;
}

/* Sidebar */
.sidebar {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  min-height: 0;
  padding: var(--space-5) var(--space-4);
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  border-right: 1px solid var(--border);
  background: var(--bg-elevated);
}
.compact .sidebar {
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-4) var(--space-3);
}
.brand {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  padding: 0 var(--space-2);
  min-height: 32px;
}
.brand-logo {
  width: 30px;
  height: 30px;
  border-radius: var(--radius-sm);
}
.brand-text {
  font-size: var(--text-lg);
  font-weight: var(--weight-bold);
  letter-spacing: -0.01em;
}

.search {
  position: relative;
  display: flex;
  align-items: center;
  flex: none;
  min-width: 0;
}
.search > .material-symbols-outlined {
  position: absolute;
  left: var(--space-4);
  font-size: 18px;
  color: var(--text-faint);
  pointer-events: none;
}
.search input {
  width: 100%;
  min-width: 0;
  height: 38px;
  padding: 0 var(--space-4) 0 calc(var(--space-4) + 26px);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--surface);
  color: var(--text);
  font-size: var(--text-sm);
  transition:
    border-color var(--duration-fast) var(--ease-standard),
    background-color var(--duration-fast) var(--ease-standard),
    box-shadow var(--duration-fast) var(--ease-standard);
}
.search input::placeholder {
  color: var(--text-faint);
}
.search input:hover {
  background: var(--surface-hover);
}
.search input:focus-visible {
  outline: none;
  border-color: var(--accent);
  background: var(--bg);
  box-shadow: 0 0 0 3px var(--accent-soft);
}
.search input::-webkit-search-cancel-button {
  cursor: pointer;
}
.search-key {
  position: absolute;
  right: var(--space-3);
  padding: 1px var(--space-2);
  border-radius: var(--radius-xs);
  border: 1px solid var(--border);
  color: var(--text-faint);
  font-family: var(--font-sans);
  font-size: 10px;
  pointer-events: none;
}
.header-search {
  width: 180px;
  max-width: 100%;
}
.header-search input {
  height: 34px;
}

.account {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  flex: none;
  width: 100%;
  min-width: 0;
  padding: var(--space-3) var(--space-4);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--surface);
  color: var(--text);
  text-align: left;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard);
}
.account:hover {
  background: var(--surface-hover);
}
.account.current {
  border-color: var(--accent-line);
}
.compact .account {
  justify-content: center;
  width: 44px;
  height: 44px;
  padding: 0;
  border-radius: 50%;
  border: 0;
  background: transparent;
}
.avatar {
  position: relative;
  display: grid;
  place-items: center;
  flex: none;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: linear-gradient(135deg, #1db954, #12823b);
  color: #fff;
  font-weight: var(--weight-bold);
}
.account.warn .avatar {
  background: var(--surface-strong);
  color: var(--text-muted);
}
.avatar .material-symbols-outlined {
  font-size: 20px;
}
.avatar-badge {
  position: absolute;
  right: -1px;
  bottom: -1px;
  width: 11px;
  height: 11px;
  border-radius: 50%;
  background: #f59e0b;
  box-shadow: 0 0 0 2px var(--bg-elevated);
}
.account-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 1px;
}
.account-name {
  font-weight: var(--weight-semibold);
  font-size: var(--text-md);
}
.account-detail {
  color: var(--text-muted);
  font-size: var(--text-xs);
}

.nav ul {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  list-style: none;
}
.nav-item {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  width: 100%;
  min-height: 38px;
  padding: var(--space-2) var(--space-3);
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-muted);
  font-size: var(--text-sm);
  font-weight: var(--weight-medium);
  text-align: left;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}
.nav-item:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.nav-item.current {
  background: var(--surface-strong);
  color: var(--text);
  font-weight: var(--weight-semibold);
}
.compact .nav-item {
  justify-content: center;
  width: 44px;
  min-height: 36px;
  padding: var(--space-2);
}
.tile {
  display: grid;
  place-items: center;
  flex: none;
  width: 26px;
  height: 26px;
  border-radius: 7px;
  color: #fff;
  box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.12);
}
.tile .material-symbols-outlined {
  font-size: 16px;
}
.tile.small {
  width: 22px;
  height: 22px;
  border-radius: 6px;
}
.tile.small .material-symbols-outlined {
  font-size: 14px;
}
.nav-item:not(.current) .tile {
  filter: saturate(0.85);
}

/* Short windows: tighter sidebar so every section stays visible. */
@media (max-height: 700px) {
  .sidebar {
    gap: var(--space-3);
    padding-block: var(--space-4);
  }
  .nav-item {
    min-height: 34px;
    padding-block: 3px;
  }
  .compact .nav-item {
    min-height: 34px;
  }
  .account {
    padding-block: var(--space-2);
  }
  .avatar {
    width: 32px;
    height: 32px;
  }
}

/* Narrow and short: the icon rail must fit all eleven sections without scrolling. */
.compact .sidebar {
  scrollbar-width: none;
}
@media (max-height: 560px) {
  .compact .sidebar {
    gap: var(--space-2);
    padding-block: var(--space-3);
  }
  .compact .account {
    width: 36px;
    height: 36px;
  }
  .compact .avatar {
    width: 30px;
    height: 30px;
    font-size: var(--text-sm);
  }
  .compact .nav ul {
    gap: 0;
  }
  .compact .nav-item {
    min-height: 32px;
    padding-block: 2px;
  }
}

/* Content */
.content {
  --scroll-pad-bottom: var(--space-10);
  position: relative;
  min-width: 0;
  scroll-padding-top: calc(var(--header-h, 96px) + var(--space-3));
}
.page-width {
  width: 100%;
  max-width: 880px;
  margin-inline: auto;
  padding-inline: clamp(var(--space-5), 4vw, var(--space-9));
}
.page-header {
  border-bottom: 1px solid transparent;
  transition:
    border-color var(--duration-normal) var(--ease-standard),
    box-shadow var(--duration-normal) var(--ease-standard);
}
.page-header.scrolled {
  border-bottom-color: var(--border);
  box-shadow: 0 8px 20px -16px rgb(0 0 0 / 0.5);
}
.header-inner {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-3) var(--space-5);
  padding-block: var(--space-7) var(--space-5);
}
.compact .header-inner {
  padding-block: var(--space-5) var(--space-4);
}
.heading {
  flex: 1 1 220px;
  min-width: 0;
}
.title {
  margin: 0;
  font-size: var(--text-2xl);
  font-weight: var(--weight-bold);
  letter-spacing: -0.015em;
  line-height: var(--leading-tight);
}
.subtitle {
  margin: var(--space-2) 0 0;
  color: var(--text-muted);
  font-size: var(--text-sm);
}
.header-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-3);
  min-width: 0;
}
.page-body {
  padding-top: var(--space-3);
}

/* Search results */
.result-group + .result-group {
  margin-top: var(--space-7);
}
.result-page {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  margin: 0 var(--space-2) var(--space-3);
  color: var(--text-faint);
  font-size: var(--text-xs);
  font-weight: var(--weight-bold);
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
.result-card {
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--bg-elevated);
  overflow: hidden;
}
.result {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  width: 100%;
  min-height: 56px;
  padding: var(--space-3) var(--space-6);
  border: 0;
  background: transparent;
  color: var(--text);
  text-align: left;
  cursor: pointer;
}
.result + .result {
  border-top: 1px solid var(--border);
}
.result.active {
  background: var(--accent-soft);
}
.result-text {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-width: 0;
  gap: var(--space-1);
}
.result-title {
  font-weight: var(--weight-semibold);
}
.result-description {
  color: var(--text-muted);
  font-size: var(--text-sm);
}
.result-go {
  color: var(--text-faint);
  font-size: 18px;
  opacity: 0;
  transform: translateX(-4px);
  transition:
    opacity var(--duration-fast) var(--ease-standard),
    transform var(--duration-fast) var(--ease-standard);
}
.result.active .result-go {
  opacity: 1;
  transform: none;
  color: var(--accent);
}
.search-results .state-panel h2 {
  margin: 0;
  font-size: var(--text-lg);
  color: var(--text);
}
.search-results .state-panel p {
  margin: 0;
}

/* Page transition */
.page-enter-active {
  transition:
    opacity var(--duration-normal) var(--ease-standard),
    transform var(--duration-normal) var(--ease-standard);
}
.page-leave-active {
  transition: opacity var(--duration-fast) var(--ease-exit);
}
.page-enter-from {
  opacity: 0;
  transform: translateY(6px);
}
.page-leave-to {
  opacity: 0;
}

/* "Saved" confirmation */
.saved-toast-region {
  position: fixed;
  right: var(--space-6);
  bottom: var(--space-6);
  z-index: var(--z-toast);
  pointer-events: none;
}
.saved-toast {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-5) var(--space-3) var(--space-4);
  border-radius: var(--radius-pill);
  background: var(--surface-overlay);
  border: 1px solid var(--border-strong);
  box-shadow: var(--shadow-md);
  font-size: var(--text-sm);
  font-weight: var(--weight-semibold);
}
.saved-toast .material-symbols-outlined {
  font-size: 18px;
  color: #22c55e;
}
</style>

<style>
/* Settings-window helpers shared by the pages. */
.btn .material-symbols-outlined {
  font-size: 18px;
  margin-left: calc(-1 * var(--space-1));
}
.btn.small {
  min-height: 32px;
  padding: 0 var(--space-4);
  font-size: var(--text-xs);
}
.btn.small .material-symbols-outlined {
  font-size: 16px;
}
.btn.danger:hover:not(:disabled) {
  background: color-mix(in srgb, var(--danger) 12%, transparent);
}
.token-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3);
  min-width: 0;
}
.token-controls .field {
  flex: 1 1 200px;
  min-width: 0;
  height: 36px;
  padding: 0 var(--space-4);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-md);
  background: var(--bg);
  color: var(--text);
  font-size: var(--text-sm);
}
.token-controls .field.mono {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
}
.token-controls .field::placeholder {
  color: var(--text-faint);
}
.token-controls .field:focus-visible {
  outline: none;
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
}
</style>
