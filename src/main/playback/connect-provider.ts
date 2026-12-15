import { shell } from "electron";
import log from "electron-log";
import { BasePlaybackProvider, type PlaybackProviderContext } from "./provider";
import { CONTEXT_PAGE_SIZE, isSpotifyUri, PlaybackState, RepeatMode } from "../../shared/playback";
import type {
  BrowsePage,
  BrowseResult,
  CommandResult,
  ContextItemsKind,
  ContextItemsPage,
  MediaItem,
  PlaybackDevice,
  PlayerCommand,
  PlayerSnapshot,
  Queue,
  QueueItem,
  Track
} from "../../shared/playback";
import { ENGINE_DEFAULT_DEVICE_NAME, engineCanBecomeReady, type EnginePlayerAction, type EnginePlayerState, type EngineTrack } from "../../shared/engine";
import type { EngineControlResult } from "../engine/types";
import type { ConnectStatus } from "../../shared/store/schema";
import {
  albumTrackItem,
  browseResult,
  collectPages,
  MAX_PAGES,
  playlistEntryItem,
  savedTrackItem,
  CONNECT_AUDIO_QUALITY,
  ENGINE_AUDIO_QUALITY,
  describeError,
  estimateProgress,
  getSpotifyAccount,
  isContextUri,
  isSpotifyApiError,
  likedSongsItem,
  mapDevice,
  mapPlaybackState,
  mapQueue,
  mapSearch,
  playlistItem,
  albumItem,
  artistItem,
  progressDrifted,
  queuesEqual,
  recentlyPlayedItems,
  section,
  toApiRepeat,
  trackItem,
  uriKind,
  type ConnectPlaybackFields,
  type SpotifyAccount
} from "../spotify-api";
import type { ApiDevice } from "../spotify-api/types";

/** Poll intervals for GET /me/player. */
export const POLL_PLAYING_MS = 1000;
export const POLL_PAUSED_MS = 5000;
/** Another device is playing and no window shows live progress: a slower poll is enough for history and scrobbles. */
export const POLL_BACKGROUND_MS = 4000;
/** After this many failed polls in a row (network / Spotify down) the "offline" issue is published. */
export const OFFLINE_AFTER_FAILURES = 2;
/** How long a command failure message stays in the connect status. */
const COMMAND_NOTICE_MS = 6000;
export const POLL_IDLE_MAX_MS = 30_000;
/** How often the queue is refreshed while playing (it is always refreshed on track changes). */
const QUEUE_REFRESH_MS = 30_000;
const QUEUE_REFRESH_WATCHED_MS = 5_000;
/**
 * While playing, a fresh progress sample is republished at least this often even without drift, so
 * consumers that only react to store events (scrobbling, taskbar, exports) keep advancing.
 */
const PROGRESS_REPUBLISH_MS = 5_000;
/** Poll delay after a command, and after a poll response was discarded because a command overtook it. */
const COMMAND_CONFIRM_POLL_MS = 300;
/** Resume on launch is only attempted this soon after the app starts. */
const RESTORE_WINDOW_MS = 120_000;
/** How long to wait for the official app to register as a Connect device after launching it. */
const APP_LAUNCH_WAIT_MS = 30_000;
const APP_LAUNCH_POLL_MS = 2_000;
/** How long a command or resume-on-launch waits for the built-in engine to register before giving up on it. */
export const ENGINE_READY_WAIT_MS = 15_000;
/**
 * ENGINE: while the built-in engine is the active device its player_state_changed events give instant state, so the
 * Web API is only polled this often (likes, devices, context, the full queue).
 */
export const POLL_ENGINE_MS = 5_000;
/** ENGINE: while the engine is ready, check this often that Spotify still lists it in /me/player/devices. */
export const ENGINE_DEVICE_CHECK_MS = 60_000;
/** ENGINE: /me/player/devices must miss the engine this many times in a row before it is recreated (lists can be incomplete). */
export const ENGINE_MISSES_BEFORE_RECOVER = 2;
/** ENGINE: gap between the device-list checks after the computer woke up. */
const RESUME_CHECK_GAP_MS = 3_000;
/** ENGINE: the engine's volume is saved (engine.volume) this long after the last change. */
const ENGINE_VOLUME_SAVE_MS = 1_000;

/** Idle backoff: 5s, 10s, 20s, then 30s. */
export function idleDelay(idleStreak: number): number {
  return Math.min(POLL_IDLE_MAX_MS, POLL_PAUSED_MS * 2 ** Math.max(0, Math.min(3, idleStreak - 1)));
}

/**
 * ENGINE: picks the device to activate: the preferred one (the last device the user picked), then an active one,
 * then the built-in engine (engineId, when engine.autoActivate allows it), then a computer, then anything controllable.
 */
export function pickDevice(devices: PlaybackDevice[], preferredId: string | null | undefined, engineId?: string | null): PlaybackDevice | null {
  const usable = devices.filter(device => !device.restricted);
  return (
    usable.find(device => device.id === preferredId) ??
    usable.find(device => device.active) ??
    (engineId ? usable.find(device => device.id === engineId) : undefined) ??
    usable.find(device => device.type.toLowerCase() === "computer") ??
    usable[0] ??
    null
  );
}

/** Items per Web API page when collecting the library. */
const PAGE_SIZE = 50;

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/** Resume on launch is attempted once per app run, by the first Connect provider. */
let sessionRestoreClaimed = false;

type RestoreRequest = { trackUri: string; contextUri?: string; positionMs: number; paused: boolean; expiresAt: number };

type Sample = { trackUri: string; progressMs: number; progressUpdatedAt: number; state: PlaybackState; durationMs: number };

/**
 * The playback provider: controls Spotify Connect devices through the Spotify Web API. The default device is
 * Spotlight's built-in engine (src/main/engine, context.engine); the user can pick any other Connect device
 * (e.g. the official app for lossless) in the device picker.
 *
 * ENGINE parts (owned by the engine agent): pickDevice, engineDeviceId, withEngineFlag, ensureDevice,
 * startupDeviceCheck, onEngineReady/onEngineNotReady and the engine branch of listDevices.
 *
 * - Polls GET /me/player: every 1s while playing, 5s while paused, 5s..30s backoff while nothing plays.
 * - Progress is interpolated locally between polls; a new progress value is only published when the track or
 *   state changes or the sample drifts more than 1.5s from the estimate, so consumers' own interpolation stays smooth.
 * - The queue (GET /me/player/queue) is fetched on track changes and every 30s while playing (5s when watched).
 * - Liked status comes from GET /me/library/contains (the per-type /me/tracks/contains was removed in February 2026).
 * - When no device is active, commands transfer playback to the preferred device (connect.autoTransfer) and,
 *   when there is no device at all, launch the official app (spotify: URI) and transfer once it appears.
 */
export default class ConnectProvider extends BasePlaybackProvider {
  public readonly id = "connect" as const;

  private readonly account: SpotifyAccount;
  private running = false;
  private pollTimer: NodeJS.Timeout | null = null;
  private polling: Promise<void> | null = null;
  private pollDueAt = 0;
  /** A poll timer fired while another poll was in flight; poll again as soon as it finishes. */
  private pollRequested = false;
  /** Incremented when a command starts and when it finishes; poll responses that straddle a change are stale. */
  private commandGeneration = 0;
  private pendingRestore: RestoreRequest | null = null;
  private idleStreak = 0;
  private errorStreak = 0;
  private rateLimitedUntil = 0;
  private startupDeviceCheckDone = false;
  /** Why the command that is running (or just ran) failed, for executeChecked(). */
  private lastFailure: string | null = null;
  /** Consecutive polls that failed because Spotify could not be reached (NETWORK / 5xx). */
  private networkFailures = 0;
  /** A window (main, Small Display ...) is visible and shows live progress; see setPollingVisibility(). */
  private pollingVisible = true;
  /** The last command failure shown as the connect status message, until it expires. */
  private commandNotice: { message: string; until: number } | null = null;
  private commandNoticeTimer: NodeJS.Timeout | null = null;
  /** When the computer last woke up (engine "resumed"): an engine state older than this is not proof that it is alive. */
  private resumedAt = 0;
  private engineResumeCheck: Promise<void> | null = null;

