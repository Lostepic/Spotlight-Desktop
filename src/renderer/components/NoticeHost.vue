<script setup lang="ts">
import { liveMessage, toasts } from "./notify";

// The main window's single polite live region (screen readers) and the toast stack (everyone else).
defineProps<{ touch?: boolean }>();
</script>

<template>
  <div class="visually-hidden" role="status" aria-live="polite" aria-atomic="true">{{ liveMessage }}</div>
  <Teleport to="body">
    <TransitionGroup name="toast" tag="div" class="toasts" :class="{ touch }" aria-hidden="true">
      <div v-for="toast in toasts" :key="toast.id" class="toast" :class="toast.tone">
        <span class="material-symbols-outlined" aria-hidden="true">{{ toast.tone === "error" ? "error" : "check_circle" }}</span>
        <span class="text">{{ toast.text }}</span>
      </div>
    </TransitionGroup>
  </Teleport>
</template>

<style scoped>
.toasts {
  position: fixed;
  left: 50%;
  bottom: calc(var(--player-bar-height) + var(--space-5));
  z-index: var(--z-toast);
  display: grid;
  gap: var(--space-3);
  justify-items: center;
  width: min(520px, calc(100vw - 2 * var(--space-5)));
  transform: translateX(-50%);
  pointer-events: none;
}
.toasts.touch {
  bottom: var(--space-5);
}
.toast {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  max-width: 100%;
  padding: var(--space-3) var(--space-5) var(--space-3) var(--space-4);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-pill);
  background: var(--surface-overlay);
  color: var(--text);
  font-size: var(--text-sm);
  box-shadow: var(--shadow-md);
}
.toast .material-symbols-outlined {
  flex: none;
  font-size: 20px;
  color: var(--accent);
}
.toast.error .material-symbols-outlined {
  color: var(--danger);
}
.text {
  min-width: 0;
  overflow-wrap: anywhere;
}
.toast-enter-active,
.toast-leave-active {
  transition:
    opacity var(--duration-normal) var(--ease-standard),
    transform var(--duration-normal) var(--ease-standard);
}
.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateY(8px);
}
@media (forced-colors: active) {
  .toast {
    border: 1px solid CanvasText;
    background: Canvas;
    color: CanvasText;
  }
}
</style>
