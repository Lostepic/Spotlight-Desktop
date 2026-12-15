// Executes PlayerCommand objects in the web player.
//
// Order of preference for every command: the player's own controls (click / slider input), then
// pointer simulation, and finally a trusted keyboard shortcut sent by the main process. Commands never
// throw.
//
// Seek, volume and mute go through the player's own controls only, never the media element directly:
// the player disables its controls during ads, and writing the element would let a seek skip an ad.

import { PlaybackState, RepeatMode, type PlayerCommand } from "~shared/playback";
import type { PageBridge } from "./bridge";
import { click, clickSelector, doubleClick, pressAtFraction, setRangeFraction, sleep, waitFor } from "./dom";
import { currentPath, navigateInPage, pathForUri } from "./navigation";
import { playQueueIndex } from "./queue";
import { find, findAll, reportMissing } from "./selectors";
import { readLiked, readPlaybackState, readProgress, readRepeat, readShuffle, readVolume } from "./state";
import type { TrustedShortcut } from "./protocol";

export type CommandHost = {
  bridge: PageBridge;
  /** Ask the main process to send a trusted keyboard shortcut (last resort). */
  trustedShortcut(name: TrustedShortcut): void;
  /** Ask the main process to load a path (full navigation) and re-run the command afterwards. */
  loadPath(path: string, resume: PlayerCommand | null): void;
  /** Re-read state soon. */
  refresh(): void;
  /** URI of the track in the player bar ("" when unknown). The title link points at the album, so this comes from track-identity.ts. */
  currentUri(): string;
};

const SETTLE_MS = 400;

async function until(check: () => boolean, timeoutMs = 1500): Promise<boolean> {
  return (await waitFor(() => check() || null, timeoutMs)) === true;
}

function isPlaying(host: CommandHost): boolean {
  return readPlaybackState(host.bridge) === PlaybackState.Playing;
}

async function playPause(host: CommandHost, want: "play" | "pause" | "toggle"): Promise<void> {
  const playing = isPlaying(host);
  if ((want === "play" && playing) || (want === "pause" && !playing)) return;
  if (clickSelector("playPauseButton")) {
    if (await until(() => isPlaying(host) !== playing)) return;
  }
  host.trustedShortcut("playPause");
}

async function seekTo(host: CommandHost, positionMs: number): Promise<void> {
  const { durationMs } = readProgress(host.bridge, false);
  const near = () => {
    const { progressMs } = readProgress(host.bridge, isPlaying(host));
    return progressMs !== null && Math.abs(progressMs - positionMs) < 3000;
  };
  if (durationMs && durationMs > 0) {
    const fraction = Math.min(positionMs, durationMs) / durationMs;
    const input = find<HTMLInputElement>("progressInput");
    const bar = find("progressBar");
    // The player disables seeking while an ad plays; respect that rather than simulating a pointer press.
    if (input?.disabled || bar?.getAttribute("aria-disabled") === "true" || bar?.closest("[aria-disabled='true'], [disabled]")) return;
    if (setRangeFraction(input, fraction) && (await until(near))) return;
    if (pressAtFraction(bar, fraction) && (await until(near))) return;
  }
  // The progress control is missing or disabled (e.g. during an ad): leave playback alone.
}

async function setVolume(host: CommandHost, volume: number): Promise<void> {
  const fraction = Math.max(0, Math.min(100, volume)) / 100;
  const near = () => {
    const current = readVolume(host.bridge);
    return current !== null && Math.abs(current - volume) <= 2;
  };
  if (setRangeFraction(find<HTMLInputElement>("volumeInput"), fraction) && (await until(near, 800))) return;
  if (pressAtFraction(find("volumeSlider") ?? find("volumeBar"), fraction) && (await until(near, 800))) return;
  // The volume control did not respond; never write the media element directly.
}

async function setMuted(host: CommandHost, muted: boolean): Promise<void> {
  const isMuted = () => readVolume(host.bridge) === 0 || host.bridge.media?.muted === true;
  if (isMuted() === muted) return;
  if (clickSelector("muteButton") && (await until(() => isMuted() === muted, 800))) return;
  // The mute control did not respond; never write the media element directly.
}

/** Clicks a multi-state toggle until check() is true (at most `max` clicks). */
async function clickUntil(name: "shuffleButton" | "repeatButton", check: () => boolean, max = 3): Promise<boolean> {
  for (let attempt = 0; attempt < max && !check(); attempt++) {
    const before = find(name)?.outerHTML;
    if (!clickSelector(name)) return false;
    await until(() => find(name)?.outerHTML !== before, 1000);
  }
  return check();
}