  private fields: ConnectPlaybackFields | null = null;
  private sample: Sample | null = null;
  private track: Track | null = null;
  private volume = 50;
  private muted = false;
  private volumeBeforeMute: number | null = null;
  private queue: Queue | null = null;
  private queueFetchedAt = 0;
  private queueTrackUri = "";
  private queueWatched = false;
  private likedCache: { uri: string; liked: boolean } | null = null;
  private ensuringDevice: Promise<string | null> | null = null;
  /** ENGINE: when the last player_state_changed from the engine was applied (polls that started earlier are stale). */
  private engineStateAt = 0;
  /**
   * The active device according to the latest successful Web API poll (null id = nothing active) and when it was
   * sampled. The Web API is the source of truth for WHERE playback is; the SDK only knows about its own player.
   */
  private polledDevice: { id: string | null; at: number } | null = null;
  private engineDeviceCheckedAt = 0;
  /** ENGINE: consecutive device lists without the engine (engineMissId = the engine device id they were counted for). */
  private engineMisses = 0;
  private engineMissId: string | null = null;
  private engineVolumeTimer: NodeJS.Timeout | null = null;
  private pendingEngineVolume: number | null = null;
  private activatingEngine: Promise<void> | null = null;

  private readonly onSignedIn = () => {
    if (!this.running) return;
    this.startupDeviceCheckDone = false;
    this.schedulePoll(0);
  };

  /**
   * Every account status change. A cancelled or failed re-sign-in goes back to "signedIn" without a "signedIn" event,
   * and polls ran empty while the status was "signingIn" without a usable token: start polling again.
   */
  private readonly onAccountStatus = (status: ConnectStatus) => {
    if (!this.running || status.state !== "signedIn" || this.polling || this.pollTimer) return;
    this.schedulePoll(0);
  };

  private readonly onSignedOut = () => {
    if (!this.running) return;
    this.clearPoll();
    this.resetLocalState();
    this.emitSnapshot({ track: null, state: PlaybackState.Unknown, progressMs: 0, queue: null, context: null, device: null });
  };

  /**
   * ENGINE: the engine registered; refresh the device and state soon (it may be the active device already) and,
   * when nothing plays anywhere, make it the active device (engine.autoActivate).
   */
  private readonly onEngineReady = () => {
    if (!this.running || !this.sessionUsable()) return;
    this.engineDeviceCheckedAt = Date.now();
    this.schedulePoll(COMMAND_CONFIRM_POLL_MS);
    void this.activateEngineIfIdle();
  };

  /** ENGINE: the engine went offline; the next poll shows where playback is now. */
  private readonly onEngineNotReady = () => {
    if (this.running && this.sessionUsable()) this.schedulePoll(COMMAND_CONFIRM_POLL_MS);
  };

  /**
   * ENGINE: the computer woke up. Playback state and the device list from before sleep are stale: check at once that
   * Spotify still lists the engine (twice, a few seconds apart), and recreate it when it does not.
   */
  private readonly onEngineResumed = () => {
    if (!this.running || !this.sessionUsable()) return;
    this.resumedAt = Date.now();
    this.schedulePoll(0);
    this.engineResumeCheck ??= this.checkEngineAfterResume().finally(() => (this.engineResumeCheck = null));
  };

  /** ENGINE: player_state_changed. null = playback left the engine: poll to see where it went. */
  private readonly onEnginePlayerState = (state: EnginePlayerState | null) => {
    if (!this.running || !this.sessionUsable()) return;
    if (state) this.applyEngineState(state);
    else this.schedulePoll(COMMAND_CONFIRM_POLL_MS);
  };

  constructor(context: PlaybackProviderContext, account?: SpotifyAccount) {
    super(context);
    this.account = account ?? getSpotifyAccount({ store: context.store, memoryStore: context.memoryStore });
  }

  public async start(): Promise<void> {
    this.running = true;
    this.account.on("signedIn", this.onSignedIn);
    this.account.on("signedOut", this.onSignedOut);
    this.account.on("status", this.onAccountStatus);
    this.context.engine?.on("ready", this.onEngineReady);
    this.context.engine?.on("resumed", this.onEngineResumed);
    this.context.engine?.on("notReady", this.onEngineNotReady);
    this.context.engine?.on("playerState", this.onEnginePlayerState);
    this.emitSnapshot({ audioQuality: CONNECT_AUDIO_QUALITY });
    this.pendingRestore = this.claimSessionRestore();
    if (this.account.isSignedIn()) this.schedulePoll(0);
    else if (this.account.hasSession()) void this.account.restore();
    else log.info("Connect: not signed in to Spotify. Sign in from the setup screen or Settings.");
  }

  public async stop(): Promise<void> {
    this.running = false;
    this.pendingRestore = null;
    this.clearPoll();
    this.account.off("signedIn", this.onSignedIn);
    this.account.off("signedOut", this.onSignedOut);
    this.account.off("status", this.onAccountStatus);
    this.context.engine?.off("ready", this.onEngineReady);
    this.context.engine?.off("resumed", this.onEngineResumed);
    this.context.engine?.off("notReady", this.onEngineNotReady);
    this.context.engine?.off("playerState", this.onEnginePlayerState);
    this.flushEngineVolume();
    if (this.commandNoticeTimer) clearTimeout(this.commandNoticeTimer);
    this.commandNoticeTimer = null;
    this.commandNotice = null;
    this.account.setIssue(undefined);
    await this.polling?.catch((): undefined => undefined);
    this.resetLocalState();
  }

  /** Raise the queue refresh rate while a queue view (Small Display Up Next) is open. */
  public setQueueWatched(watched: boolean): void {
    this.queueWatched = watched;
    if (watched && this.running) void this.refreshQueue(true);
  }

  /**
   * A window that shows live playback progress (main window, Small Display, mini-player) is visible or not. While none
   * is, polling slows down when another device plays (see nextDelay). Defaults to visible.
   */
  public setPollingVisibility(visible: boolean): void {
    if (this.pollingVisible === visible) return;
    this.pollingVisible = visible;
    if (visible && this.running) this.schedulePoll(0);
  }

  // ---------------------------------------------------------------- polling

  /** The session can be used for Web API calls: signed in, or signing in again on top of a working token. */
  private sessionUsable(): boolean {
    const account = this.account as Partial<Pick<SpotifyAccount, "hasUsableSession">> & SpotifyAccount;
    return typeof account.hasUsableSession === "function" ? account.hasUsableSession() : this.account.isSignedIn();
  }

  /** When Spotify's rate limit window ends (epoch ms): the larger of this provider's and the shared client's. */
  private rateLimitEnd(): number {
    return Math.max(this.rateLimitedUntil, (this.account as { rateLimitedUntil?: number }).rateLimitedUntil ?? 0);
  }

  private clearPoll(): void {
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.pollTimer = null;
    this.pollDueAt = 0;
  }

