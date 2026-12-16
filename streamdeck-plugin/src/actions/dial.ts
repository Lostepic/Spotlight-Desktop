import {
  action,
  type DialDownEvent,
  type DialRotateEvent,
  type DialUpEvent,
  SingletonAction,
  type TouchTapEvent,
  type WillAppearEvent,
  type WillDisappearEvent
} from "@elgato/streamdeck";
import { hub, type Refreshable } from "../hub.js";
import { clamp, currentProgressMs, seekAfterTicks, volumeAfterTicks } from "../logic.js";
import { DIAL_LAYOUT_FILES, dialFeedback, type DialFrame, type DialLayoutName, type DialOverlay } from "../render.js";
import type { PlayerCommand } from "../types.js";

export type DialSettings = {
  /** Volume change per dial tick, 1-10. */
  volumeStep?: number;
  /** Seek per dial tick while pressed, in seconds, 1-30. */
  seekStep?: number;
};

/** How long the volume or seek readout stays on the touch strip after the last tick. */
const OVERLAY_MS = 1_500;
/** Coalesces fast dial turns into one command (the socket allows 20 commands per 2 s). */
const SEND_DELAY_MS = 120;

type DialInstanceState = {
  pressed: boolean;
  rotatedWhilePressed: boolean;
  overlay: DialOverlay;
  overlayUntil: number;
  sendTimer: NodeJS.Timeout | null;
  pending: PlayerCommand | null;
};

function numberSetting(value: unknown, fallback: number, min: number, max: number) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? clamp(Math.round(number), min, max) : fallback;
}

/**
 * Stream Deck + dial: rotate for volume, press and rotate to seek, press (or tap the strip) to
 * play or pause, long-touch the strip for the next track.
 */
@action({ UUID: "cloud.aaran.spotlight.dial" })
export class DialAction extends SingletonAction<DialSettings> implements Refreshable {
  private readonly instances = new Map<string, DialInstanceState>();
  /** What each strip currently shows, so only changed items (and layout switches) are sent. */
  private readonly lastFrame = new Map<string, DialFrame>();

  constructor() {
    super();
    hub.register(this);
  }

  private state(id: string): DialInstanceState {
    let state = this.instances.get(id);
    if (!state) {
      state = { pressed: false, rotatedWhilePressed: false, overlay: null, overlayUntil: 0, sendTimer: null, pending: null };
      this.instances.set(id, state);
    }
    return state;
  }

  override onWillAppear(ev: WillAppearEvent<DialSettings>) {
    this.lastFrame.delete(ev.action.id);
    this.refresh();
  }

  override onWillDisappear(ev: WillDisappearEvent<DialSettings>) {
    const state = this.instances.get(ev.action.id);
    if (state?.sendTimer) clearTimeout(state.sendTimer);
    this.instances.delete(ev.action.id);
    this.lastFrame.delete(ev.action.id);
  }

  override onDialDown(ev: DialDownEvent<DialSettings>) {
    const state = this.state(ev.action.id);
    state.pressed = true;
    state.rotatedWhilePressed = false;
  }

  override async onDialUp(ev: DialUpEvent<DialSettings>) {
    const state = this.state(ev.action.id);
    const wasRotating = state.rotatedWhilePressed;
    state.pressed = false;
    state.rotatedWhilePressed = false;
    if (!wasRotating) await this.send({ type: "playPause" }, () => ev.action.showAlert());
  }

  override async onTouchTap(ev: TouchTapEvent<DialSettings>) {
    await this.send(ev.payload.hold ? { type: "next" } : { type: "playPause" }, () => ev.action.showAlert());
  }

  override onDialRotate(ev: DialRotateEvent<DialSettings>) {
    const snapshot = hub.client.snapshot;
    if (hub.client.status !== "connected" || !snapshot) {
      void ev.action.showAlert();
      hub.client.retryNow();
      return;
    }
    const id = ev.action.id;
    const state = this.state(id);
    const settings = ev.payload.settings ?? {};
    const now = Date.now();
    const overlayActive = now < state.overlayUntil;

    if (ev.payload.pressed || state.pressed) {
      state.rotatedWhilePressed = true;
      const track = snapshot.track;
      if (!track || !(track.durationMs > 0)) return;
      const base = overlayActive && state.overlay?.kind === "seek" ? state.overlay.positionMs : currentProgressMs(snapshot, now, hub.client.clockOffsetMs);
      const positionMs = seekAfterTicks(base, ev.payload.ticks, numberSetting(settings.seekStep, 5, 1, 30) * 1000, track.durationMs);
      state.overlay = { kind: "seek", positionMs };
      this.queue(id, { type: "seekTo", positionMs }, () => ev.action.showAlert());
    } else {
      const base = overlayActive && state.overlay?.kind === "volume" ? state.overlay.volume : snapshot.volume;
      const volume = volumeAfterTicks(base, ev.payload.ticks, numberSetting(settings.volumeStep, 2, 1, 10));
      state.overlay = { kind: "volume", volume };
      this.queue(id, { type: "setVolume", volume }, () => ev.action.showAlert());
    }
    state.overlayUntil = now + OVERLAY_MS;
    this.refresh();
  }

  /** Sends the latest command after a short pause in rotation. */
  private queue(id: string, command: PlayerCommand, onError: () => Promise<void>) {
    const state = this.state(id);
    state.pending = command;
    if (state.sendTimer) return;
    state.sendTimer = setTimeout(() => {
      state.sendTimer = null;
      const next = state.pending;
      state.pending = null;
      if (next) void this.send(next, onError);
    }, SEND_DELAY_MS);
  }

  private async send(command: PlayerCommand, onError: () => Promise<void>) {
    try {
      await hub.client.command(command);
    } catch {
      await onError().catch((): void => undefined);
    }
  }

  refresh() {
    const view = hub.view();
    for (const instance of this.actions) {
      if (!instance.isDial()) continue;
      const state = this.instances.get(instance.id);
      const overlay = state && view.now < state.overlayUntil ? state.overlay : null;
      const next = dialFeedback(view, overlay);
      const previous = this.lastFrame.get(instance.id);
      // A strip starts on the manifest layout (now-playing) whenever the action appears.
      const shownLayout: DialLayoutName = previous?.layout ?? "now-playing";
      const switching = shownLayout !== next.layout;
      const changed: DialFrame["values"] = {};
      for (const [key, value] of Object.entries(next.values)) {
        if (switching || !previous || JSON.stringify(previous.values[key]) !== JSON.stringify(value)) changed[key] = value;
      }
      if (!switching && Object.keys(changed).length === 0) continue;
      this.lastFrame.set(instance.id, next);
      void (async () => {
        if (switching) await instance.setFeedbackLayout(DIAL_LAYOUT_FILES[next.layout]);
        await instance.setFeedback(changed);
      })().catch((): void => undefined);
    }
  }
}
