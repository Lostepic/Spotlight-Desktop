<script setup lang="ts">
// Explanatory card (setup steps, notes) with an icon. Content goes in the default slot.
withDefaults(defineProps<{ icon?: string; title?: string; tone?: "info" | "warn" }>(), { icon: "info", title: undefined, tone: "info" });
</script>

<template>
  <div class="info-card" :class="`tone-${tone}`">
    <span class="icon material-symbols-outlined" aria-hidden="true">{{ icon }}</span>
    <div class="body">
      <h3 v-if="title" class="title">{{ title }}</h3>
      <slot />
    </div>
  </div>
</template>

<style scoped>
.info-card {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: var(--space-4);
  padding: var(--space-5) var(--space-6);
  border-radius: var(--radius-lg);
  border: 1px solid var(--border);
  background: var(--bg-elevated);
  color: var(--text-muted);
  font-size: var(--text-sm);
  line-height: var(--leading-normal);
}
.info-card + .info-card {
  margin-top: var(--space-4);
}
.tone-warn {
  border-color: color-mix(in srgb, #f59e0b 40%, transparent);
  background: color-mix(in srgb, #f59e0b 8%, var(--bg-elevated));
}
.icon {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: var(--radius-md);
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 20px;
}
.tone-warn .icon {
  background: color-mix(in srgb, #f59e0b 18%, transparent);
  color: #d97706;
}
.body {
  min-width: 0;
}
.title {
  margin: 0 0 var(--space-2);
  color: var(--text);
  font-size: var(--text-md);
  font-weight: var(--weight-semibold);
}
.body :deep(p) {
  margin: 0 0 var(--space-3);
}
.body :deep(p:last-child),
.body :deep(ol:last-child) {
  margin-bottom: 0;
}
.body :deep(ol) {
  margin: 0 0 var(--space-3);
  padding-left: var(--space-6);
}
.body :deep(li + li) {
  margin-top: var(--space-2);
}
.body :deep(b),
.body :deep(strong) {
  color: var(--text);
}
.body :deep(a) {
  color: var(--accent);
}
.body :deep(code) {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
}
</style>
