import Conf from "conf";
import { FastifyPluginCallback, FastifyPluginOptions } from "fastify";
import { fastifyRateLimit } from "@fastify/rate-limit";
import { MemoryStoreSchema, StoreSchema } from "~shared/store/schema";
import type MemoryStore from "../../../../memory-store";
import playerStateStore from "../../../../player-state-store";
import type { PlaybackManager } from "../../../../playback";
import { isAuthValid, isAuthValidMiddleware } from "../../api-shared/auth";
import { InvalidCommandError, PlayerTimeOutError, PlayerUnavailableError, UnauthenticatedError } from "../../api-shared/errors";
import { parsePlayerCommand, PlayerSnapshot } from "../../../../../shared/playback";

// v2 exposes the provider-neutral PlayerSnapshot and PlayerCommand types from src/shared/playback.ts
// as they are. Pairing uses the v1 endpoints (/api/v1/auth/requestcode and /api/v1/auth/request); the
// token works for both versions. See docs/COMPANION-API.md.

interface CompanionServerAPIv2Options extends FastifyPluginOptions {
  getStore: () => Conf<StoreSchema>;
  getMemoryStore: () => MemoryStore<MemoryStoreSchema>;
  getPlayback: () => PlaybackManager;
}

/** Commands a socket may send per window before further ones are refused. */
const SOCKET_COMMAND_LIMIT = 20;
const SOCKET_COMMAND_WINDOW_MS = 2_000;
const PROVIDER_TIMEOUT_MS = 30_000;

export const transformSnapshot = (state: PlayerSnapshot) => ({
  ...state,
  // Lets clients interpolate progressMs with their own clock: progress + (now - progressUpdatedAt) while playing.
  serverTime: Date.now()
});

function withTimeout<T>(promise: Promise<T>): Promise<T> {
  let timeout: NodeJS.Timeout;
  return Promise.race([
    promise,
    new Promise<never>((_resolve, reject) => {
      timeout = setTimeout(() => reject(new PlayerTimeOutError()), PROVIDER_TIMEOUT_MS);
    })
  ]).finally(() => clearTimeout(timeout));
}

const CompanionServerAPIv2: FastifyPluginCallback<CompanionServerAPIv2Options> = async (fastify, options) => {
  const requirePlayer = () => {
    const playback = options.getPlayback();
    if (!playback?.provider) throw new PlayerUnavailableError();
    return playback;
  };
  const authenticated = {
    preHandler: (request: Parameters<typeof isAuthValidMiddleware>[1], response: Parameters<typeof isAuthValidMiddleware>[2], next: () => void) =>
      isAuthValidMiddleware(options.getStore(), request, response, next)
  };
  const perClient = (max: number, timeWindow: number) => ({
    rateLimit: {
      hook: "preHandler" as const,
      max,
      timeWindow,
      keyGenerator: (request: { authId?: string; ip: string }) => request.authId || request.ip
    }
  });

  await fastify.register(fastifyRateLimit, {
    global: true,
    max: 300,
    timeWindow: 1000 * 60
  });

  fastify.get("/state", { config: perClient(10, 1000), ...authenticated }, (_request, response) => {
    response.send(transformSnapshot(playerStateStore.getState()));
  });

  fastify.post("/command", { config: perClient(10, 1000), bodyLimit: 4096, ...authenticated }, async (request, response) => {
    const command = parsePlayerCommand(request.body);
    if (!command) throw new InvalidCommandError();
    const playback = requirePlayer();
    void playback.execute(command).catch((): void => undefined);
    response.code(204).send();
  });

  fastify.get("/devices", { config: perClient(1, 5_000), ...authenticated }, async (_request, response) => {
    response.send(await withTimeout(requirePlayer().listDevices()));
  });

  // API users: cache playlists, they rarely change.
  fastify.get("/playlists", { config: perClient(1, 30_000), ...authenticated }, async (_request, response) => {
    response.send(await withTimeout(requirePlayer().listPlaylists()));
  });

  const realtime = fastify.io.of("/api/v2/realtime");
  realtime.use((socket, next) => {
    const [validSession, tokenId] = isAuthValid(options.getStore(), socket.handshake.auth.token);
    if (validSession) {
      socket.data.tokenId = tokenId;
      next();
    } else {
      next(new UnauthenticatedError());
    }
  });
  realtime.on("connection", socket => {
    socket.emit("state", transformSnapshot(playerStateStore.getState()));
    let windowStart = 0;
    let commands = 0;
    socket.on("command", (input: unknown, ack?: unknown) => {
      const reply = (result: { ok: boolean; error?: string }) => {
        if (typeof ack === "function") ack(result);
      };
      const now = Date.now();
      if (now - windowStart > SOCKET_COMMAND_WINDOW_MS) {
        windowStart = now;
        commands = 0;
      }
      if (++commands > SOCKET_COMMAND_LIMIT) return reply({ ok: false, error: "RATE_LIMITED" });
      const command = parsePlayerCommand(input);
      if (!command) return reply({ ok: false, error: "INVALID_COMMAND" });
      const playback = options.getPlayback();
      if (!playback?.provider) return reply({ ok: false, error: "PLAYER_UNAVAILABLE" });
      playback.execute(command).then(
        () => reply({ ok: true }),
        () => reply({ ok: false, error: "COMMAND_FAILED" })
      );
    });
  });

  const stateStoreListener = (state: PlayerSnapshot) => {
    if (realtime.sockets.size > 0) realtime.emit("state", transformSnapshot(state));
  };
  playerStateStore.addEventListener(stateStoreListener);
  fastify.addHook("onClose", async () => {
    playerStateStore.removeEventListener(stateStoreListener);
  });
};

export default CompanionServerAPIv2;
