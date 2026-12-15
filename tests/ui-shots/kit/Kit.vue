<script setup lang="ts">
import { ref } from "vue";
import { UiIconButton, UiMenu, UiMenuItem, UiModal, UiPopover, UiScrollArea, UiTruncate } from "../../../src/renderer/components/ui";

const corner = ref<HTMLElement | null>(null);
const bottom = ref<HTMLElement | null>(null);
const menuOpen = ref(false);
const popoverOpen = ref(false);
const modalOpen = ref(false);
const sheetOpen = ref(false);
const long = "Everything You Ever Wanted To Hear At Three In The Morning On A Rainy Tuesday (Extended Twelve-Inch Club Remix) [Remastered 2026 Deluxe Edition]";
// The harness opens states through these hooks.
Object.assign(window, {
  kit: {
    menu: () => (menuOpen.value = true),
    popover: () => (popoverOpen.value = true),
    modal: () => (modalOpen.value = true),
    sheet: () => (sheetOpen.value = true)
  }
});
</script>

<template>
  <div class="app-shell no-sidebar">
    <header class="app-titlebar kit-bar row">
      <strong class="grow">UI kit</strong>
      <span ref="corner"><UiIconButton icon="more_vert" label="More" @click="menuOpen = !menuOpen" /></span>
    </header>
    <UiScrollArea as="main" class="app-main" :pad-bottom="32">
      <div class="page stack">
        <h1 class="text-display">Layout system</h1>
        <div class="cluster">
          <UiIconButton icon="skip_previous" label="Previous" size="lg" />
          <UiIconButton icon="pause" label="Pause" size="lg" variant="solid" />
          <UiIconButton icon="skip_next" label="Next" size="lg" />
          <UiIconButton icon="favorite" label="Like" :pressed="true" />
          <UiIconButton icon="shuffle" label="Shuffle" size="touch" variant="soft" />
          <button class="btn primary" @click="modalOpen = true">Open dialog</button>
          <button class="btn" @click="sheetOpen = true">Open sheet</button>
        </div>
        <section class="surface-card stack" style="padding: var(--space-5)">
          <UiTruncate as="h2" class="text-xl" :text="long" />
          <UiTruncate :text="long" :lines="2" />
          <UiTruncate :text="long" marquee="always" />
        </section>
        <div class="auto-grid">
          <div v-for="n in 24" :key="n" class="surface-card" style="aspect-ratio: 1; display: grid; place-items: center">{{ n }}</div>
        </div>
        <div class="state-panel">
          <span class="material-symbols-outlined">search_off</span>
          <h3>No results</h3>
          <p>Try a different search, or browse your library.</p>
        </div>
      </div>
    </UiScrollArea>
    <footer class="app-player kit-player row">
      <span class="grow muted">Player bar</span>
      <span ref="bottom"><button class="btn" @click="popoverOpen = !popoverOpen">Play on</button></span>
    </footer>
    <UiMenu v-model:open="menuOpen" :anchor="corner" label="More" placement="bottom-end">
      <UiMenuItem icon="queue_music">Add to queue</UiMenuItem>
      <UiMenuItem icon="playlist_add" hint="Ctrl+P">Add to playlist</UiMenuItem>
      <UiMenuItem icon="bedtime" :checked="true" radio>Sleep in 30 minutes</UiMenuItem>
      <UiMenuItem icon="delete" danger>Remove</UiMenuItem>
    </UiMenu>
    <UiPopover v-model:open="popoverOpen" :anchor="bottom" placement="top-end" label="Play on">
      <div class="stack" style="padding: var(--space-3); width: 320px">
        <strong>Play on</strong>
        <UiMenuItem v-for="n in 12" :key="n" icon="speaker" role="option">Speaker {{ n }}</UiMenuItem>
      </div>
    </UiPopover>
    <UiModal v-model:open="modalOpen" title="A dialog with a long body">
      <p v-for="n in 30" :key="n">Paragraph {{ n }}: the body scrolls, header and footer stay.</p>
      <template #footer="{ close }">
        <button class="btn" @click="close">Cancel</button>
        <button class="btn primary" @click="close">Save</button>
      </template>
    </UiModal>
    <UiModal v-model:open="sheetOpen" title="Sheet" variant="sheet">
      <p v-for="n in 8" :key="n">Sheet row {{ n }}</p>
    </UiModal>
  </div>
</template>

<style scoped>
.kit-bar {
  height: var(--titlebar-height);
  padding: 0 var(--space-3) 0 var(--space-5);
  border-bottom: 1px solid var(--border);
}
.kit-player {
  height: var(--player-bar-height);
  padding: 0 var(--gutter);
  border-top: 1px solid var(--border);
  background: var(--bg-elevated);
}
</style>
