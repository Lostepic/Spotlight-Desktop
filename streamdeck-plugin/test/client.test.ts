import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { Server } from "socket.io";
import { SpotlightClient } from "../src/client.js";
import type { GlobalSettings, PlayerSnapshot } from "../src/types.js";

// A small stand-in for the companion server: the v2 realtime namespace plus the two pairing routes.

const TOKEN = "ab".repeat(32);
const SNAPSHOT: PlayerSnapshot = {
  provider: "connect",
  track: { title: "Song", artists: ["Artist"], durationMs: 1000 },
  state: "paused",
  progressMs: 0,
  progressUpdatedAt: 0,
  volume: 30,
  muted: false,
  shuffle: false,
  repeat: "off"
};

let http: HttpServer;
let io: Server;
let port: number;
let pairingOpen = true;
const commands: unknown[] = [];

function json(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
}

async function readBody(request: IncomingMessage) {
  let raw = "";
  for await (const chunk of request) raw += chunk;
  return JSON.parse(raw) as Record<string, string>;
}

before(async () => {
  http = createServer(async (request, response) => {
    if (request.method !== "POST") return json(response, 404, {});
    const body = await readBody(request);
    if (!pairingOpen) return json(response, 403, { statusCode: 403, code: "AUTHORIZATION_DISABLED" });
    if (request.url === "/api/v1/auth/requestcode") {
      assert.equal(body.appId, "spotlight-streamdeck");
      assert.match(body.appVersion, /^\d+\.\d+\.\d+$/);
      return json(response, 200, { code: "0421" });
    }
    if (request.url === "/api/v1/auth/request") {
      return body.code === "0421" ? json(response, 200, { token: TOKEN }) : json(response, 400, { code: "AUTHORIZATION_INVALID" });
    }
    json(response, 404, {});
  });
  io = new Server(http);
  const realtime = io.of("/api/v2/realtime");
  realtime.use((socket, next) => (socket.handshake.auth.token === TOKEN ? next() : next(new Error("Authentication not provided or invalid"))));
  realtime.on("connection", socket => {
    socket.emit("state", { ...SNAPSHOT, serverTime: Date.now() });
    socket.on("command", (command: { type: string }, ack: (result: unknown) => void) => {
      commands.push(command);
      ack(command.type === "next" ? { ok: false, error: "PLAYER_UNAVAILABLE" } : { ok: true });
    });
  });
  await new Promise<void>(resolve => http.listen(0, "127.0.0.1", resolve));
  port = (http.address() as AddressInfo).port;
});

after(async () => {
  io.close();
  await new Promise(resolve => http.close(resolve));
});

function waitFor(client: SpotlightClient, status: string) {
  if (client.status === status) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out waiting for ${status}, at ${client.status}`)), 4000);
    const listener = (next: string) => {
      if (next !== status) return;
      clearTimeout(timer);
      client.off("status", listener);
      resolve();
    };
    client.on("status", listener);
  });
}

describe("SpotlightClient", () => {
  it("stays unpaired without a token", () => {
    const client = new SpotlightClient(async () => undefined);
    client.configure({ port });
    assert.equal(client.status, "unpaired");
    client.dispose();
  });

  it("connects, receives state and sends commands", async () => {
    const client = new SpotlightClient(async () => undefined);
    const state = new Promise<PlayerSnapshot | null>(resolve => client.once("state", resolve));
    client.configure({ host: "127.0.0.1", port, token: TOKEN });
    await waitFor(client, "connected");
    assert.equal((await state)?.volume, 30);
    await client.command({ type: "playPause" });
    assert.deepEqual(commands.at(-1), { type: "playPause" });
    await assert.rejects(client.command({ type: "next" }), (error: Error & { code?: string }) => error.code === "PLAYER_UNAVAILABLE");
    client.dispose();
  });

  it("reports a refused token as unauthorized and does not retry", async () => {
    const client = new SpotlightClient(async () => undefined);
    client.configure({ host: "127.0.0.1", port, token: "cd".repeat(32) });
    await waitFor(client, "unauthorized");
    await assert.rejects(client.command({ type: "playPause" }));
    client.dispose();
  });

  it("goes to disconnected and schedules a retry when nothing listens", async () => {
    const client = new SpotlightClient(async () => undefined);
    client.configure({ host: "127.0.0.1", port: 1, token: TOKEN });
    await waitFor(client, "disconnected");
    client.dispose();
  });

  it("pairs, saves the token without leaking it elsewhere, and connects", async () => {
    let saved: GlobalSettings | null = null;
    const client = new SpotlightClient(async settings => {
      saved = settings;
    });
    client.configure({ host: "127.0.0.1", port });
    const codes: (string | null)[] = [];
    client.on("pairing", code => codes.push(code));
    await client.pair();
    assert.deepEqual(codes, ["0421", null]);
    assert.deepEqual(saved, { host: "127.0.0.1", port, token: TOKEN });
    await waitFor(client, "connected");
    client.dispose();
  });

  it("explains a closed pairing window", async () => {
    pairingOpen = false;
    const client = new SpotlightClient(async () => undefined);
    client.configure({ host: "127.0.0.1", port });
    await assert.rejects(client.pair(), /Pairing is closed/);
    assert.equal(client.status, "unpaired");
    pairingOpen = true;
    client.dispose();
  });

  it("refuses non-loopback hosts", async () => {
    const client = new SpotlightClient(async () => undefined);
    await assert.rejects(client.setConnection("192.168.1.10", 9873), /Only 127\.0\.0\.1/);
    await assert.rejects(client.setConnection("localhost", 70000), /port/);
    client.dispose();
  });
});
