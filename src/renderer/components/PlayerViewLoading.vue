<script setup lang="ts">
import { computed } from "vue";
import { useMemoryState } from "../memory-state";
import logo from "~assets/icons/spotlight.png";

// Shown behind the web player view while it loads (web mode only). The view covers it once ready.

const memory = useMemoryState();
const widevineProblem = computed(() => memory.widevineStatus?.state === "error" || memory.widevineStatus?.state === "unsupported");
const failed = computed(() => memory.playerViewLoadingError || widevineProblem.value);
const status = computed(() => {
  if (widevineProblem.value) return memory.widevineStatus?.message || "Protected playback (Widevine) is not available.";
  return memory.playerViewLoadingStatus;
});
const reload = () => window.spotlight.playerViewRecreate();
const openSettings = () => window.spotlight.openSettingsWindow();
</script>

<template>
  <div class="player-view-loading-container">
    <Transition name="fade">
      <div v-if="memory.playerViewLoading || failed" class="player-view-loading">
        <img class="logo" :src="logo" alt="" />
        <div v-if="!failed" class="music-loader" aria-hidden="true">
          <div v-for="n in 8" :key="n" class="loader-line"></div>
        </div>
        <p role="status" :class="{ 'player-view-loading-status': true, 'error': failed }">{{ status }}</p>
        <p v-if="memory.playerViewLoadTimedout && !failed" class="player-view-loading-timeout">Spotify is taking longer than usual to load</p>
        <div v-if="failed || memory.playerViewLoadTimedout" class="actions">
          <button v-if="!widevineProblem" class="primary" @click="reload">
            <span class="material-symbols-outlined" aria-hidden="true">refresh</span>Reload player
          </button>
          <button @click="openSettings"><span class="material-symbols-outlined" aria-hidden="true">settings</span>Settings</button>
        </div>
        <p v-if="widevineProblem" class="hint">
          You can still play music in Connect mode, which controls the official Spotify app. Choose it in Settings → Playback.
        </p>
      </div>
      <div v-else class="player-view-loading"></div>
    </Transition>
  </div>
</template>

<style scoped>
.player-view-loading-container {
  height: calc(100% - 36px);
  background:
    radial-gradient(circle at 50% 38%, color-mix(in srgb, var(--accent) 16%, transparent), transparent 34%),
    linear-gradient(145deg, var(--bg) 0%, color-mix(in srgb, var(--wash) 50%, var(--bg)) 100%);
}

.player-view-loading {
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: 4px;
  height: 100%;
  padding: 24px;
  text-align: center;
  user-select: none;
}

.player-view-loading-status {
  color: var(--text-muted);
  letter-spacing: 0.01em;
  max-width: 560px;
}

.player-view-loading-status.error,
.player-view-loading-timeout {
  color: var(--danger);
}

.actions {
  display: flex;
  gap: 10px;
}

.actions button {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 40px;
  padding: 0 18px;
  border-radius: 20px;
  border: 1px solid var(--border-strong);
  background: var(--surface);
  color: var(--text);
  font-weight: 600;
  cursor: pointer;
}

.actions button.primary {
  border: 0;
  background: var(--accent);
  color: var(--accent-ink);
}

.hint {
  color: var(--text-faint);
  font-size: 13px;
  max-width: 460px;
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.25s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

.logo {
  width: 144px;
  height: 144px;
  filter: drop-shadow(0 16px 28px rgba(0, 0, 0, 0.38));
}

.music-loader {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 16px;
  height: 140px;
}

.loader-line {
  width: 12px;
  height: 4px;
  border-radius: 10px;
  background: var(--accent);
  box-shadow: 0 0 14px color-mix(in srgb, var(--accent) 40%, transparent);
  animation: musicloader 1.5s ease-in-out infinite;
}

.loader-line:nth-child(1),
.loader-line:nth-child(8) {
  animation-delay: 1s;
}

.loader-line:nth-child(2),
.loader-line:nth-child(7) {
  animation-delay: 0.8s;
}

.loader-line:nth-child(3),
.loader-line:nth-child(6) {
  animation-delay: 0.4s;
}

.loader-line:nth-child(4),
.loader-line:nth-child(5) {
  animation-delay: 0.2s;
}

@keyframes musicloader {
  0% {
    height: 4px;
  }
  50% {
    height: 72px;
  }
  100% {
    height: 4px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .loader-line {
    animation: none;
    height: 24px;
  }
}
</style>
