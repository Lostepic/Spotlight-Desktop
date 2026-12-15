<script setup lang="ts">
// One setting: title + muted description on the left, the control on the right. Rows inside a SettingSection card
// get dividers. `wide` controls (text fields, sliders, segmented controls) move under the text when the card is
// narrow; toggles and buttons stay on the right. `below` holds full-width extras (lists, notes, forms).
import { computed, provide, useId, useSlots } from "vue";
import { catalogEntry } from "../catalog";
import { ROW_KEY } from "./row";

const props = withDefaults(
  defineProps<{
    /** Catalogue id (search target); supplies the title and description unless given. */
    id?: string;
    title?: string;
    description?: string;
    /** Sub-option of the row above. */
    indented?: boolean;
    disabled?: boolean;
    /** The control is wide: stack it under the text in narrow cards. */
    wide?: boolean;
    /** Changing it needs a restart. */
    restart?: boolean;
  }>(),
  { id: undefined, title: undefined, description: undefined, indented: false, disabled: false, wide: false, restart: false }
);
const slots = useSlots();
const entry = computed(() => (props.id ? catalogEntry(props.id) : undefined));
const title = computed(() => props.title ?? entry.value?.title ?? "");
const description = computed(() => props.description ?? entry.value?.description ?? "");
const labelId = useId();
const descriptionId = useId();
const hasDescription = computed(() => !!description.value || !!slots.description);
provide(ROW_KEY, {
  labelId,
  get descriptionId() {
    return hasDescription.value ? descriptionId : undefined;
  }
});
</script>

<template>
  <div class="setting-row" :class="{ indented, disabled, wide }" :data-setting="id" :aria-disabled="disabled || undefined">
    <div class="row-text">
      <div :id="labelId" class="row-title">
        <span>{{ title }}</span>
        <span v-if="restart" class="row-badge" title="Takes effect after a restart">Restart</span>
        <slot name="title-extra" />
      </div>
      <p v-if="hasDescription" :id="descriptionId" class="row-description">
        <slot name="description">{{ description }}</slot>
      </p>
    </div>
    <div v-if="$slots.default" class="row-control">
      <slot />
    </div>
    <div v-if="$slots.below" class="row-below">
      <slot name="below" />
    </div>
  </div>
</template>

<style scoped>
.setting-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-areas:
    "text control"
    "below below";
  align-items: center;
  column-gap: var(--space-6);
  min-height: 60px;
  padding: var(--space-4) var(--space-6);
  transition: background-color var(--duration-slow) var(--ease-standard);
}
.setting-row + .setting-row {
  border-top: 1px solid var(--border);
}
.setting-row.indented {
  padding-left: calc(var(--space-6) + var(--space-7));
  position: relative;
}
.setting-row.indented::before {
  content: "";
  position: absolute;
  left: calc(var(--space-6) + 6px);
  top: 0;
  bottom: 0;
  width: 2px;
  border-radius: 2px;
  background: var(--border);
}
.row-text {
  grid-area: text;
  min-width: 0;
}
.row-title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
  font-size: var(--text-md);
  font-weight: var(--weight-semibold);
  line-height: var(--leading-tight);
  color: var(--text);
}
.row-description {
  margin: var(--space-2) 0 0;
  font-size: var(--text-sm);
  line-height: var(--leading-normal);
  color: var(--text-muted);
}
.row-description :deep(a) {
  color: var(--accent);
}
.row-badge {
  padding: 1px var(--space-3);
  border-radius: var(--radius-pill);
  background: var(--surface-strong);
  color: var(--text-muted);
  font-size: var(--text-xs);
  font-weight: var(--weight-semibold);
}
.row-control {
  grid-area: control;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-3);
  min-width: 0;
  max-width: min(100%, 420px);
}
.row-below {
  grid-area: below;
  min-width: 0;
}
.row-below:not(:empty) {
  margin-top: var(--space-4);
}
.setting-row.disabled .row-text {
  opacity: 0.55;
}
.setting-row.is-highlighted {
  animation: highlight 1.8s var(--ease-standard);
}
@keyframes highlight {
  0%,
  35% {
    background: var(--accent-soft);
    box-shadow: inset 3px 0 0 var(--accent);
  }
  100% {
    background: transparent;
    box-shadow: inset 3px 0 0 transparent;
  }
}

/* Narrow cards: wide controls go under the text, full width. */
@container setting-card (max-width: 540px) {
  .setting-row.wide {
    grid-template-columns: minmax(0, 1fr);
    grid-template-areas:
      "text"
      "control"
      "below";
    row-gap: var(--space-4);
  }
  .setting-row.wide .row-control {
    justify-content: flex-start;
    max-width: 100%;
  }
  .setting-row {
    padding-inline: var(--space-5);
  }
  .setting-row.indented {
    padding-left: calc(var(--space-5) + var(--space-6));
  }
  .setting-row.indented::before {
    left: calc(var(--space-5) + 4px);
  }
}
</style>