  /**
   * Schedules the next poll. A sooner pending poll wins over a later one (e.g. the confirmation poll after a
   * command is not pushed back by a finishing poll), unless it falls inside a rate-limit window.
   */
  private schedulePoll(delay: number): void {
    if (!this.running) return;
    const now = Date.now();
    const limitEnd = this.rateLimitEnd();
    const wait = Math.max(delay, limitEnd - now, 0);
    const dueAt = now + wait;
    if (this.pollTimer && this.pollDueAt <= dueAt && this.pollDueAt >= limitEnd) return;
    this.clearPoll();
    this.pollDueAt = dueAt;
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      this.pollDueAt = 0;
      // Never run two polls at once: their responses could be applied out of order.
      if (this.polling) {
        this.pollRequested = true;
        return;
      }
      this.polling = this.poll().finally(() => (this.polling = null));
    }, wait);
  }

  private nextDelay(): number {
    if (!this.fields?.track) return idleDelay(this.idleStreak);
    if (this.fields.state !== PlaybackState.Playing) return POLL_PAUSED_MS;
    // The engine reports track changes, pauses and seeks itself.
    if (this.engineActiveId()) return POLL_ENGINE_MS;
    // Another device plays: 1 s while a window shows live progress, slower otherwise.
    const interval = this.pollingVisible ? POLL_PLAYING_MS : POLL_BACKGROUND_MS;
    // Poll right after the track should end so the next track shows up promptly.
    const remaining = (this.fields.track.durationMs || 0) - estimateProgress(this.sampleFor(this.fields), Date.now());
    return remaining > 0 && remaining < interval ? remaining + 250 : interval;
  }

  private async poll(): Promise<void> {
    if (!this.running) return;
    if (!this.sessionUsable()) return; // resumed by the signedIn / status events
    const startedAt = Date.now();
    const generation = this.commandGeneration;
    let stale = false;
    try {
      const api = await this.account.api.getPlaybackState();
      if (!this.running) return;
      if (generation !== this.commandGeneration) {
        // A command was issued while this request was in flight: the response may predate it and would
        // undo the optimistic state (pause, seek, volume, mute). Drop it and poll again shortly.
        stale = true;
        return;
      }
      const sampledAt = Date.now();
      this.errorStreak = 0;
      this.networkFailures = 0;
      const fields = mapPlaybackState(api, sampledAt, sampledAt - startedAt);
      if (this.engineStateAt > startedAt && this.engineActiveId() && fields.device?.id === this.engineActiveId()) {
        // The engine reported newer state while this request was in flight; it is authoritative for its own playback.
        this.idleStreak = 0;
        this.clearIssue();
        this.pendingRestore = null;
        await this.checkEngineListed();
        if (this.fields?.track) await this.afterPoll(this.fields.track);
        return;
      }
      if (!api || !fields.track) {
        this.idleStreak++;
        if (!api) this.account.setIssue("noActiveDevice", "Nothing is playing on your Spotify devices. Press play or pick a device.");
      } else {
        this.idleStreak = 0;
        this.clearIssue();
      }
      this.polledDevice = { id: fields.device?.active === false ? null : (fields.device?.id ?? null), at: sampledAt };
      this.apply(fields);
      // Spotify already has something loaded (playing or paused): it resumes that itself.
      if (fields.track) this.pendingRestore = null;
      if (!api && !this.startupDeviceCheckDone) {
        this.startupDeviceCheckDone = true;
        void this.startupDeviceCheck().then(() => this.restoreSession());
      }
      await this.checkEngineListed();
      if (fields.track) await this.afterPoll(fields.track);
    } catch (error) {
      this.handleError(error, "poll");
      this.errorStreak++;
      if (isSpotifyApiError(error, "NETWORK") || isSpotifyApiError(error, "SERVER_ERROR")) {
        // One failed poll can be a blip; two in a row means Spotify cannot be reached.
        if (++this.networkFailures >= OFFLINE_AFTER_FAILURES) this.account.setIssue("offline", describeError(error));
      }
    } finally {
      if (this.running && this.sessionUsable()) {
        const requested = this.pollRequested || stale;
        this.pollRequested = false;
        this.schedulePoll(requested ? COMMAND_CONFIRM_POLL_MS : this.errorStreak ? idleDelay(this.errorStreak) : this.nextDelay());
      }
    }
  }

  private async afterPoll(track: Track): Promise<void> {
    if (track.uri !== this.queueTrackUri) {
      if (Date.now() < this.rateLimitEnd()) return; // retried once the rate limit has passed
      // Remember the attempt even if it fails, so a failing queue endpoint is retried on the normal
      // interval instead of on every poll.
      this.queueTrackUri = track.uri;
      await Promise.all([this.refreshLiked(track), this.refreshQueue(true)]);
    } else if (this.fields?.state === PlaybackState.Playing || this.queueWatched) {
      await this.refreshQueue(false);
    }
  }

  private sampleFor(fields: ConnectPlaybackFields): Sample {
    return (
      this.sample ?? {
        trackUri: fields.track?.uri ?? "",
        progressMs: fields.progressMs,
        progressUpdatedAt: fields.progressUpdatedAt,
        state: fields.state,
        durationMs: fields.track?.durationMs ?? 0
      }
    );
  }

  /** Publishes only what changed since the last poll. */
  private apply(fields: ConnectPlaybackFields): void {
    const previous = this.fields;
    const partial: Partial<PlayerSnapshot> = {};
    const trackChanged = (previous?.track?.uri ?? "") !== (fields.track?.uri ?? "") || (!previous && !!fields.track);

    if (trackChanged || (fields.track && this.track && fields.track.title !== this.track.title)) {
      const liked = fields.track && this.likedCache?.uri === fields.track.uri ? this.likedCache.liked : null;
      this.track = fields.track ? { ...fields.track, liked } : null;
      partial.track = this.track;
    }
    if (!previous || previous.state !== fields.state) partial.state = fields.state;
    if (!previous || previous.shuffle !== fields.shuffle) partial.shuffle = fields.shuffle;
    if (!previous || previous.repeat !== fields.repeat) partial.repeat = fields.repeat;
    if (!previous || (previous.context?.uri ?? "") !== (fields.context?.uri ?? "")) partial.context = fields.context;
    if (!previous || !sameDevice(previous.device, fields.device)) {
      partial.device = this.withEngineFlag(fields.device);
      partial.audioQuality = partial.device?.isEngine ? ENGINE_AUDIO_QUALITY : CONNECT_AUDIO_QUALITY;
    }

    if (typeof fields.volume === "number" && fields.volume !== this.volume) {
      this.volume = fields.volume;
      partial.volume = fields.volume;
    }
    // ENGINE: remember the engine's volume (also when changed from another Spotify app) for the next player.
    const engineId = this.context.engine?.deviceId;
    if (engineId && fields.device?.id === engineId && typeof fields.volume === "number") this.saveEngineVolume(fields.volume);
    const muted = this.volumeBeforeMute !== null && this.volume === 0;
    if (muted !== this.muted) {
      this.muted = muted;
      partial.muted = muted;
    }
    if (this.volume > 0) this.volumeBeforeMute = null;

    // Progress: only publish when the local estimate is off, so consumers interpolate smoothly between polls.
    const now = fields.progressUpdatedAt;
    const estimate = this.sample && !trackChanged ? estimateProgress(this.sample, now) : null;
    const republish = fields.state === PlaybackState.Playing && !!this.sample && now - this.sample.progressUpdatedAt >= PROGRESS_REPUBLISH_MS;
    if (estimate === null || partial.state !== undefined || republish || progressDrifted(estimate, fields.progressMs)) {
      this.sample = {
        trackUri: fields.track?.uri ?? "",
        progressMs: fields.progressMs,
        progressUpdatedAt: now,
        state: fields.state,
        durationMs: fields.track?.durationMs ?? 0
      };
      partial.progressMs = fields.progressMs;
      partial.progressUpdatedAt = now;
    } else if (this.sample) {
      this.sample.state = fields.state;
    }

    if (!fields.track && this.queue) {
      this.queue = null;
      this.queueTrackUri = "";
      partial.queue = null;
    }

    this.fields = fields;
    if (Object.keys(partial).length) this.emitSnapshot(partial);
  }

  private async refreshLiked(track: Track): Promise<void> {
    if (!/^spotify:(track|episode):/.test(track.uri)) return;
    try {
      const [liked] = await this.account.api.libraryContains([track.uri]);
      if (typeof liked !== "boolean") return;
      this.likedCache = { uri: track.uri, liked };
      this.setLiked(track.uri, liked);
    } catch (error) {
      log.debug("Connect: liked status unavailable", error instanceof Error ? error.message : error);
    }
  }

  private setLiked(uri: string, liked: boolean): void {
    if (!this.track || this.track.uri !== uri || this.track.liked === liked) return;
    this.track = { ...this.track, liked };
    this.emitSnapshot({ track: this.track });
  }

  private async refreshQueue(force: boolean): Promise<void> {
    const now = Date.now();
    if (!force && now - this.queueFetchedAt < (this.queueWatched ? QUEUE_REFRESH_WATCHED_MS : QUEUE_REFRESH_MS)) return;
    if (now < this.rateLimitEnd()) return;
    this.queueFetchedAt = now;
    try {
      const queue = mapQueue(await this.account.api.getQueue());
      if (!this.running) return;
      this.queueTrackUri = this.fields?.track?.uri ?? "";
      // ENGINE: keep the queue built from the SDK's next_tracks when the Web API has none (yet).
      if (!queue && this.queue && this.engineActiveId()) return;
      if (queuesEqual(queue, this.queue)) return;
      this.queue = queue;
      this.emitSnapshot({ queue });
    } catch (error) {
      this.handleError(error, "queue");
    }
  }

  // ---------------------------------------------------------------- devices

  // ---------------------------------------------------------------- ENGINE helpers

  /** ENGINE: the built-in engine's device id when it is ready and allowed to be picked automatically. */
  private engineDeviceId(): string | null {
    const engine = this.context.engine;
    return engine && engine.enabled && engine.autoActivate ? engine.deviceId : null;
  }

  /**
   * ENGINE: the engine's device id while the engine is the ACTIVE device, otherwise null. Commands then go to the SDK
   * directly; in every other case they go to the Web API for the active device.
   *
   * The engine counts as active only when (1) the SDK reports a player state, (2) the latest state the provider
   * applied names the engine as the device (no device known = not active), and (3) no Web API poll sampled after
   * the engine's last state says another device (or none) is active. An idle engine keeps its last SDK state after
   * playback moves to e.g. the official app; sending pause/resume to it then did nothing / started its old track.
   */
  private engineActiveId(): string | null {
    const engine = this.context.engine;
    const id = engine?.deviceId;
    if (!engine || !id || !engine.playerState) return null;
    if (this.fields?.device?.id !== id) return null;
    const polled = this.polledDevice;
    if (polled && polled.id !== id && polled.at >= this.engineStateAt) return null;
    return id;
  }

  /**
   * ENGINE: runs an SDK call when the engine is the active device. "ok" = done. "unavailable" (engine not active or
   * not ready) and "failed" (the SDK said no): use the Web API. "timeout": the SDK did not answer, the call may still
   * have happened, so non-idempotent commands (next, previous) must not be sent again; poll instead.
   */
  private async engineControl(action: EnginePlayerAction, value?: number): Promise<"ok" | "unavailable" | "failed" | "timeout"> {
    if (!this.engineActiveId()) return "unavailable";
    try {
      const result: EngineControlResult | undefined = await this.context.engine?.control(action, value);
      return result === true ? "ok" : result === "timeout" ? "timeout" : "failed";
    } catch {
      return "failed";
    }
  }

  /**
   * ENGINE: applies a player_state_changed from the engine like a poll result (instant track, position, pause,
   * shuffle, repeat), and builds Up Next from the SDK's next_tracks until the Web API queue arrives.
   */
  private applyEngineState(state: EnginePlayerState): void {
    const engine = this.context.engine;
    const id = engine?.deviceId;
    if (!engine || !id) return;
    // A paused state from an engine that the Web API says is not the active device is stale (the SDK keeps its last
    // track after playback moves elsewhere): it must not claim the device. A playing engine is always active.
    const polled = this.polledDevice;
    if (state.paused && polled && polled.id && polled.id !== id) {
      this.schedulePoll(COMMAND_CONFIRM_POLL_MS);
      return;
    }
    const now = Date.now();
    this.engineStateAt = now;
    this.polledDevice = { id, at: now };
    const track = state.track ? engineTrackToTrack(state.track, state.durationMs) : null;
    const duration = track?.durationMs || state.durationMs;
    const elapsed = !state.paused && state.timestamp > 0 ? Math.max(0, Math.min(2_000, now - state.timestamp)) : 0;
    const previousDevice = this.fields?.device;
    const device: PlaybackDevice =
      previousDevice && previousDevice.id === id
        ? { ...previousDevice, active: true }
        : { id, name: engine.status.deviceName || ENGINE_DEFAULT_DEVICE_NAME, type: "Computer", active: true, volume: this.volume, restricted: false };
    this.apply({
      track,
      state: !track ? PlaybackState.Unknown : state.paused ? PlaybackState.Paused : PlaybackState.Playing,
      progressMs: Math.max(0, Math.min(duration || Number.MAX_SAFE_INTEGER, state.positionMs + elapsed)),
      progressUpdatedAt: now,
      shuffle: state.shuffle,
      repeat: state.repeatMode === 2 ? RepeatMode.Track : state.repeatMode === 1 ? RepeatMode.Context : RepeatMode.Off,
      context: state.contextUri ? { uri: state.contextUri } : null,
      device
    });
    this.idleStreak = 0;
    this.clearIssue();
    this.pendingRestore = null;
    if (track && track.uri !== this.queueTrackUri) {
      const queue = engineQueue(track, state.nextTracks, this.queue);
      if (!queuesEqual(queue, this.queue)) {
        this.queue = queue;
        this.emitSnapshot({ queue });
      }
      // Liked status and the full queue (the SDK only knows the next couple of tracks).
      void this.afterPoll(track).catch((error: unknown) => this.handleError(error, "queue"));
    }
    this.schedulePoll(this.nextDelay());
  }

  /** ENGINE: recreate the engine's player when Spotify no longer lists its device (checked once a minute). */
  private async checkEngineListed(listed?: PlaybackDevice[], force = false): Promise<void> {
    const engine = this.context.engine;
    const id = engine?.deviceId;
    if (!engine || !id) return;
    if (!listed && !force && Date.now() - this.engineDeviceCheckedAt < ENGINE_DEVICE_CHECK_MS) return;
    this.engineDeviceCheckedAt = Date.now();
    let devices = listed;
    if (!devices) {
      try {
        devices = (await this.account.api.getDevices()).map(mapDevice).filter((device): device is PlaybackDevice => !!device);
      } catch (error) {
        this.handleError(error, "devices");
        return;
      }
    }
    if (engine.deviceId !== id) return;
    if (this.engineMissId !== id || devices.some(device => device.id === id)) {
      this.engineMissId = id;
      this.engineMisses = 0;
      if (devices.some(device => device.id === id)) return;
    }
    // While the SDK is playing, the device is plainly connected: an incomplete list must not cut the song. After the
    // computer slept, a "playing" state that is older than the wake-up proves nothing (the SDK may be disconnected).
    const stateIsFresh = this.resumedAt === 0 || this.engineStateAt > this.resumedAt;
    if (engine.playerState && !engine.playerState.paused && stateIsFresh) {
      this.engineMisses = 0;
      return;
    }
    if (++this.engineMisses < ENGINE_MISSES_BEFORE_RECOVER) return;
    this.engineMisses = 0;
    engine.recover("not listed in /me/player/devices");
  }

  /** ENGINE: after waking up, two device-list checks a few seconds apart; two misses recreate the engine. */
  private async checkEngineAfterResume(): Promise<void> {
    for (let attempt = 0; attempt < ENGINE_MISSES_BEFORE_RECOVER; attempt++) {
      if (!this.running || !this.context.engine?.deviceId) return;
      if (attempt > 0) await sleep(RESUME_CHECK_GAP_MS);
      await this.checkEngineListed(undefined, true);
      // Listed (misses reset), recreated, or the list could not be fetched: nothing more to do. One miss: look again.
      if (this.engineMisses === 0) return;
    }
  }

  /** ENGINE: saves the engine's volume 0-100 as engine.volume (debounced); the next SDK player starts at it. */
  private saveEngineVolume(volume: number): void {
    if (!Number.isFinite(volume)) return;
    this.pendingEngineVolume = Math.max(0, Math.min(100, Math.round(volume)));
    if (this.engineVolumeTimer) return;
    this.engineVolumeTimer = setTimeout(() => this.flushEngineVolume(), ENGINE_VOLUME_SAVE_MS);
  }

  private flushEngineVolume(): void {
    if (this.engineVolumeTimer) clearTimeout(this.engineVolumeTimer);
    this.engineVolumeTimer = null;
    const volume = this.pendingEngineVolume;
    this.pendingEngineVolume = null;
    if (volume === null || this.context.store.get("engine.volume") === volume) return;
    try {
      this.context.store.set("engine.volume", volume);
    } catch (error) {
      log.warn("Connect: could not save the built-in player's volume", error instanceof Error ? error.message : error);
    }
  }

  /** ENGINE: the engine is turned on and can register without the user doing something first. */
  private engineCanRun(): boolean {
    const engine = this.context.engine;
    return !!engine && engine.enabled && engineCanBecomeReady(engine.status);
  }

  /**
   * ENGINE: when nothing is active on any device (engine.autoActivate, connect.autoTransfer), make the engine the
   * active device without starting playback (PUT /me/player, play=false), like the official app does when it
   * starts. A preferred device the user picked that is available is left to startupDeviceCheck.
   */
  private activateEngineIfIdle(): Promise<void> {
    if (this.activatingEngine) return this.activatingEngine;
    this.activatingEngine = (async () => {
      const id = this.engineDeviceId();
      if (!id || !this.running || !this.sessionUsable() || this.context.store.get("connect.autoTransfer") === false) return;
      try {
        if (await this.account.api.getPlaybackState()) return; // something is active (playing or paused) somewhere
        const preferred = this.context.store.get("connect.preferredDeviceId");
        if (preferred && preferred !== id) {
          const devices = (await this.account.api.getDevices()).map(mapDevice).filter((device): device is PlaybackDevice => !!device);
          if (devices.some(device => device.id === preferred && !device.restricted)) return;
        }
        if (!this.running || this.engineDeviceId() !== id) return;
        await this.account.api.transferPlayback(id, false);
        log.info("Connect: activated the built-in engine");
        this.schedulePoll(COMMAND_CONFIRM_POLL_MS);
      } catch (error) {
        this.handleError(error, "activateEngine");
      }
    })().finally(() => (this.activatingEngine = null));
    return this.activatingEngine;
  }

  /** ENGINE: marks the built-in engine's device so the UI can show it as "This computer". */
  private withEngineFlag(device: PlaybackDevice | null | undefined): PlaybackDevice | null {
    if (!device) return device ?? null;
    const engineId = this.context.engine?.deviceId;
    return engineId && device.id === engineId ? { ...device, isEngine: true } : device;
  }

  /**
   * ENGINE: on start, when nothing is playing anywhere: transfer to the preferred device (connect.autoTransfer),
   * otherwise activate the built-in engine (activateEngineIfIdle; also runs when the engine registers later), or
   * launch the official app when configured to and there is no device (and no engine) at all.
   */
  private async startupDeviceCheck(): Promise<void> {
    const { store } = this.context;
    const autoTransfer = store.get("connect.autoTransfer") !== false;
    // The official app is the fallback whenever the engine cannot run (off, no Widevine, Free account, needs consent).
    const launch = store.get("connect.launchOfficialApp") === true && !this.engineCanRun();
    if (!autoTransfer && !launch) return;
    try {
      const devices = (await this.account.api.getDevices()).map(mapDevice).filter((device): device is PlaybackDevice => !!device);
      const preferred = store.get("connect.preferredDeviceId");
      const device = pickDevice(devices, preferred);
      // With the engine on, only an explicitly preferred device is woken here; otherwise the engine is activated.
      await this.checkEngineListed(devices);
      if (this.engineCanRun() && !(device && (device.active || device.id === preferred))) {
        await this.activateEngineIfIdle();
        return;
      }
      if (device && autoTransfer) {
        if (!device.active) await this.account.api.transferPlayback(device.id, false);
        this.schedulePoll(500);
      } else if (!device && launch) {
        const id = await this.ensureDevice(true);
        if (id) this.schedulePoll(500);
      }
    } catch (error) {
      this.handleError(error, "devices");
    }
  }

  /**
   * ENGINE: returns a device id to play on: an existing usable device (preferred, active, then the built-in engine),
   * the engine once it registers, or (launchApp, only when the engine cannot run) the official app after starting it.
   * Concurrent callers share one attempt.
   */
  private ensureDevice(launchApp: boolean): Promise<string | null> {
    if (this.ensuringDevice) return this.ensuringDevice;
    this.ensuringDevice = (async () => {
      const preferred = this.context.store.get("connect.preferredDeviceId");
      const find = async () =>
        pickDevice(
          (await this.account.api.getDevices()).map(mapDevice).filter((d): d is PlaybackDevice => !!d),
          preferred,
          this.engineDeviceId()
        );
      const existing = await find();
      if (existing && (existing.id === preferred || existing.active || existing.id === this.engineDeviceId())) return existing.id;
      // The engine is the default device: give it a moment to register (whenReady returns null at once when it cannot).
      const engine = this.context.engine;
      if (engine?.enabled && engine.autoActivate) {
        // Not registered yet (starting up, or recreating after a problem): tell the UI why nothing happens for a moment.
        const waiting = !engine.deviceId && this.engineCanRun();
        if (waiting) this.account.setIssue("startingPlayer", "Starting the built-in player...");
        const engineId = await engine.whenReady(ENGINE_READY_WAIT_MS);
        if (waiting) this.clearIssue();
        if (engineId && this.running) return engineId;
      }
      if (existing) return existing.id;
      if (!launchApp || this.engineCanRun()) return null;

      log.info("Connect: no Spotify device available, launching the official app");
      this.account.setIssue("launchingApp", "Starting the Spotify app...");
      try {
        await shell.openExternal("spotify:");
      } catch (error) {
        log.warn("Connect: could not launch the Spotify app", error instanceof Error ? error.message : error);
        this.account.setIssue("noActiveDevice", "Could not start the Spotify app. Open it and try again.");
        return null;
      }
      const deadline = Date.now() + APP_LAUNCH_WAIT_MS;
      while (this.running && Date.now() < deadline) {
        await sleep(APP_LAUNCH_POLL_MS);
        const device = await find().catch((): null => null);
        if (device) {
          this.clearIssue();
          return device.id;
        }
      }
      this.account.setIssue("noActiveDevice", "The Spotify app did not appear as a device. Make sure it is signed in to the same account.");
      return null;
    })().finally(() => (this.ensuringDevice = null));
    return this.ensuringDevice;
  }

  // ---------------------------------------------------------------- resume on launch

  /** The saved last track, when "continue where you left off" is on and this is the first Connect start of the run. */
  private claimSessionRestore(): RestoreRequest | null {
    if (sessionRestoreClaimed) return null;
    sessionRestoreClaimed = true;
    const { store } = this.context;
    if (!store.get("playback.continueWhereYouLeftOff")) return null;
    const saved = store.get("state");
    if (!saved || !isSpotifyUri(saved.lastTrackUri) || !/^spotify:(track|episode):/.test(saved.lastTrackUri)) return null;
    return {
      trackUri: saved.lastTrackUri,
      contextUri: isSpotifyUri(saved.lastContextUri) ? saved.lastContextUri : undefined,
      positionMs: Number.isFinite(saved.lastProgressMs) ? Math.max(0, Math.floor(saved.lastProgressMs)) : 0,
      paused: store.get("playback.continueWhereYouLeftOffPaused") === true,
      expiresAt: Date.now() + RESTORE_WINDOW_MS
    };
  }

  /**
   * Resume on launch: when Spotify has nothing loaded on any device (after the startup device check), start the
   * saved track at the saved position on an existing device. Never launches the official app for this.
   */
  private async restoreSession(): Promise<void> {
    const request = this.pendingRestore;
    this.pendingRestore = null;
    if (!request || !this.running || Date.now() > request.expiresAt || !this.sessionUsable()) return;
    try {
      const current = await this.account.api.getPlaybackState();
      if (!this.running || current?.item) return; // something is loaded now (e.g. after the device transfer)
      const deviceId = await this.ensureDevice(false);
      if (!deviceId || !this.running) return;
      this.commandGeneration++;
      await this.account.api.play({ ...playBody(request.trackUri, request.contextUri), position_ms: request.positionMs }, deviceId);
      // The Web API cannot load a track without playing it, so "resume paused" pauses right after starting.
      if (request.paused) await this.account.api.pause(deviceId);
      this.commandGeneration++;
      log.info("Connect: resumed the last session");
    } catch (error) {
      this.handleError(error, "resume");
    }
    this.schedulePoll(COMMAND_CONFIRM_POLL_MS);
  }

  public async listDevices(): Promise<PlaybackDevice[]> {
    if (!this.sessionUsable()) return [];
    try {
      const devices = (await this.account.api.getDevices())
        .map((device: ApiDevice) => this.withEngineFlag(mapDevice(device)))
        .filter((device): device is PlaybackDevice => !!device);
      void this.checkEngineListed(devices);
      return devices;
    } catch (error) {
      this.handleError(error, "devices");
      return [];
    }
  }

  // ---------------------------------------------------------------- commands

  public async execute(command: PlayerCommand): Promise<void> {
    await this.executeChecked(command);
  }

  /**
   * Runs a command like execute() and reports whether it worked. A failure is also published as a status message
   * (see handleError) and described in `message`.
   */
  public async executeChecked(command: PlayerCommand): Promise<CommandResult> {
    this.lastFailure = null;
    const ok = await this.run(command);
    return ok ? { ok: true } : { ok: false, message: this.lastFailure ?? "That did not work. Try again." };
  }

  private async run(command: PlayerCommand): Promise<boolean> {
    if (!this.running) return false;
    if (!this.sessionUsable()) {
      log.info(`Connect: ignoring ${command.type}, not signed in to Spotify`);
      this.lastFailure = "Sign in to Spotify in Settings first.";
      return false;
    }
    const api = this.account.api;
    this.commandGeneration++;
    let ok = true;
    try {
      switch (command.type) {
        // ENGINE: play/pause/skip/seek/volume go to the SDK directly while the engine is the active device.
        case "play":
          if ((await this.engineControl("resume")) !== "ok") await this.withDevice(deviceId => api.play(undefined, deviceId), true);
          this.optimistic({ state: PlaybackState.Playing });
          break;
        case "pause":
          if ((await this.engineControl("pause")) !== "ok") await api.pause();
          this.optimistic({ state: PlaybackState.Paused });
          break;
        case "playPause":
          return this.run({ type: this.fields?.state === PlaybackState.Playing ? "pause" : "play" });
        case "next":
          await this.skip("nextTrack", () => api.next());
          break;
        case "previous":
          await this.skip("previousTrack", () => api.previous());
          break;
        case "seekTo": {
          const duration = this.fields?.track?.durationMs;
          const position = duration ? Math.min(command.positionMs, Math.max(0, duration - 500)) : command.positionMs;
          if ((await this.engineControl("seek", position)) !== "ok") await this.withDevice(() => api.seek(position));
          this.optimisticProgress(position);
          break;
        }
        case "setVolume":
          this.volumeBeforeMute = null;
          await this.sendVolume(command.volume);
          this.optimisticVolume(command.volume, false);
          break;
        case "volumeUp":
        case "volumeDown": {
          // Normally normalised by the PlaybackManager; handled here too so the provider is self-contained.
          const step = command.step ?? 10;
          return this.run({ type: "setVolume", volume: Math.max(0, Math.min(100, this.volume + (command.type === "volumeUp" ? step : -step))) });
        }
        case "mute":
          if (this.muted || this.volume === 0) return true;
          this.volumeBeforeMute = this.volume;
          await this.sendVolume(0);
          this.optimisticVolume(0, true);
          break;
        case "unmute": {
          const restore = this.volumeBeforeMute ?? (this.volume > 0 ? this.volume : 50);
          this.volumeBeforeMute = null;
          await this.sendVolume(restore);
          this.optimisticVolume(restore, false);
          break;
        }
        case "toggleShuffle":
          return this.run({ type: "setShuffle", shuffle: !(this.fields?.shuffle ?? false) });
        case "setShuffle":
          await this.withDevice(() => api.setShuffle(command.shuffle));
          this.optimistic({ shuffle: command.shuffle });
          break;
        case "setRepeat":
          await this.withDevice(() => api.setRepeat(toApiRepeat(command.repeat)));
          this.optimistic({ repeat: command.repeat });
          break;
        case "cycleRepeat": {
          const order = ["off", "context", "track"] as const;
          const current = this.fields?.repeat ?? "off";
          return this.run({ type: "setRepeat", repeat: order[(order.indexOf(current) + 1) % order.length] as PlayerSnapshot["repeat"] });
        }
        case "toggleLike":
          await this.toggleLike();
          return true;
        case "playQueueIndex":
          await this.playQueueIndex(command.index, command.uri);
          break;
        case "playUri":
          await this.withDevice(deviceId => api.play(playBody(command.uri, command.contextUri), deviceId), true);
          this.optimistic({ state: PlaybackState.Playing });
          break;
        case "addToQueue":
          // Spotify can only append to the end of the queue.
          await this.withDevice(() => api.addToQueue(command.uri));
          await this.refreshQueue(true);
          break;
        case "transferToDevice":
          await this.transferTo(command.deviceId, command.play);
          this.context.store.set("connect.preferredDeviceId", command.deviceId);
          this.clearIssue();
          break;
      }
    } catch (error) {
      this.handleError(error, command.type, true);
      ok = false;
    }
    // Also invalidates polls that started while the command was running (Spotify may not have applied it yet).
    this.commandGeneration++;
    this.schedulePoll(COMMAND_CONFIRM_POLL_MS);
    return ok && this.lastFailure === null;
  }

  /**
   * next / previous. While the engine is the active device the SDK does it. Only an explicit "no" from the SDK (or an
   * engine that is not active) falls back to the Web API: after a timeout the skip may already have happened, and
   * sending it again would skip two tracks. Then the next poll shows where playback is.
   */
  private async skip(action: "nextTrack" | "previousTrack", viaApi: () => Promise<void>): Promise<void> {
    const result = await this.engineControl(action);
    if (result === "ok" || result === "timeout") return;
    await this.withDevice(viaApi);
  }

  /** PUT /me/player. When Spotify says the engine's device does not exist, the engine is recreated and the transfer retried once. */
  private async transferTo(deviceId: string, play?: boolean): Promise<void> {
    try {
      await this.account.api.transferPlayback(deviceId, play);
    } catch (error) {
      const retryId = await this.recoverMissingEngine(error, deviceId);
      if (!retryId) throw error;
      await this.account.api.transferPlayback(retryId, play);
    }
  }

  /**
   * ENGINE: Spotify answered 404 for the engine's device id (it dropped the device, e.g. after sleep): recreate the
   * engine and wait for its new id. Returns it, or null when the error is something else or the engine did not come back.
   */
  private async recoverMissingEngine(error: unknown, deviceId: string | undefined): Promise<string | null> {
    const engine = this.context.engine;
    if (!engine || !deviceId || engine.deviceId !== deviceId || !isSpotifyApiError(error, "NOT_FOUND")) return null;
    engine.recover("device not found (404)", true);
    this.account.setIssue("startingPlayer", "Restarting the built-in player...");
    const id = await engine.whenReady(ENGINE_READY_WAIT_MS);
    this.clearIssue();
    return id && this.running ? id : null;
  }

  /**
   * Runs a player call. If Spotify reports no active device, picks one (the built-in engine by default; the
   * official app is launched only when the engine cannot run) when connect.autoTransfer allows it, and retries. canTarget = the call accepts a device_id
   * (play endpoints), otherwise playback is transferred first.
   */
  private async withDevice(run: (deviceId?: string) => Promise<void>, canTarget = false): Promise<void> {
    try {
      await run();
      return;
    } catch (error) {
      if (!isSpotifyApiError(error, "NO_ACTIVE_DEVICE")) throw error;
    }
    if (this.context.store.get("connect.autoTransfer") === false) {
      this.account.setIssue("noActiveDevice", "No active Spotify device. Pick a device or start playback in the Spotify app.");
      this.lastFailure = "No active Spotify device. Pick a device first.";
      return;
    }
    const deviceId = await this.ensureDevice(canTarget);
    if (!deviceId) {
      this.account.setIssue("noActiveDevice", "No Spotify device found. Pick a device, or check the built-in player in Settings.");
      this.lastFailure = "No Spotify device found. Pick a device first.";
      return;
    }
    if (canTarget) {
      try {
        await run(deviceId);
      } catch (error) {
        const retryId = await this.recoverMissingEngine(error, deviceId);
        if (!retryId) throw error;
        await run(retryId);
      }
    } else {
      await this.transferTo(deviceId, false);
      await sleep(500);
      await run();
    }
    this.clearIssue();
  }

  /** Volume 0-100: through the SDK while the engine is active (it reports the change to Spotify), else the Web API. */
  private async sendVolume(volume: number): Promise<void> {
    if ((await this.engineControl("setVolume", volume / 100)) === "ok") {
      this.saveEngineVolume(volume);
      return;
    }
    await this.withDevice(() => this.account.api.setVolume(volume));
  }

  private async toggleLike(): Promise<void> {
    const track = this.track;
    if (!track || !/^spotify:(track|episode):/.test(track.uri)) return;
    let liked = track.liked;
    if (typeof liked !== "boolean") {
      [liked] = await this.account.api.libraryContains([track.uri]);
      if (typeof liked !== "boolean") return;
    }
    if (liked) await this.account.api.removeFromLibrary([track.uri]);
    else await this.account.api.saveToLibrary([track.uri]);
    this.likedCache = { uri: track.uri, liked: !liked };
    this.setLiked(track.uri, !liked);
  }

  /**
   * The Web API cannot jump into the queue directly. Items from the current context are played with an
   * offset into that context (keeps the context); anything else is reached by skipping forward.
   */
  private async playQueueIndex(index: number, uri?: string): Promise<void> {
    const queue = this.queue;
    const item = queue?.items[index];
    if (!queue || !item || (uri && item.uri !== uri) || index === queue.currentIndex) return;
    const contextUri = this.fields?.context?.uri;
    if (contextUri && isContextUri(contextUri) && uriKind(contextUri) !== "artist" && !contextUri.endsWith(":collection")) {
      try {
        await this.account.api.play({ context_uri: contextUri, offset: { uri: item.uri } });
        return;
      } catch (error) {
        if (!isSpotifyApiError(error) || error.status !== 404) throw error;
        // Not part of the context (e.g. a manually queued song): fall through to skipping.
      }
    }
    const skips = index - Math.max(0, queue.currentIndex);
    if (skips <= 0 || skips > 20) {
      await this.account.api.play({ uris: [item.uri] });
      return;
    }
    for (let i = 0; i < skips; i++) {
      // While the engine is the active device the SDK skips (no Web API request per track).
      const result = await this.engineControl("nextTrack");
      if (result === "timeout") return; // may have been applied: look at the player instead of skipping again
      if (result !== "ok") {
        // Do not keep sending skips into a rate limit: stop and say so.
        if (Date.now() < this.rateLimitEnd()) {
          this.account.setIssue("rateLimited", "Spotify asked us to slow down. Try again in a moment.");
          this.lastFailure = "Spotify asked us to slow down. Try again in a moment.";
          return;
        }
        await this.account.api.next();
      }
      if (i < skips - 1) await sleep(150);
    }
  }

  private optimistic(partial: Partial<PlayerSnapshot>): void {
    if (!this.fields) return;
    if (partial.state !== undefined && partial.state !== this.fields.state && this.fields.track) {
      const progress = estimateProgress(this.sampleFor(this.fields), Date.now());
      this.fields = { ...this.fields, state: partial.state, progressMs: progress, progressUpdatedAt: Date.now() };
      this.sample = { ...this.sampleFor(this.fields), progressMs: progress, progressUpdatedAt: Date.now(), state: partial.state };
      partial = { ...partial, progressMs: progress, progressUpdatedAt: this.sample.progressUpdatedAt };
    }
    if (partial.shuffle !== undefined) this.fields = { ...this.fields, shuffle: partial.shuffle };
    if (partial.repeat !== undefined) this.fields = { ...this.fields, repeat: partial.repeat };
    this.emitSnapshot(partial);
  }

  private optimisticProgress(positionMs: number): void {
    if (!this.fields?.track) return;
    const now = Date.now();
    this.fields = { ...this.fields, progressMs: positionMs, progressUpdatedAt: now };
    this.sample = { ...this.sampleFor(this.fields), progressMs: positionMs, progressUpdatedAt: now, state: this.fields.state };
    this.emitSnapshot({ progressMs: positionMs, progressUpdatedAt: now });
  }

  private optimisticVolume(volume: number, muted: boolean): void {
    this.volume = volume;
    this.muted = muted;
    this.emitSnapshot({ volume, muted });
  }

  // ---------------------------------------------------------------- search / browse

  public async search(query: string): Promise<BrowseResult> {
    const trimmed = query.trim().slice(0, 200);
    if (!trimmed) return browseResult("Search", []);
    if (!this.sessionUsable()) return signedOutResult();
    try {
      // Songs, artists, albums, playlists, podcasts and episodes: up to 10 of each (Spotify's search limit).
      return mapSearch(trimmed, await this.account.api.search(trimmed, ["track", "artist", "album", "playlist", "show", "episode"]));
    } catch (error) {
      this.handleError(error, "search");
      return browseResult(describeError(error), []);
    }
  }

  public async browse(page: BrowsePage): Promise<BrowseResult> {
    if (!this.sessionUsable()) return signedOutResult();
    const api = this.account.api;
    const settled = async <T>(promise: Promise<T>): Promise<T | null> => {
      try {
        return await promise;
      } catch (error) {
        this.handleError(error, "browse");
        return null;
      }
    };
    if (page === "home") {
      const [recent, onRepeat, artists, playlists] = await Promise.all([
        settled(api.getRecentlyPlayed(30)),
        settled(api.getTopTracks("short_term", 20)),
        settled(api.getTopArtists("medium_term", 20)),
        settled(api.getMyPlaylists(20))
      ]);
      return browseResult("Home", [
        section("Recently played", recentlyPlayedItems(recent?.items)),
        section("On repeat", (onRepeat?.items ?? []).map(trackItem)),
        section("Your top artists", (artists?.items ?? []).map(artistItem)),
        section("Your playlists", (playlists?.items ?? []).map(playlistItem))
      ]);
    }
    if (page === "explore") {
      // Spotify's browse/new-releases/categories endpoints are not available to new apps (February 2026),
      // so Explore is built from the listener's own top items over longer periods.
      const [recentArtists, sixMonths, allTime] = await Promise.all([
        settled(api.getTopArtists("short_term", 20)),
        settled(api.getTopTracks("medium_term", 30)),
        settled(api.getTopTracks("long_term", 30))
      ]);
      return browseResult("Explore", [
        section("Artists you're into lately", (recentArtists?.items ?? []).map(artistItem)),
        section("Your top songs, last 6 months", (sixMonths?.items ?? []).map(trackItem)),
        section("All-time favourites", (allTime?.items ?? []).map(trackItem))
      ]);
    }
    const [playlists, albums] = await Promise.all([
      settled(collectPages(offset => api.getMyPlaylists(PAGE_SIZE, offset), PAGE_SIZE, MAX_PAGES)),
      settled(collectPages(offset => api.getSavedAlbums(PAGE_SIZE, offset), PAGE_SIZE, MAX_PAGES))
    ]);
    const max = PAGE_SIZE * MAX_PAGES + 1;
    return browseResult("Library", [
      section("Playlists", [likedSongsItem(this.account.userProfile?.id), ...(playlists?.items ?? []).map(playlistItem)], max),
      section(
        "Albums",
        (albums?.items ?? []).map(saved => albumItem(saved?.album)),
        max
      )
    ]);
  }

  public async listPlaylists(): Promise<MediaItem[]> {
    if (!this.sessionUsable()) return [];
    try {
      const api = this.account.api;
      const playlists = await collectPages(offset => api.getMyPlaylists(PAGE_SIZE, offset), PAGE_SIZE, MAX_PAGES);
      return section("Playlists", [likedSongsItem(this.account.userProfile?.id), ...playlists.items.map(playlistItem)], PAGE_SIZE * MAX_PAGES + 1)?.items ?? [];
    } catch (error) {
      this.handleError(error, "playlists");
      return [];
    }
  }

  /** Which of these songs or albums are in the user's library (same order); null when unknown. */
  public async libraryContains(uris: string[]): Promise<boolean[] | null> {
    if (!this.sessionUsable()) return null;
    try {
      const out: boolean[] = [];
      for (let i = 0; i < uris.length; i += 40) out.push(...(await this.account.api.libraryContains(uris.slice(i, i + 40))));
      return out.length === uris.length ? out.map(Boolean) : null;
    } catch (error) {
      log.debug("Connect: library state unavailable", error instanceof Error ? error.message : error);
      return null;
    }
  }

  /** Save or remove a song, episode or album in the library. */
  public async setSaved(uri: string, saved: boolean): Promise<CommandResult> {
    if (!this.sessionUsable()) return { ok: false, message: "Sign in to change your library." };
    try {
      if (saved) await this.account.api.saveToLibrary([uri]);
      else await this.account.api.removeFromLibrary([uri]);
      if (this.track?.uri === uri) {
        this.likedCache = { uri, liked: saved };
        this.setLiked(uri, saved);
      }
      return { ok: true };
    } catch (error) {
      return { ok: false, message: describeError(error) };
    }
  }

  // ---------------------------------------------------------------- album / playlist / artist pages

  /**
   * One page of the contents of an album, playlist, artist (their albums and singles) or Liked Songs, starting at
   * `offset`. Spotify only lets this app list playlists the user owns or collaborates on: for others `message` explains
   * and items is empty (playing the playlist still works). null = signed out or not a context URI.
   */
  public async getContextItems(uri: string, offset = 0): Promise<ContextItemsPage | null> {
    if (!this.sessionUsable() || !isContextUri(uri)) return null;
    const kind = contextKind(uri);
    if (!kind) return null;
    const start = Number.isSafeInteger(offset) && offset > 0 ? offset : 0;
    const id = uri.split(":")[2] ?? "";
    const api = this.account.api;
    const page = (items: MediaItem[], raw: { items?: unknown[] | null; next?: string | null; total?: number | null } | null): ContextItemsPage => {
      const count = raw?.items?.length ?? 0;
      return {
        uri,
        kind,
        items,
        offset: start,
        total: typeof raw?.total === "number" ? raw.total : null,
        nextOffset: raw?.next && count > 0 ? start + count : null
      };
    };
    try {
      switch (kind) {
        case "album": {
          const result = await api.getAlbumTracks(id, CONTEXT_PAGE_SIZE, start);
          return page(
            (result?.items ?? []).map(track => albumTrackItem(track)).filter((item): item is MediaItem => !!item),
            result
          );
        }
        case "playlist": {
          const result = await api.getPlaylistItems(id, CONTEXT_PAGE_SIZE, start);
          return page(
            (result?.items ?? []).map(entry => playlistEntryItem(entry)).filter((item): item is MediaItem => !!item),
            result
          );
        }
        case "artist": {
          const result = await api.getArtistAlbums(id, CONTEXT_PAGE_SIZE, start);
          return page(
            (result?.items ?? []).map(album => albumItem(album)).filter((item): item is MediaItem => !!item),
            result
          );
        }
        case "collection": {
          const result = await api.getSavedTracks(CONTEXT_PAGE_SIZE, start);
          return page(
            (result?.items ?? []).map(entry => savedTrackItem(entry)).filter((item): item is MediaItem => !!item),
            result
          );
        }
      }
    } catch (error) {
      if (isSpotifyApiError(error, "FORBIDDEN") || (kind === "playlist" && isSpotifyApiError(error, "NOT_FOUND"))) {
        const message =
          kind === "playlist"
            ? "Spotify only lets this app list the songs of your own and collaborative playlists. You can still play this one."
            : "Spotify did not allow listing this. You can still play it.";
        return { uri, kind, items: [], offset: start, total: null, nextOffset: null, message };
      }
      this.handleError(error, "context");
      return { uri, kind, items: [], offset: start, total: null, nextOffset: null, message: describeError(error) };
    }
  }

  // ---------------------------------------------------------------- errors

  private handleError(error: unknown, operation: string, command = false): void {
    if (!isSpotifyApiError(error)) {
      log.warn(`Connect: ${operation} failed`, error instanceof Error ? error.message : error);
      if (command) this.failCommand("Something went wrong. Try again.");
      return;
    }
    const issue = issueFor(error.code);
    switch (error.code) {
      case "RATE_LIMITED":
      case "QUOTA_EXCEEDED":
        this.rateLimitedUntil = Date.now() + Math.max(1000, error.retryAfterMs ?? 5000);
        break;
      case "UNAUTHORIZED":
        // The account signs out by itself when the refresh token is rejected.
        break;
    }
    const message = describeError(error);
    if (issue) this.account.setIssue(issue, message);
    if (command) {
      // A command that Spotify could not be asked to run: say so now instead of waiting for the next poll to fail.
      if (error.code === "NETWORK") this.account.setIssue("offline", message);
      else if (!issue) this.showNotice(message);
      this.lastFailure = message;
    }
    const level = error.code === "RESTRICTED" || error.code === "NETWORK" ? "debug" : "warn";
    log[level](`Connect: ${operation} failed (${error.code}${error.reason ? `/${error.reason}` : ""})`, error.message);
  }

  private failCommand(message: string): void {
    this.lastFailure = message;
    this.showNotice(message);
  }

  /** Shows a short message in the connect status (no issue kind); polls keep it until it expires. */
  private showNotice(message: string): void {
    this.commandNotice = { message, until: Date.now() + COMMAND_NOTICE_MS };
    this.account.setIssue(undefined, message);
    if (this.commandNoticeTimer) clearTimeout(this.commandNoticeTimer);
    this.commandNoticeTimer = setTimeout(() => {
      this.commandNoticeTimer = null;
      if (this.commandNotice && Date.now() >= this.commandNotice.until) {
        this.commandNotice = null;
        if (this.running) this.account.setIssue(undefined);
      }
    }, COMMAND_NOTICE_MS + 50);
    this.commandNoticeTimer.unref?.();
  }

  /** Clears the connect issue, but keeps a recent command failure message visible until it expires. */
  private clearIssue(): void {
    const notice = this.commandNotice;
    if (notice && Date.now() < notice.until) this.account.setIssue(undefined, notice.message);
    else {
      this.commandNotice = null;
      this.account.setIssue(undefined);
    }
  }

  private resetLocalState(): void {
    this.fields = null;
    this.sample = null;
    this.track = null;
    this.queue = null;
    this.queueTrackUri = "";
    this.queueFetchedAt = 0;
    this.likedCache = null;
    this.idleStreak = 0;
    this.errorStreak = 0;
    this.networkFailures = 0;
    this.engineStateAt = 0;
    this.polledDevice = null;
    this.resumedAt = 0;
  }
}

