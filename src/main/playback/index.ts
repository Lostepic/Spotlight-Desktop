import { EventEmitter } from "events";
import log from "electron-log";
import playerStateStore from "../player-state-store";
import WebPlayerProvider from "./web-player-provider";
import ConnectProvider from "./connect-provider";
import type { PlaybackProvider, PlaybackProviderContext } from "./provider";
import { BrowsePage, BrowseResult, MediaItem, PlaybackDevice, PlaybackProviderId, PlayerCommand, PlayerSnapshot, RepeatMode } from "../../shared/playback";

export type { PlaybackProvider, PlaybackProviderContext } from "./provider";

type ProviderFactory = (context: PlaybackProviderContext) => PlaybackProvider;
export type ProviderStopHook = (provider: PlaybackProvider) => Promise<void> | null | void;

/** Longest a stop hook may delay a mode switch or quit. */
const STOP_HOOK_TIMEOUT_MS = 2500;

const defaultFactories: Record<PlaybackProviderId, ProviderFactory> = {
  web: context => new WebPlayerProvider(context),
  connect: context => new ConnectProvider(context)
};

const repeatCycle: Record<RepeatMode, RepeatMode> = {
  [RepeatMode.Off]: RepeatMode.Context,
  [RepeatMode.Context]: RepeatMode.Track,
  [RepeatMode.Track]: RepeatMode.Off
};

export type PlaybackManagerEvents = {
  /** The active provider changed. The application creates or disposes the player view on this. */
  providerChanged: [PlaybackProviderId];
};

/**
 * Owns the active PlaybackProvider (setting playback.mode), forwards commands to it and feeds the
 * player-state-store with its snapshots. Everything outside src/main/playback talks to this class,
 * never to a provider directly.
 */
export class PlaybackManager extends EventEmitter<PlaybackManagerEvents> {
  private active: PlaybackProvider | null = null;
  private switching: Promise<void> = Promise.resolve();
  /** Whether a queue view is open. Kept here so a provider started later (mode switch) gets it too. */
  private queueWatched = false;
  /** Run before a provider stops (mode switch or quit), while it can still take commands. */
  private readonly stopHooks = new Set<ProviderStopHook>();
  private readonly onSnapshot = (snapshot: Partial<PlayerSnapshot>) => {
    if (!this.active) return;
    playerStateStore.update({ ...snapshot, provider: this.active.id });
  };

  constructor(
    private readonly context: PlaybackProviderContext,
    private readonly factories: Record<PlaybackProviderId, ProviderFactory> = defaultFactories
  ) {
    super();
  }

  public get mode(): PlaybackProviderId {
    return this.active?.id ?? this.configuredMode();
  }

  public get provider(): PlaybackProvider | null {
    return this.active;
  }

  /** Whether the configured provider needs the embedded open.spotify.com view. */
  public get usesPlayerView(): boolean {
    return this.active ? this.active.usesPlayerView : this.configuredMode() === "web";
  }

  private configuredMode(): PlaybackProviderId {
    return this.context.store.get("playback.mode") === "connect" ? "connect" : "web";
  }

  /** Registers a hook that runs before a provider stops. Returns a function that removes it. */
  public beforeProviderStop(hook: ProviderStopHook): () => void {
    this.stopHooks.add(hook);
    return () => this.stopHooks.delete(hook);
  }

  private async runStopHooks(provider: PlaybackProvider): Promise<void> {
    const pending: Promise<void>[] = [];
    for (const hook of this.stopHooks) {
      try {
        const result = hook(provider);
        if (result) pending.push(result.catch(error => log.warn("Provider stop hook failed", error)));
      } catch (error) {
        log.warn("Provider stop hook failed", error);
      }
    }
    if (pending.length === 0) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>(resolve => {
      timer = setTimeout(resolve, STOP_HOOK_TIMEOUT_MS);
    });
    await Promise.race([Promise.all(pending), timeout]);
    clearTimeout(timer);
  }

  /** Start the configured provider and follow later changes of playback.mode. */
  public start(): Promise<void> {
    this.context.store.onDidChange("playback", (current, previous) => {
      if (current?.mode !== previous?.mode) void this.setMode(current?.mode === "connect" ? "connect" : "web");
    });
    return this.setMode(this.configuredMode());
  }

  public setMode(mode: PlaybackProviderId): Promise<void> {
    this.switching = this.switching.then(async () => {
      if (this.active?.id === mode) return;
      const previous = this.active;
      this.active = null;
      if (previous) {
        await this.runStopHooks(previous);
        previous.off("snapshot", this.onSnapshot);
        try {
          await previous.stop();
        } catch (error) {
          log.warn(`Playback provider ${previous.id} failed to stop`, error);
        }
      }
      playerStateStore.reset(mode);
      const next = this.factories[mode](this.context);
      next.on("snapshot", this.onSnapshot);
      this.active = next;
      this.context.memoryStore.set("playbackMode", mode);
      try {
        await next.start();
        log.info(`Playback provider started: ${mode}`);
      } catch (error) {
        log.error(`Playback provider ${mode} failed to start`, error);
      }
      if (this.queueWatched && this.active === next) next.setQueueWatched?.(true);
      this.emit("providerChanged", mode);
    });
    return this.switching;
  }

  /** Stop the active provider (application quit). */
  public async stop(): Promise<void> {
    await this.switching;
    const provider = this.active;
    this.active = null;
    if (!provider) return;
    await this.runStopHooks(provider);
    provider.off("snapshot", this.onSnapshot);
    await provider.stop();
  }

  /**
   * Run a command on the active provider. Callers must validate untrusted input with
   * parsePlayerCommand() first. volumeUp/volumeDown and cycleRepeat are normalised here,
   * so providers receive setVolume and setRepeat instead.
   */
  public async execute(command: PlayerCommand): Promise<void> {
    const provider = this.active;
    if (!provider) return;
    const state = playerStateStore.getState();
    let normalized = command;
    if (command.type === "volumeUp" || command.type === "volumeDown") {
      const step = command.step ?? this.context.store.get("shortcuts.volumeDelta") ?? 10;
      const volume = Math.max(0, Math.min(100, state.volume + (command.type === "volumeUp" ? step : -step)));
      normalized = { type: "setVolume", volume };
    } else if (command.type === "cycleRepeat") {
      normalized = { type: "setRepeat", repeat: repeatCycle[state.repeat] ?? RepeatMode.Off };
    }
    try {
      await provider.execute(normalized);
    } catch (error) {
      log.warn(`Playback command ${normalized.type} failed`, error instanceof Error ? error.message : error);
    }
  }

  public async search(query: string): Promise<BrowseResult> {
    return (await this.active?.search?.(query)) ?? null;
  }

  public async browse(page: BrowsePage): Promise<BrowseResult> {
    return (await this.active?.browse?.(page)) ?? null;
  }

  public async listDevices(): Promise<PlaybackDevice[]> {
    return (await this.active?.listDevices?.()) ?? [];
  }

  public async listPlaylists(): Promise<MediaItem[]> {
    return (await this.active?.listPlaylists?.()) ?? [];
  }

  /** The application calls this after creating or replacing the embedded player view. */
  public playerViewChanged(): void {
    this.active?.playerViewChanged?.();
  }

  /** Small Display calls this when its "Up Next" queue view opens or closes. */
  public setQueueWatched(watched: boolean): void {
    this.queueWatched = watched;
    this.active?.setQueueWatched?.(watched);
  }
}
