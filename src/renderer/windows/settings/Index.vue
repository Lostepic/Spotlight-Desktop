<script setup lang="ts">
import { onErrorCaptured, ref } from "vue";
import TitleBar from "../../components/TitleBar.vue";
import Settings from "./Settings.vue";

const settingsError = ref(false);
onErrorCaptured(error => {
  console.error("Failed to load settings", error);
  settingsError.value = true;
  return false;
});

// Apply the theme before the settings finish loading so the loading screen already matches (Settings.vue keeps it in sync).
void window.spotlight.store
  .get("appearance")
  .then(appearance => {
    if (typeof appearance?.themePreset === "number") document.documentElement.dataset.theme = String(appearance.themePreset);
  })
  .catch((): void => undefined);
</script>

<template>
  <div class="container">
    <TitleBar class="titlebar" title="Settings" icon="settings" />
    <Suspense v-if="!settingsError">
      <Settings class="settings" />
      <template #fallback>
        <div class="settings status" role="status">
          <span class="material-symbols-outlined spin" aria-hidden="true">progress_activity</span>
          <p>Loading settings…</p>
        </div>
      </template>
    </Suspense>
    <div v-else class="settings status error" role="alert">
      <span class="material-symbols-outlined" aria-hidden="true">error</span>
      <h2>Settings could not be loaded</h2>
      <p>Close this window and try again.</p>
    </div>
  </div>
</template>

<style scoped>
.container {
  width: 100%;
  height: 100%;
  background: var(--bg);
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  overflow: hidden;
}
.titlebar {
  z-index: var(--z-titlebar);
}
.settings {
  min-height: 0;
  overflow: hidden;
}
.status {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  color: var(--text-muted);
}
.status .material-symbols-outlined {
  font-size: 30px;
  color: var(--accent);
}
.status.error .material-symbols-outlined {
  color: var(--danger);
}
.status h2 {
  margin: var(--space-3) 0 0;
  color: var(--text);
  font-size: var(--text-lg);
}
.status p {
  margin: 0;
}
</style>