async function toggleLike(host: CommandHost): Promise<void> {
  const liked = readLiked();
  if (liked !== true) {
    if (clickSelector("likeButton") && (await until(() => readLiked() === true))) return;
  }
  // Removing a saved track from the button opens a playlist picker; the "Like" shortcut toggles
  // Liked Songs directly, so use it for un-liking (and as a fallback for liking).
  host.trustedShortcut("toggleLike");
}

async function playUri(host: CommandHost, command: Extract<PlayerCommand, { type: "playUri" }>): Promise<void> {
  const current = host.currentUri();
  if (current && current === command.uri) {
    await playPause(host, "play");
    return;
  }
  const contextPath = command.contextUri ? pathForUri(command.contextUri) : null;
  const targetPath = pathForUri(command.uri);
  const path = contextPath ?? targetPath;
  if (!path) return;
  const before = find("entityPlayButton", document, false);
  if (currentPath() !== path && !(await navigateInPage(path))) {
    host.loadPath(path, command);
    return;
  }

  const trackId = /^spotify:(?:track|episode):([A-Za-z0-9]{22})$/.exec(command.uri)?.[1];
  if (contextPath && trackId) {
    // Play the track inside its context (album/playlist): find its row.
    const row = await waitFor(
      () =>
        findAll<HTMLElement>("queueRows", find("mainView", document, false) ?? document, false).find(
          element => !!element.querySelector(`a[href^="/track/${trackId}"], a[href^="/episode/${trackId}"]`)
        ),
      8000
    );
    if (row) {
      const button = find<HTMLButtonElement>("rowPlayButton", row, false);
      if (!(button && click(button))) doubleClick(row);
      host.refresh();
      return;
    }
    // The track is not rendered (long playlist); play the track itself instead.
    if (targetPath && targetPath !== path) {
      if (!(await navigateInPage(targetPath))) {
        host.loadPath(targetPath, { type: "playUri", uri: command.uri });
        return;
      }
    }
  }

  const button = await waitFor(() => {
    const candidate = find<HTMLButtonElement>("entityPlayButton", document, false);
    return candidate && (candidate !== before || currentPath() === path) ? candidate : null;
  }, 8000);
  if (!button) {
    reportMissing("entityPlayButton");
    return;
  }
  // The entity button toggles; it shows "Pause" (aria-pressed / label) when this entity is already playing.
  const alreadyPlaying = button.getAttribute("aria-pressed") === "true" || (button.getAttribute("aria-label") ?? "").toLowerCase().startsWith("pause");
  if (!alreadyPlaying) click(button);
  else await playPause(host, "play");
  host.refresh();
}

export async function executeCommand(host: CommandHost, command: PlayerCommand): Promise<void> {
  try {
    switch (command.type) {
      case "play":
        return await playPause(host, "play");
      case "pause":
        return await playPause(host, "pause");
      case "playPause":
        return await playPause(host, "toggle");
      case "next":
        if (!clickSelector("nextButton")) host.trustedShortcut("next");
        return;
      case "previous":
        if (!clickSelector("previousButton")) host.trustedShortcut("previous");
        return;
      case "seekTo":
        return await seekTo(host, command.positionMs);
      case "setVolume":
        return await setVolume(host, command.volume);
      case "volumeUp":
      case "volumeDown": {
        // The manager normally converts these to setVolume; handle them anyway.
        const current = readVolume(host.bridge) ?? 50;
        const step = command.step ?? 10;
        return await setVolume(host, current + (command.type === "volumeUp" ? step : -step));
      }
      case "mute":
        return await setMuted(host, true);
      case "unmute":
        return await setMuted(host, false);
      case "toggleShuffle":
        if (!clickSelector("shuffleButton")) host.trustedShortcut("toggleShuffle");
        return;
      case "setShuffle":
        if (!(await clickUntil("shuffleButton", () => readShuffle() === command.shuffle))) host.refresh();
        return;
      case "setRepeat":
        await clickUntil("repeatButton", () => readRepeat() === command.repeat);
        return;
      case "cycleRepeat": {
        const next = { [RepeatMode.Off]: RepeatMode.Context, [RepeatMode.Context]: RepeatMode.Track, [RepeatMode.Track]: RepeatMode.Off };
        const current = readRepeat();
        if (current === null) host.trustedShortcut("cycleRepeat");
        else await clickUntil("repeatButton", () => readRepeat() === next[current]);
        return;
      }
      case "toggleLike":
        return await toggleLike(host);
      case "playQueueIndex":
        await playQueueIndex(command.index, command.uri, host.currentUri() || null);
        return;
      case "playUri":
        return await playUri(host, command);
      case "transferToDevice":
        // Device transfer needs Spotify Connect (connect mode). The web player only plays locally.
        return;
    }
  } finally {
    await sleep(SETTLE_MS);
    host.refresh();
  }
}
