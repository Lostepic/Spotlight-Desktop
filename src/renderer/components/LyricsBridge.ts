import { onBeforeUnmount, onMounted, ref, shallowRef, type Ref, type ShallowRef } from "vue";
import { emptyLyricsState, type LyricsBridge, type LyricsState } from "~shared/lyrics";
import { currentProgressMs, PlaybackState, type PlayerCommand, type PlayerSnapshot } from "~shared/playback";

// Shared plumbing for the Lyrics*.vue views. Reads `window.spotlight.lyrics` and
// `window.spotlight.playback` from the main window preload; typed loosely so the views also work
// (showing "Lyrics are unavailable") in a window whose preload lacks the lyrics bridge.

type PlaybackBridge = {
  execute(command: PlayerCommand): void;
  getState(): Promise<PlayerSnapshot | null>;
  onState(callback: (value: PlayerSnapshot) => void): () => void;
};

type Bridge = { lyrics?: LyricsBridge; playback?: PlaybackBridge };

function bridge(): Bridge {
  return ((window as unknown as { spotlight?: Bridge }).spotlight ?? {}) as Bridge;
}

export function hasLyricsBridge(): boolean {
  return typeof bridge().lyrics?.get === "function";
}

export function refreshLyrics(): void {
  bridge().lyrics?.refresh();
}

export function canEnableLyrics(): boolean {
  return typeof bridge().lyrics?.enable === "function";
}

export function enableLyrics(): void {
  bridge().lyrics?.enable?.();
}

export function seekTo(positionMs: number): void {
  if (Number.isFinite(positionMs) && positionMs >= 0) bridge().playback?.execute({ type: "seekTo", positionMs: Math.floor(positionMs) });
}

/** Current LyricsState, kept up to date from lyrics:update. */
export function useLyricsState(): ShallowRef<LyricsState> {
  const state = shallowRef<LyricsState>(hasLyricsBridge() ? emptyLyricsState("loading") : { ...emptyLyricsState("error"), message: "Lyrics are unavailable." });
  let unsubscribe: (() => void) | undefined;
  onMounted(() => {
    const lyrics = bridge().lyrics;
    if (!lyrics) return;
    let updated = false;
    unsubscribe = lyrics.onUpdate(value => {
      updated = true;
      state.value = value;
    });
    void lyrics.get().then(value => {
      if (value && !updated) state.value = value;
    });
  });
  onBeforeUnmount(() => unsubscribe?.());
  return state;
}

export type PlaybackClock = {
  snapshot: ShallowRef<PlayerSnapshot | null>;
  playing: Ref<boolean>;
  /** Interpolated position now (ms). Not reactive: call it from an animation frame. */
  positionMs(): number;
};

/** Latest snapshot plus an interpolated clock (currentProgressMs) for smooth lyric timing. */
export function usePlaybackClock(): PlaybackClock {
  const snapshot = shallowRef<PlayerSnapshot | null>(null);
  const playing = ref(false);
  let unsubscribe: (() => void) | undefined;
  const apply = (value: PlayerSnapshot | null) => {
    if (!value) return;
    snapshot.value = value;
    playing.value = value.state === PlaybackState.Playing;
  };
  onMounted(() => {
    const playback = bridge().playback;
    if (!playback) return;
    unsubscribe = playback.onState(apply);
    void playback.getState().then(value => {
      if (!snapshot.value) apply(value);
    });
  });
  onBeforeUnmount(() => unsubscribe?.());
  return {
    snapshot,
    playing,
    positionMs: () => (snapshot.value ? currentProgressMs(snapshot.value) : 0)
  };
}
