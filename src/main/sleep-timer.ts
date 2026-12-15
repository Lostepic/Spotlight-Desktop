import { EventEmitter } from "events";
import { ipcMain } from "electron";
import log from "electron-log";
import type Conf from "conf";
import playerStateStore from "./player-state-store";
import type { AppContext } from "./app-context";
import { currentProgressMs, PlaybackState, type PlaybackProviderId, type PlayerCommand, type PlayerSnapshot } from "../shared/playback";
import {
  INACTIVE_SLEEP_TIMER,
  normalizeFadeSeconds,
  parseSleepTimerRequest,
  fadeVolume,
  type SleepTimerRequest,
  type SleepTimerStatus
} from "../shared/palette";

// OWNER: power-features. Sleep timer: pauses playback after N minutes or at the end of the current
// song, fading the volume out over the last sleepTimer.fadeSeconds (default 30) and restoring it
// after the pause. It only sends ordinary PlayerCommands through the PlaybackManager, so it works in
// both playback modes and keeps running across a mode switch.
//
//   sleepTimer:start      send    (request: SleepTimerRequest)   main window
//   sleepTimer:cancel     send    ()                             main window
//   sleepTimer:getStatus  invoke  () => SleepTimerStatus         main window, settings window
//   sleepTimer:status     push    (status: SleepTimerStatus)     to the main window on every change

export type SleepTimerDeps = {
  getState(): PlayerSnapshot;
  execute(command: PlayerCommand): Promise<void>;
  /** Seconds of fade-out before the pause (setting sleepTimer.fadeSeconds). */
  fadeSeconds(): number;
  now?: () => number;
  setInterval?: (callback: () => void, ms: number) => unknown;
  clearInterval?: (handle: unknown) => void;
  setTimeout?: (callback: () => void, ms: number) => unknown;
};

export const SLEEP_TIMER_TICK_MS = 500;
/** Minimum time between volume steps. Connect mode sends each step to the Web API, so it steps slower. */
export const FADE_STEP_MS: Record<PlaybackProviderId, number> = { web: 1000, connect: 2500 };
/** Pause this early at the end of a song so the next one does not start first. */
export const END_OF_TRACK_MARGIN_MS = 600;
/** Wait after pausing before restoring the volume, so the restore is not audible. */
export const RESTORE_DELAY_MS = 1500;

type Fade = { provider: PlaybackProviderId; originalVolume: number; lastSent: number | null; lastSentAt: number };

export class SleepTimer extends EventEmitter<{ status: [SleepTimerStatus] }> {
  private request: SleepTimerRequest | null = null;
  private endsAt: number | null = null;
  private trackUri: string | null = null;
  private trackProvider: PlaybackProviderId | null = null;
  private fade: Fade | null = null;
  private timer: unknown = null;
  private finishing = false;
  private current: SleepTimerStatus = INACTIVE_SLEEP_TIMER;

