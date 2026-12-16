import { action, type KeyDownEvent, SingletonAction, type WillAppearEvent, type WillDisappearEvent } from "@elgato/streamdeck";
import { hub, type Refreshable } from "../hub.js";
import { clamp } from "../logic.js";
import { type KeyKind, renderKey, svgToDataUrl } from "../render.js";
import type { PlayerCommand } from "../types.js";

export type KeySettings = {
  /** Volume step for the volume keys, 1-25. Defaults to the step set in Spotlight. */
  step?: number;
};

/** How long a pressed key shows the accent flash. */
const PRESS_FLASH_MS = 220;

/** Base for every key action: draws its image from the shared state and sends one command per press. */
abstract class SpotlightKeyAction extends SingletonAction<KeySettings> implements Refreshable {
  protected abstract readonly kind: KeyKind;
  /** Redraw on the 450 ms ticker as well as on state changes. */
  protected readonly animated: boolean = false;
  private readonly lastImage = new Map<string, string>();
  private pressedUntil = 0;

  protected abstract command(settings: KeySettings): PlayerCommand | null;

  constructor() {
    super();
    hub.register(this);
  }

  override onWillAppear(ev: WillAppearEvent<KeySettings>) {
    this.lastImage.delete(ev.action.id);
    this.refresh("state");
  }

  override onWillDisappear(ev: WillDisappearEvent<KeySettings>) {
    this.lastImage.delete(ev.action.id);
  }

  override async onKeyDown(ev: KeyDownEvent<KeySettings>) {
    // Brief accent flash on the key itself, then back to the normal image.
    this.pressedUntil = Date.now() + PRESS_FLASH_MS;
    this.refresh("state");
    setTimeout(() => this.refresh("state"), PRESS_FLASH_MS + 20).unref();
    const command = this.command(ev.payload.settings ?? {});
    if (!command) return;
    try {
      await hub.client.command(command);
    } catch {
      await ev.action.showAlert();
    }
  }

  refresh(reason: "state" | "tick") {
    if (reason === "tick" && !this.animated) return;
    let image: string | null = null;
    for (const instance of this.actions) {
      if (!instance.isKey()) continue;
      image ??= svgToDataUrl(renderKey(this.kind, { ...hub.view(), pressed: Date.now() < this.pressedUntil }));
      if (this.lastImage.get(instance.id) === image) continue;
      this.lastImage.set(instance.id, image);
      void instance.setImage(image);
    }
  }
}

function stepFrom(settings: KeySettings): number | undefined {
  const step = Number(settings.step);
  return Number.isFinite(step) && step > 0 ? clamp(Math.round(step), 1, 25) : undefined;
}

@action({ UUID: "cloud.aaran.spotlight.playpause" })
export class PlayPauseAction extends SpotlightKeyAction {
  protected readonly kind = "playPause";
  /** The progress ring moves in 1 % steps. */
  protected override readonly animated = true;
  protected command(): PlayerCommand {
    return { type: "playPause" };
  }
}

@action({ UUID: "cloud.aaran.spotlight.next" })
export class NextAction extends SpotlightKeyAction {
  protected readonly kind = "next";
  protected command(): PlayerCommand {
    return { type: "next" };
  }
}

@action({ UUID: "cloud.aaran.spotlight.previous" })
export class PreviousAction extends SpotlightKeyAction {
  protected readonly kind = "previous";
  protected command(): PlayerCommand {
    return { type: "previous" };
  }
}

@action({ UUID: "cloud.aaran.spotlight.like" })
export class LikeAction extends SpotlightKeyAction {
  protected readonly kind = "like";
  protected command(): PlayerCommand | null {
    return hub.client.snapshot?.track ? { type: "toggleLike" } : null;
  }
}

@action({ UUID: "cloud.aaran.spotlight.shuffle" })
export class ShuffleAction extends SpotlightKeyAction {
  protected readonly kind = "shuffle";
  protected command(): PlayerCommand {
    return { type: "toggleShuffle" };
  }
}

@action({ UUID: "cloud.aaran.spotlight.repeat" })
export class RepeatAction extends SpotlightKeyAction {
  protected readonly kind = "repeat";
  protected command(): PlayerCommand {
    return { type: "cycleRepeat" };
  }
}

@action({ UUID: "cloud.aaran.spotlight.volumeup" })
export class VolumeUpAction extends SpotlightKeyAction {
  protected readonly kind = "volumeUp";
  protected command(settings: KeySettings): PlayerCommand {
    const step = stepFrom(settings);
    return step ? { type: "volumeUp", step } : { type: "volumeUp" };
  }
}

@action({ UUID: "cloud.aaran.spotlight.volumedown" })
export class VolumeDownAction extends SpotlightKeyAction {
  protected readonly kind = "volumeDown";
  protected command(settings: KeySettings): PlayerCommand {
    const step = stepFrom(settings);
    return step ? { type: "volumeDown", step } : { type: "volumeDown" };
  }
}

@action({ UUID: "cloud.aaran.spotlight.mute" })
export class MuteAction extends SpotlightKeyAction {
  protected readonly kind = "mute";
  protected command(): PlayerCommand {
    return hub.client.snapshot?.muted ? { type: "unmute" } : { type: "mute" };
  }
}

@action({ UUID: "cloud.aaran.spotlight.nowplaying" })
export class NowPlayingAction extends SpotlightKeyAction {
  protected readonly kind = "nowPlaying";
  protected override readonly animated = true;
  protected command(): PlayerCommand {
    return { type: "playPause" };
  }
}
