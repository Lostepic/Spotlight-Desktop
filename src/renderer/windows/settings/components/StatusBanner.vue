<script setup lang="ts">
// Live state at the top of a page: a large icon tile, a headline, one line of detail and actions on the right.
withDefaults(
  defineProps<{
    title: string;
    detail?: string;
    icon?: string;
    /** Icon tile background (any CSS background). */
    tile?: string;
    tone?: "ok" | "warn" | "error" | "neutral";
    /** Show the status dot (off for purely informational banners). */
    dot?: boolean;
  }>(),
  { detail: undefined, icon: "info", tile: undefined, tone: "neutral", dot: true }
);
</script>

<template>
  <div class="banner-container">
    <section class="status-banner" :class="`tone-${tone}`" role="status" aria-live="polite">
      <div class="tile" :style="tile ? { background: tile } : undefined" aria-hidden="true">
        <slot name="tile"
          ><span class="material-symbols-outlined filled">{{ icon }}</span></slot
        >
      </div>
      <div class="text">
        <h2 class="title">
          <span v-if="dot" class="dot" aria-hidden="true"></span>
          <span>{{ title }}</span>
        </h2>
        <p v-if="detail || $slots.detail" class="detail">
          <slot name="detail">{{ detail }}</slot>
        </p>
      </div>
      <div v-if="$slots.actions" class="actions"><slot name="actions" /></div>
    </section>
  </div>
</template>

<style scoped>
.banner-container {
  container: banner / inline-size;
  margin-bottom: var(--space-7);
}
.status-banner {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  grid-template-areas: "tile text actions";
  align-items: center;
  gap: var(--space-4) var(--space-6);
  padding: var(--space-6);
  border-radius: var(--radius-xl);
  border: 1px solid var(--border);
  background: radial-gradient(120% 140% at 0% 0%, var(--banner-glow) 0%, transparent 60%), var(--bg-elevated);
}
.tone-ok {
  --banner-glow: color-mix(in srgb, #22c55e 12%, transparent);
  --dot: #22c55e;
}
.tone-warn {
  --banner-glow: color-mix(in srgb, #f59e0b 14%, transparent);
  --dot: #f59e0b;
}
.tone-error {
  --banner-glow: color-mix(in srgb, var(--danger) 14%, transparent);
  --dot: var(--danger);
}
.tone-neutral {
  --banner-glow: var(--accent-soft);
  --dot: var(--text-faint);
}
.tile {
  grid-area: tile;
  display: grid;
  place-items: center;
  width: 56px;
  height: 56px;
  border-radius: var(--radius-lg);
  background: #64748b;
  color: #fff;
  box-shadow: var(--shadow-md);
  overflow: hidden;
}
.tile .material-symbols-outlined {
  font-size: 30px;
}
.text {
  grid-area: text;
  min-width: 0;
}
.title {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  margin: 0;
  font-size: var(--text-lg);
  font-weight: var(--weight-bold);
  line-height: var(--leading-tight);
}
.dot {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--dot);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--dot) 22%, transparent);
}
.detail {
  margin: var(--space-2) 0 0;
  color: var(--text-muted);
  font-size: var(--text-sm);
  line-height: var(--leading-normal);
}
.actions {
  grid-area: actions;
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-3);
}
@container banner (max-width: 580px) {
  .status-banner {
    grid-template-columns: auto minmax(0, 1fr);
    grid-template-areas:
      "tile text"
      ". actions";
    padding: var(--space-5);
  }
  .tile {
    width: 44px;
    height: 44px;
  }
  .tile .material-symbols-outlined {
    font-size: 24px;
  }
  .actions {
    justify-content: flex-start;
  }
}
</style>
