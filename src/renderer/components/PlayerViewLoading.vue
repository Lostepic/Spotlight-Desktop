<script setup lang="ts">
import { useMemoryState } from "../memory-state";
import logo from "~assets/icons/spotlight.png";

const memory = useMemoryState();
</script>

<template>
  <div class="player-view-loading-container">
    <Transition name="fade">
      <div v-if="memory.playerViewLoading" class="player-view-loading">
        <img class="logo" :src="logo" />
        <div class="music-loader">
          <div class="loader-line"></div>
          <div class="loader-line"></div>
          <div class="loader-line"></div>
          <div class="loader-line"></div>
          <div class="loader-line"></div>
          <div class="loader-line"></div>
          <div class="loader-line"></div>
          <div class="loader-line"></div>
        </div>
        <p :class="{ 'player-view-loading-status': true, 'error': memory.playerViewLoadingError }">{{ memory.playerViewLoadingStatus }}</p>
        <p v-if="memory.playerViewLoadTimedout" class="player-view-loading-timeout">Spotify is taking longer than usual to load</p>
      </div>
      <div v-else class="player-view-loading"></div>
    </Transition>
  </div>
</template>

<style scoped>
.player-view-loading-container {
  height: calc(100% - 36px);
  background: radial-gradient(circle at 50% 38%, rgba(255, 44, 72, 0.16), transparent 32%), linear-gradient(145deg, #0c0c12 0%, #151019 100%);
}

.player-view-loading {
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  height: calc(100% - 36px);
  user-select: none;
}

.player-view-loading-status {
  color: #aaa7b0;
  letter-spacing: 0.01em;
}

.player-view-loading-status.error {
  color: #f44336;
}

.player-view-loading-timeout {
  color: #f44336;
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
  width: 160px;
  height: 160px;
  filter: drop-shadow(0 16px 28px rgba(0, 0, 0, 0.38));
}

.music-loader {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 16px;
  height: 160px;
}

.loader-line {
  width: 12px;
  height: 4px;
  border-radius: 10px;
  background: linear-gradient(180deg, #ff6672, #ed3345);
  box-shadow: 0 0 14px rgba(255, 64, 82, 0.38);
  animation: musicloader 1.5s ease-in-out infinite;
}

.loader-line:nth-child(1) {
  animation-delay: 1s;
}

.loader-line:nth-child(2) {
  animation-delay: 0.8s;
}

.loader-line:nth-child(3) {
  animation-delay: 0.4s;
}

.loader-line:nth-child(4) {
  animation-delay: 0.2s;
}

.loader-line:nth-child(5) {
  animation-delay: 0.2s;
}

.loader-line:nth-child(6) {
  animation-delay: 0.4s;
}

.loader-line:nth-child(7) {
  animation-delay: 0.8s;
}

.loader-line:nth-child(8) {
  animation-delay: 1s;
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
</style>
