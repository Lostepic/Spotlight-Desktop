import EventEmitter from "events";
import IPCClient, { OPCode } from "./ipc";
import { DiscordActivity } from "./types";
import { randomUUID } from "crypto";
import log from "electron-log";
import { discordIpcPaths } from "./paths";

/** Close code Discord sends when the handshake names an unknown application. */
export const DISCORD_INVALID_CLIENT_ID = 4000;
const HANDSHAKE_TIMEOUT_MS = 10_000;

export type DiscordCloseReason = { code: number; message: string };

/** Discord answered, but refused the connection (e.g. code 4000 "Invalid Client ID"). */
export class DiscordRpcError extends Error {
  constructor(
    public readonly code: number,
    message: string
  ) {
    super(message);
    this.name = "DiscordRpcError";
  }
}

/** No Discord client answered on any local IPC endpoint. */
export class DiscordUnavailableError extends Error {
  constructor(message = "Discord is not running") {
    super(message);
    this.name = "DiscordUnavailableError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function closeReason(json: unknown): DiscordCloseReason {
  const record = isRecord(json) ? json : {};
  return {
    code: typeof record.code === "number" ? record.code : 0,
    message: typeof record.message === "string" ? record.message.slice(0, 200) : ""
  };
}

/**
 * Minimal Discord RPC client over the local IPC pipe: handshake v1, READY, PING/PONG, SET_ACTIVITY.
 *
 * Events:
 * - "ready": the handshake was accepted
 * - "close" (reason: DiscordCloseReason | null): the connection was lost after "ready"
 * - "activityError" (reason: DiscordCloseReason): Discord rejected a SET_ACTIVITY payload
 */
export default class DiscordClient extends EventEmitter {
  private transport: IPCClient | null = null;
  private connecting: Promise<void> | null = null;
  private ready = false;
  private destroyed = false;
  private cancelAttempt: (() => void) | null = null;

  constructor(
    private readonly clientId: string,
    private readonly paths: () => string[] = () => discordIpcPaths()
  ) {
    super();
  }

  public get isReady(): boolean {
    return this.ready;
  }

  /**
   * Try every IPC endpoint until one completes the handshake. Rejects with DiscordUnavailableError
   * when no Discord client answers, or DiscordRpcError when Discord refuses the application id.
   */
  public connect(): Promise<void> {
    if (this.destroyed) return Promise.reject(new Error("Discord client has been destroyed"));
    if (this.ready) return Promise.resolve();
    if (!this.connecting) {
      this.connecting = this.connectLoop().finally(() => {
        this.connecting = null;
      });
    }
    return this.connecting;
  }

  private async connectLoop(): Promise<void> {
    let lastError: Error = new DiscordUnavailableError();
    for (const path of this.paths()) {
      if (this.destroyed) throw new Error("Discord connection cancelled");
      try {
        await this.attempt(path);
        return;
      } catch (error) {
        // An unknown application id is unknown to every Discord client. Stop here.
        if (error instanceof DiscordRpcError || this.destroyed) throw error;
        if (error instanceof Error) lastError = error;
      }
    }
    throw lastError;
  }

  private attempt(path: string): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const transport = new IPCClient();
      let settled = false;
      const finish = () => {
        settled = true;
        clearTimeout(timer);
        this.cancelAttempt = null;
      };
      const fail = (error: Error) => {
        if (settled) return;
        finish();
        transport.destroy();
        reject(error);
      };
      const timer = setTimeout(() => fail(new DiscordUnavailableError("Discord did not answer the handshake")), HANDSHAKE_TIMEOUT_MS);
      this.cancelAttempt = () => fail(new Error("Discord connection cancelled"));

      // A socket error is always followed by "close", which decides what happens next.
      transport.on("error", (error: Error) => {
        if (settled && this.transport === transport) log.warn("Discord IPC socket error", error?.message);
      });
      transport.on("close", () => {
        if (!settled) fail(new DiscordUnavailableError());
        else this.connectionLost(transport, null);
      });
      transport.on("connect", () => {
        log.debug("dipc: pipe open at", path);
        transport.send({ v: 1, client_id: this.clientId }, OPCode.HANDSHAKE);
      });
      transport.on("data", (op: OPCode, json: unknown) => {
        switch (op) {
          case OPCode.PING:
            transport.send(json, OPCode.PONG);
            return;
          case OPCode.CLOSE: {
            const reason = closeReason(json);
            if (!settled) {
              fail(new DiscordRpcError(reason.code, reason.message || "Discord closed the connection"));
            } else {
              this.connectionLost(transport, reason);
            }
            return;
          }
          case OPCode.FRAME: {
            if (!isRecord(json)) return;
            if (!settled && json.cmd === "DISPATCH" && json.evt === "READY") {
              finish();
              this.transport = transport;
              this.ready = true;
              resolve();
              this.emit("ready");
            } else if (settled && json.evt === "ERROR") {
              this.emit("activityError", closeReason(json.data));
            }
            return;
          }
          default:
            return;
        }
      });
      transport.connect(path);
    });
  }

  private connectionLost(transport: IPCClient, reason: DiscordCloseReason | null): void {
    if (this.transport !== transport) return;
    this.transport = null;
    this.ready = false;
    transport.destroy();
    this.emit("close", reason);
  }

  /** Stop connecting, close the pipe (Discord removes this process's activity) and drop all listeners. */
  public destroy(): void {
    this.destroyed = true;
    this.cancelAttempt?.();
    this.cancelAttempt = null;
    this.ready = false;
    this.removeAllListeners();
    const transport = this.transport;
    this.transport = null;
    if (transport) {
      transport.removeAllListeners();
      transport.on("error", () => {});
      transport.close();
    }
  }

  /** Returns false when not connected. */
  public setActivity(activity: DiscordActivity): boolean {
    return this.sendActivity(activity);
  }

  /** Returns false when not connected. */
  public clearActivity(): boolean {
    return this.sendActivity(null);
  }

  private sendActivity(activity: DiscordActivity | null): boolean {
    if (!this.ready || !this.transport) return false;
    return this.transport.send({
      cmd: "SET_ACTIVITY",
      args: activity ? { pid: process.pid, activity } : { pid: process.pid },
      nonce: randomUUID()
    });
  }
}
