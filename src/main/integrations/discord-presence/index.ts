import log from "electron-log";
import playerStateStore from "../../player-state-store";
import { PlayerSnapshot } from "../../../shared/playback";
import IIntegration from "../integration";
import MemoryStore from "../../memory-store";
import { MemoryStoreSchema } from "~shared/store/schema";
import DiscordClient, { DISCORD_INVALID_CLIENT_ID, DiscordCloseReason, DiscordRpcError } from "./minimal-discord-client";
import { DiscordActivity, DiscordActivityStatusDisplayType } from "./minimal-discord-client/types";
import { DISCORD_CLIENT_ID } from "./client-id";
import { DiscordPresenceStatus, DiscordTestResult, isDiscordApplicationId } from "../../../shared/integrations/discord";
import { buildActivity, PresenceOptions, stabilizeTimestamps, testActivity } from "./activity";
import { ActivityThrottle } from "./throttle";

const RETRY_MIN_MS = 5_000;
const RETRY_MAX_MS = 60_000;
/** Discord refused the application id: it will not start working by itself, so retry rarely. */
const RETRY_INVALID_ID_MS = 5 * 60_000;
export const TEST_PRESENCE_MS = 10_000;
const CLEARED = "null";

type StatusListener = (status: DiscordPresenceStatus) => void;
const statusListeners = new Set<StatusListener>();
let activeInstance: DiscordPresence | null = null;

/** The instance application.ts created, for the IPC handlers in src/main/ipc/integrations-ipc.ts. */
export function getDiscordPresence(): DiscordPresence | null {
  return activeInstance;
}

/** Subscribe to status changes of the Discord presence. Returns an unsubscribe function. */
export function onDiscordPresenceStatus(listener: StatusListener): () => void {
  statusListeners.add(listener);
  return () => statusListeners.delete(listener);
}

function displayType(value: unknown): DiscordActivityStatusDisplayType {
  return value === 0 || value === 1 || value === 2 ? value : DiscordActivityStatusDisplayType.State;
}

/** The user's override (integrations.discordClientId) if valid, else the id built into the app. */
export function resolveDiscordClientId(override: unknown): string {
  const value = typeof override === "string" ? override.trim() : "";
  return isDiscordApplicationId(value) ? value : DISCORD_CLIENT_ID;
}

export default class DiscordPresence implements IIntegration {
  private memoryStore: MemoryStore<MemoryStoreSchema> | null = null;
  private client: DiscordClient | null = null;
  private enabled = false;
  private status: DiscordPresenceStatus = "disabled";
  private options: PresenceOptions = { showButton: true, displayType: DiscordActivityStatusDisplayType.State, showPaused: false };
  private clientIdOverride = "";
  private retries = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private snapshot: PlayerSnapshot | null = null;
  private lastActivity: DiscordActivity | null = null;
  private testTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly throttle = new ActivityThrottle<DiscordActivity | null>(activity => this.send(activity), CLEARED);
  private readonly stateCallback = (snapshot: PlayerSnapshot) => this.playerStateChanged(snapshot);
  private listening = false;

  constructor() {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    activeInstance = this;
  }

  private get clientId(): string {
    return resolveDiscordClientId(this.clientIdOverride);
  }

  public getStatus(): DiscordPresenceStatus {
    return this.status;
  }

  private setStatus(status: DiscordPresenceStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.memoryStore?.set("discordPresenceConnectionFailed", status === "not-running" || status === "invalid-client-id");
    for (const listener of statusListeners) {
      try {
        listener(status);
      } catch (error) {
        log.warn("Discord status listener failed", error);
      }
    }
  }

  /**
   * @param showButton integrations.discordShowPlaybackButton
   * @param activityDisplay integrations.discordActivityDisplay (0 app name, 1 artists, 2 title)
   * @param clientIdOverride integrations.discordClientId
   * @param showPaused integrations.discordShowPaused
   */
  public provide(memoryStore: MemoryStore<MemoryStoreSchema>, showButton = true, activityDisplay = 1, clientIdOverride = "", showPaused = false): void {
    this.memoryStore = memoryStore;
    const previousClientId = this.clientId;
    this.clientIdOverride = typeof clientIdOverride === "string" ? clientIdOverride.trim() : "";
    this.options = { showButton: showButton !== false, displayType: displayType(activityDisplay), showPaused: showPaused === true };
    if (this.enabled && this.clientId !== previousClientId) {
      // Activities belong to one application. Reconnect as the new one.
      log.info("Discord application id changed, reconnecting");
      this.disable();
      this.enable();
      return;
    }
    this.refresh();
  }

  public enable(): void {
    this.enabled = true;
    if (!this.listening) {
      playerStateStore.addEventListener(this.stateCallback);
      this.listening = true;
    }
    this.snapshot = playerStateStore.getState();
    if (this.client) return;
    if (!this.clientId) {
      log.info("Discord presence has no application id configured");
      this.setStatus("no-client-id");
      return;
    }
    this.client = this.createClient(this.clientId);
    this.setStatus("connecting");
    this.connect();
  }