  constructor(private readonly deps: SleepTimerDeps) {
    super();
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  public get status(): SleepTimerStatus {
    return this.current;
  }

  /** Starts (or replaces) the timer. Returns false when "end of track" has no song to wait for. */
  public start(request: SleepTimerRequest): boolean {
    const state = this.deps.getState();
    if (request.kind === "endOfTrack" && !state.track?.uri) return false;
    // Replacing a running timer first restores a fade in progress.
    this.stop(true);
    this.request = request;
    this.finishing = false;
    if (request.kind === "minutes") {
      this.endsAt = this.now() + request.minutes * 60_000;
    } else {
      this.trackUri = state.track?.uri ?? null;
      this.trackProvider = state.provider;
      this.endsAt = this.estimateTrackEnd(state);
    }
    const setTimer = this.deps.setInterval ?? ((callback: () => void, ms: number) => setInterval(callback, ms));
    this.timer = setTimer(() => this.tick(), SLEEP_TIMER_TICK_MS);
    log.info(`Sleep timer started: ${request.kind === "minutes" ? `${request.minutes} min` : "end of track"}`);
    this.publish();
    return true;
  }

  /** Cancels the timer and restores the volume if it was fading. */
  public cancel(): void {
    if (!this.request) return;
    this.stop(true);
    log.info("Sleep timer cancelled");
    this.publish();
  }

  public dispose(): void {
    this.stop(true);
    this.removeAllListeners();
  }

  private stop(restore: boolean): void {
    if (this.timer !== null) (this.deps.clearInterval ?? ((handle: unknown) => clearInterval(handle as ReturnType<typeof setInterval>)))(this.timer);
    this.timer = null;
    const fade = this.fade;
    this.fade = null;
    this.request = null;
    this.endsAt = null;
    this.trackUri = null;
    this.trackProvider = null;
    if (restore && fade && fade.lastSent !== null && fade.lastSent !== fade.originalVolume) this.send({ type: "setVolume", volume: fade.originalVolume });
  }

  private estimateTrackEnd(state: PlayerSnapshot): number | null {
    const duration = state.track?.durationMs;
    if (!duration || duration <= 0) return null;
    return this.now() + Math.max(0, duration - currentProgressMs(state, this.now()));
  }

  private send(command: PlayerCommand): void {
    void this.deps.execute(command).catch((error: unknown) => log.warn("Sleep timer command failed", error instanceof Error ? error.message : error));
  }

  /** Remaining ms until the pause, or null while unknown (no song yet after a mode switch). */
  private remaining(state: PlayerSnapshot, now: number): number | null {
    if (!this.request) return null;
    if (this.request.kind === "minutes") return (this.endsAt ?? now) - now;
    if (!state.track?.uri) return null;
    if (state.provider !== this.trackProvider) {
      // Mode switch: follow whatever the new provider is playing.
      this.trackProvider = state.provider;
      this.trackUri = state.track.uri;
    }
    // The song changed (skipped, or ended between two samples): stop now.
    if (state.track.uri !== this.trackUri) return 0;
    const duration = state.track.durationMs;
    if (!duration || duration <= 0) return null;
    return Math.max(0, duration - currentProgressMs(state, now) - END_OF_TRACK_MARGIN_MS);
  }

  /** Runs every SLEEP_TIMER_TICK_MS; public for tests. */
  public tick(): void {
    if (!this.request || this.finishing) return;
    const state = this.deps.getState();
    const now = this.now();
    const remaining = this.remaining(state, now);
    const playing = state.state === PlaybackState.Playing || state.state === PlaybackState.Buffering;

    if (this.request.kind === "endOfTrack" && remaining !== null) {
      const estimate = now + remaining;
      if (this.endsAt === null || Math.abs(estimate - this.endsAt) > 2000) {
        this.endsAt = estimate;
        this.publish();
      }
    }

    // Paused by the user during the fade: the goal is reached, put the volume back.
    if (this.fade && !playing && state.state !== PlaybackState.Unknown) {
      this.stop(true);
      log.info("Sleep timer finished (paused during fade)");
      return this.publish();
    }
    if (remaining === null) return;

    if (remaining <= 0) return this.finish(playing);

    const fadeMs = normalizeFadeSeconds(this.deps.fadeSeconds()) * 1000;
    if (!playing || remaining > fadeMs) return;
    if (!this.fade || this.fade.provider !== state.provider) {
      // Start the fade, or restart it from the new provider's own volume after a mode switch.
      this.fade = { provider: state.provider, originalVolume: Math.round(state.volume), lastSent: null, lastSentAt: 0 };
      this.publish();
    }
    const target = fadeVolume(this.fade.originalVolume, remaining, fadeMs);
    const stepMs = FADE_STEP_MS[state.provider] ?? 1000;
    if (target !== (this.fade.lastSent ?? this.fade.originalVolume) && now - this.fade.lastSentAt >= stepMs) {
      this.fade.lastSent = target;
      this.fade.lastSentAt = now;
      this.send({ type: "setVolume", volume: target });
    }
  }

  private finish(playing: boolean): void {
    this.finishing = true;
    const fade = this.fade;
    const provider = this.deps.getState().provider;
    if (playing) this.send({ type: "pause" });
    this.stop(false);
    if (fade && fade.lastSent !== null && fade.provider === provider) {
      const restore = () => {
        // Only restore on the provider that faded; a mode switch in the meantime starts fresh.
        if (this.deps.getState().provider === provider) this.send({ type: "setVolume", volume: fade.originalVolume });
      };
      (this.deps.setTimeout ?? ((callback: () => void, ms: number) => setTimeout(callback, ms)))(restore, RESTORE_DELAY_MS);
    }
    this.finishing = false;
    log.info("Sleep timer finished");
    this.publish();
  }

  private publish(): void {
    const status: SleepTimerStatus = this.request
      ? {
          active: true,
          kind: this.request.kind,
          endsAt: this.endsAt,
          fading: this.fade !== null,
          fadeSeconds: normalizeFadeSeconds(this.deps.fadeSeconds())
        }
      : { ...INACTIVE_SLEEP_TIMER, fadeSeconds: normalizeFadeSeconds(this.deps.fadeSeconds()) };
    const previous = this.current;
    if (
      previous.active === status.active &&
      previous.kind === status.kind &&
      previous.endsAt === status.endsAt &&
      previous.fading === status.fading &&
      previous.fadeSeconds === status.fadeSeconds
    )
      return;
    this.current = Object.freeze(status);
    this.emit("status", this.current);
  }
}

let instance: SleepTimer | null = null;

/** Reads sleepTimer.fadeSeconds without requiring the key in StoreSchema yet. */
function fadeSetting(store: unknown): number {
  try {
    return normalizeFadeSeconds((store as unknown as Conf<Record<string, unknown>>).get("sleepTimer.fadeSeconds"));
  } catch {
    return normalizeFadeSeconds(undefined);
  }
}

/** The app-wide sleep timer (created by registerSleepTimerIpc). null before registration. */
export function getSleepTimer(): SleepTimer | null {
  return instance;
}

export function registerSleepTimerIpc(context: AppContext): SleepTimer {
  instance?.dispose();
  const timer = new SleepTimer({
    getState: () => playerStateStore.getState(),
    execute: command => context.playback.execute(command),
    fadeSeconds: () => fadeSetting(context.store)
  });
  instance = timer;

  ipcMain.on("sleepTimer:start", (event, input: unknown) => {
    if (!context.senderIs(event, "main")) return;
    const request = parseSleepTimerRequest(input);
    if (request) timer.start(request);
  });
  ipcMain.on("sleepTimer:cancel", event => {
    if (!context.senderIs(event, "main")) return;
    timer.cancel();
  });
  ipcMain.handle("sleepTimer:getStatus", event => {
    if (!context.senderIs(event, "main") && !context.senderIs(event, "settings")) return INACTIVE_SLEEP_TIMER;
    return timer.status;
  });
  timer.on("status", status => {
    const window = context.getMainWindow();
    if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send("sleepTimer:status", status);
  });
  return timer;
}