/** ENGINE: an SDK track as a shared Track (liked is filled in by the provider). */
export function engineTrackToTrack(track: EngineTrack, durationMs = 0): Track {
  const albumId = track.albumUri?.startsWith("spotify:album:") ? track.albumUri.slice("spotify:album:".length) : "";
  return {
    id: track.id,
    uri: track.uri,
    title: track.name,
    artists: track.artists,
    album: track.album,
    ...(albumId ? { albumId } : {}),
    artworkUrl: track.images[0]?.url,
    artwork: track.images.map(image => ({ ...image })),
    durationMs: track.durationMs || durationMs,
    liked: null,
    kind: track.kind
  };
}

function engineQueueItem(track: EngineTrack | Track): QueueItem {
  const engine = "name" in track;
  const images = engine ? track.images : track.artwork;
  // Lists want a small image: the smallest one that is at least 160 px wide, else the largest.
  const sorted = [...images].sort((a, b) => a.width - b.width);
  const artworkUrl = (sorted.find(image => image.width >= 160) ?? sorted.at(-1))?.url;
  return {
    id: track.id,
    uri: track.uri,
    title: engine ? track.name : track.title,
    artists: track.artists,
    album: track.album || undefined,
    ...(artworkUrl ? { artworkUrl } : {}),
    durationMs: track.durationMs
  };
}