  public disable(): void {
    this.enabled = false;
    this.retries = 0;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.testTimer) clearTimeout(this.testTimer);
    this.retryTimer = this.testTimer = null;
    this.throttle.cancel();
    this.lastActivity = null;
    if (this.listening) {
      playerStateStore.removeEventListener(this.stateCallback);
      this.listening = false;
    }
    // Closing the pipe removes the activity on Discord's side.
    this.client?.destroy();
    this.client = null;
    this.setStatus("disabled");
  }

  private createClient(clientId: string): DiscordClient {
    const client = new DiscordClient(clientId);
    client.on("ready", () => {
      if (client !== this.client) return;
      log.info("Discord presence connected");
      this.retries = 0;
      this.setStatus("connected");
      // A new connection shows nothing until we send an activity.
      this.throttle.reset();
      this.lastActivity = null;
      this.snapshot = playerStateStore.getState();
      this.refresh();
    });
    client.on("close", (reason: DiscordCloseReason | null) => {
      if (client !== this.client) return;
      log.info("Discord connection closed", reason?.code ?? "");
      this.throttle.cancel();
      this.scheduleRetry(reason?.code === DISCORD_INVALID_CLIENT_ID);
    });
    client.on("activityError", (reason: DiscordCloseReason) => {
      log.warn("Discord rejected the activity", reason.code, reason.message);
    });
    return client;
  }

  private connect(): void {
    const client = this.client;
    if (!client) return;
    client.connect().catch(error => {
      if (client !== this.client || !this.enabled) return;
      const invalid = error instanceof DiscordRpcError && error.code === DISCORD_INVALID_CLIENT_ID;
      if (invalid) log.warn("Discord rejected the application id", this.clientId);
      this.scheduleRetry(invalid);
    });
  }

  private scheduleRetry(invalidClientId: boolean): void {
    if (!this.enabled || this.retryTimer) return;
    this.setStatus(invalidClientId ? "invalid-client-id" : "not-running");
    const delay = invalidClientId ? RETRY_INVALID_ID_MS : Math.min(RETRY_MIN_MS * 2 ** this.retries, RETRY_MAX_MS);
    this.retries = Math.min(this.retries + 1, 10);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.connect();
    }, delay);
    (this.retryTimer as { unref?: () => void }).unref?.();
  }

  /** Reconnect now (the settings window's Retry button), without waiting for the backoff. */
  public retryNow(): void {
    if (!this.enabled || !this.client || this.client.isReady) return;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.retries = 0;
    this.setStatus("connecting");
    this.connect();
  }

  private playerStateChanged(snapshot: PlayerSnapshot): void {
    this.snapshot = snapshot;
    this.refresh();
  }

  private refresh(): void {
    if (!this.enabled || !this.client?.isReady || this.testTimer) return;
    const activity = stabilizeTimestamps(this.lastActivity, buildActivity(this.snapshot, this.options, Date.now()));
    this.lastActivity = activity;
    this.throttle.push(activity, activity ? JSON.stringify(activity) : CLEARED);
  }

  private send(activity: DiscordActivity | null): boolean {
    const client = this.client;
    if (!client?.isReady) return false;
    return activity ? client.setActivity(activity) : client.clearActivity();
  }

  /**
   * Show a sample activity for 10 seconds, then the real one again. Works while the integration is
   * off too, with a short-lived connection.
   */
  public async testPresence(clientIdOverride: string = this.clientIdOverride): Promise<DiscordTestResult> {
    if (this.enabled) {
      if (!this.client) return { ok: false, status: this.status };
      if (!this.client.isReady) return { ok: false, status: this.status === "connecting" ? "not-running" : this.status };
      if (this.testTimer) clearTimeout(this.testTimer);
      const sample = testActivity(Date.now(), TEST_PRESENCE_MS);
      this.throttle.push(sample, JSON.stringify(sample));
      this.testTimer = setTimeout(() => {
        this.testTimer = null;
        this.lastActivity = null;
        this.refresh();
      }, TEST_PRESENCE_MS);
      return { ok: true };
    }

    const clientId = resolveDiscordClientId(clientIdOverride);
    if (!clientId) return { ok: false, status: "no-client-id" };
    const client = new DiscordClient(clientId);
    client.on("close", () => client.destroy());
    try {
      await client.connect();
    } catch (error) {
      client.destroy();
      return { ok: false, status: error instanceof DiscordRpcError && error.code === DISCORD_INVALID_CLIENT_ID ? "invalid-client-id" : "not-running" };
    }
    client.setActivity(testActivity(Date.now(), TEST_PRESENCE_MS));
    setTimeout(() => {
      client.clearActivity();
      client.destroy();
    }, TEST_PRESENCE_MS);
    return { ok: true };
  }
}
