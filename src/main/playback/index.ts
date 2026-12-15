import log from "electron-log";
import playerStateStore from "../player-state-store";
import ConnectProvider from "./connect-provider";
import type { PlaybackProvider, PlaybackProviderContext } from "./provider";
import {
  BrowsePage,
  BrowseResult,
  CommandResult,
  ContextItemsPage,
  MediaItem,
  PlaybackDevice,
  PlayerCommand,
  PlayerSnapshot,
  RepeatMode
} from "../../shared/playback";

export type { PlaybackProvider, PlaybackProviderContext } from "./provider";

export type ProviderFactory = (context: PlaybackProviderContext) => PlaybackProvider;
export type ProviderStopHook = (provider: PlaybackProvider) => Promise<void> | null | void;

/** Longest a stop hook may delay quitting. */
const STOP_HOOK_TIMEOUT_MS = 2500;

const defaultFactory: ProviderFactory = context => new ConnectProvider(context);

const repeatCycle: Record<RepeatMode, RepeatMode> = {
  [RepeatMode.Off]: RepeatMode.Context,
  [RepeatMode.Context]: RepeatMode.Track,
  [RepeatMode.Track]: RepeatMode.Off
};

/**
 * Owns the playback provider (there is one: ConnectProvider, which plays on the built-in engine by default and
 * can target any other Connect device), forwards commands to it and feeds the player-state-store with its
 * snapshots. Everything outside src/main/playback talks to this class, never to the provider directly.
 */
export class PlaybackManager {
  private active: PlaybackProvider | null = null;
  private starting: Promise<void> | null = null;
  /** Whether a queue view is open. Kept here so it also applies when the provider starts later. */
  private queueWatched = false;
  /** Whether a window with live progress is visible (default yes). Kept here so it also applies when the provider starts later. */
  private pollingVisible = true;
  /** Run before the provider stops (quit), while it can still take commands. */
  private readonly stopHooks = new Set<ProviderStopHook>();
  private readonly onSnapshot = (snapshot: Partial<PlayerSnapshot>) => {
    if (!this.active) return;
    playerStateStore.update({ ...snapshot, provider: this.active.id });
  };

  constructor(
    private readonly context: PlaybackProviderContext,
    private readonly factory: ProviderFactory = defaultFactory
  ) {}

  public get provider(): PlaybackProvider | null {
    return this.active;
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

  /** Starts the provider. Safe to call more than once. */
  public start(): Promise<void> {
    this.starting ??= (async () => {
      const provider = this.factory(this.context);
      playerStateStore.reset(provider.id);
      provider.on("snapshot", this.onSnapshot);
      this.active = provider;
      try {
        await provider.start();
        log.info(`Playback provider started: ${provider.id}`);
      } catch (error) {
        log.error(`Playback provider ${provider.id} failed to start`, error);
      }
      if (this.queueWatched && this.active === provider) provider.setQueueWatched?.(true);
      if (!this.pollingVisible && this.active === provider) provider.setPollingVisibility?.(false);
    })();
    return this.starting;
  }

  /** Stop the active provider (application quit). */
  public async stop(): Promise<void> {
    await this.starting;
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
    await this.executeChecked(command);
  }

  /**
   * Like execute(), but says whether the command worked and, when not, why (a message fit for the user).
   * Use it where the caller shows the outcome (device picker, Add to queue).
   */
  public async executeChecked(command: PlayerCommand): Promise<CommandResult> {
    const provider = this.active;
    if (!provider) return { ok: false, message: "Playback is not running yet." };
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
      if (provider.executeChecked) return await provider.executeChecked(normalized);
      await provider.execute(normalized);
      return { ok: true };
    } catch (error) {
      log.warn(`Playback command ${normalized.type} failed`, error instanceof Error ? error.message : error);
      return { ok: false, message: "That did not work. Try again." };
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

  /** The contents of an album, playlist, artist or Liked Songs, one page at a time (see ContextItemsPage). */
  public async getContextItems(uri: string, offset = 0): Promise<ContextItemsPage | null> {
    return (await this.active?.getContextItems?.(uri, offset)) ?? null;
  }

  public async libraryContains(uris: string[]): Promise<boolean[] | null> {
    return (await this.active?.libraryContains?.(uris)) ?? null;
  }

  public async setSaved(uri: string, saved: boolean): Promise<CommandResult> {
    return (await this.active?.setSaved?.(uri, saved)) ?? { ok: false, message: "That is not available right now." };
  }

  /**
   * Application calls this when the windows that show live progress (main window, Small Display, mini-player) are
   * all hidden or minimised (false) or one of them shows again (true). Polling slows down while none is visible.
   */
  public setPollingVisibility(visible: boolean): void {
    this.pollingVisible = visible;
    this.active?.setPollingVisibility?.(visible);
  }

  /** Small Display calls this when its "Up Next" queue view opens or closes. */
  public setQueueWatched(watched: boolean): void {
    this.queueWatched = watched;
    this.active?.setQueueWatched?.(watched);
  }
}