/**
 * ENGINE: Up Next right after a track change. If the current queue already contains the new track, the queue is
 * shifted to it (keeps the long Web API list); otherwise it is built from the SDK's current and next tracks.
 */
export function engineQueue(current: Track, next: EngineTrack[], previous: Queue | null): Queue {
  const index = previous?.items.findIndex(item => item.uri === current.uri) ?? -1;
  if (previous && index >= 0) return { items: previous.items.slice(index), currentIndex: 0 };
  return { items: [engineQueueItem(current), ...next.map(engineQueueItem)], currentIndex: 0 };
}

function contextKind(uri: string): ContextItemsKind | null {
  switch (uriKind(uri)) {
    case "album":
      return "album";
    case "playlist":
      return "playlist";
    case "artist":
      return "artist";
    case "user":
      return "collection";
    default:
      return null;
  }
}

function issueFor(code: string): ConnectStatus["issue"] | undefined {
  switch (code) {
    case "NO_ACTIVE_DEVICE":
      return "noActiveDevice";
    case "PREMIUM_REQUIRED":
      return "premiumRequired";
    case "FORBIDDEN":
      return "forbidden";
    case "RATE_LIMITED":
      return "rateLimited";
    case "QUOTA_EXCEEDED":
      return "quotaExceeded";
    default:
      return undefined;
  }
}

function sameDevice(a: PlaybackDevice | null | undefined, b: PlaybackDevice | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  return a.id === b.id && a.name === b.name && a.active === b.active && a.volume === b.volume && a.restricted === b.restricted && a.type === b.type;
}

/** PUT /me/player/play body for a URI: contexts play as contexts; tracks inside a context keep the context. */
export function playBody(uri: string, contextUri?: string): { context_uri?: string; uris?: string[]; offset?: { uri: string } } {
  if (isContextUri(uri)) return { context_uri: uri };
  if (contextUri && isContextUri(contextUri) && uriKind(contextUri) !== "artist") return { context_uri: contextUri, offset: { uri } };
  return { uris: [uri] };
}

function signedOutResult(): BrowseResult {
  return browseResult("Sign in to Spotify in Settings to browse", []);
}
