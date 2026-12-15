<script setup lang="ts">
// A titled group: small uppercase label (with optional actions on the right) above a card of SettingRows.
import { useId } from "vue";

withDefaults(defineProps<{ label?: string; description?: string; plain?: boolean }>(), { label: undefined, description: undefined, plain: false });
const headingId = useId();
</script>

<template>
  <section class="setting-section" :aria-labelledby="label ? headingId : undefined">
    <div v-if="label || $slots.actions" class="section-head">
      <h2 v-if="label" :id="headingId" class="section-label">{{ label }}</h2>
      <div v-if="$slots.actions" class="section-actions"><slot name="actions" /></div>
    </div>
    <p v-if="description" class="section-description">{{ description }}</p>
    <div v-if="!plain" class="setting-card"><slot /></div>
    <slot v-else />
  </section>
</template>

<style scoped>
.setting-section + .setting-section {
  margin-top: var(--space-7);
}
.section-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: var(--space-4);
  margin: 0 var(--space-2) var(--space-3);
}
.section-label {
  margin: 0;
  min-width: 0;
  font-size: var(--text-xs);
  font-weight: var(--weight-bold);
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--text-faint);
}
.section-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-2);
}
.section-description {
  margin: calc(-1 * var(--space-1)) var(--space-2) var(--space-4);
  color: var(--text-muted);
  font-size: var(--text-sm);
}
.setting-card {
  container: setting-card / inline-size;
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  overflow: hidden;
}
</style>
