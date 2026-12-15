import { BrowserWindow, ipcMain } from "electron";
import Conf from "conf";
import { FastifyPluginCallback, FastifyPluginOptions } from "fastify";
import { MemoryStoreSchema, StoreSchema } from "~shared/store/schema";
import type MemoryStore from "../../../../memory-store";
import playerStateStore from "../../../../player-state-store";
import type { PlaybackManager } from "../../../../playback";
import { isolatedRendererPreferences } from "../../../../renderer-isolation";
import { createAuthToken, createPairingCodes, isAuthValid, isAuthValidMiddleware } from "../../api-shared/auth";
import { fastifyRateLimit } from "@fastify/rate-limit";
import crypto from "crypto";
import {
  APIV1CommandRequestBody,
  APIV1CommandRequestBodyType,
  APIV1RequestCodeBody,
  APIV1RequestCodeBodyType,
  APIV1RequestTokenBody,
  APIV1RequestTokenBodyType,
  LegacyRepeatMode
} from "../../api-shared/schemas";
import {
  AuthorizationDeniedError,
  AuthorizationDisabledError,
  AuthorizationInvalidError,
  AuthorizationTimeOutError,
  AuthorizationTooManyError,
  InvalidPositionError,
  InvalidQueueIndexError,
  InvalidRepeatModeError,
  InvalidChangeVideoRequestError,
  InvalidVolumeError,
  UnauthenticatedError,
  PlayerTimeOutError,
  PlayerUnavailableError
} from "../../api-shared/errors";
import path from "node:path";
import { COMPANION_APP_NAME_ARGUMENT } from "../../../../../shared/integrations/companion-server/types";
import {
  currentProgressMs,
  isSpotifyUri,
  PlaybackState,
  PlayerCommand,
  PlayerSnapshot,
  QueueItem,
  RepeatMode,
  SPOTIFY_ID_PATTERN
} from "../../../../../shared/playback";

declare const ALL_WINDOWS_VITE_DEV_SERVER_URL: string;

// The v1 API keeps the JSON shape the YTMDesktop Stream Deck plugin understands. Values are mapped
// from the provider-neutral snapshot: ids are Spotify URIs, times are seconds. New clients should use
// v2 (../v2), which exposes PlayerSnapshot and PlayerCommand directly. See docs/COMPANION-API.md.

const legacyTrackState: Record<PlaybackState, number> = {
  [PlaybackState.Unknown]: -1,
  [PlaybackState.Paused]: 0,
  [PlaybackState.Playing]: 1,
  [PlaybackState.Buffering]: 2
};

const legacyRepeat: Record<RepeatMode, LegacyRepeatMode> = {
  [RepeatMode.Off]: LegacyRepeatMode.None,
  [RepeatMode.Context]: LegacyRepeatMode.All,
  [RepeatMode.Track]: LegacyRepeatMode.One
};

function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round((ms || 0) / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function legacyArtwork(url: string | undefined) {
  return url ? [{ url, width: 300, height: 300 }] : [];
}

const transformQueueItem = (item: QueueItem, selected: boolean) => ({
  thumbnails: legacyArtwork(item.artworkUrl),
  title: item.title,
  author: item.artists.join(", "),
  duration: formatDuration(item.durationMs),
  selected,
  videoId: item.uri,
  counterparts: [] as unknown[]
});

export const transformPlayerState = (state: PlayerSnapshot) => {
  const track = state.track;
  return {
    player: {
      trackState: legacyTrackState[state.state] ?? -1,
      videoProgress: currentProgressMs(state) / 1000,
      volume: state.volume,
      muted: state.muted,
      adPlaying: false,
      queue: state.queue
        ? {
            autoplay: false,
            items: state.queue.items.map((item, index) => transformQueueItem(item, index === state.queue.currentIndex)),
            automixItems: [] as unknown[],
            isGenerating: false,
            isInfinite: false,
            repeatMode: legacyRepeat[state.repeat] ?? LegacyRepeatMode.Unknown,
            selectedItemIndex: state.queue.currentIndex
          }
        : null
    },
    video: track
      ? {
          author: track.artists.join(", "),
          channelId: "",
          title: track.title,
          album: track.album,
          albumId: track.albumId ?? null,
          likeStatus: track.liked === true ? 2 : track.liked === false ? 1 : -1,
          thumbnails: track.artwork?.length ? track.artwork : legacyArtwork(track.artworkUrl),
          durationSeconds: track.durationMs / 1000,
          id: track.uri,
          isLive: false,
          videoType: track.kind === "episode" ? 3 : 0,
          metadataFilled: true
        }
      : null,
    playlistId: state.context?.uri ?? null,
    // Spotlight additions. Clients written for YTMDesktop ignore these.
    provider: state.provider,
    shuffle: state.shuffle,
    device: state.device ?? null
  };
};

interface CompanionServerAPIv1Options extends FastifyPluginOptions {
  getStore: () => Conf<StoreSchema>;
  getMemoryStore: () => MemoryStore<MemoryStoreSchema>;
  getPlayback: () => PlaybackManager;
}

/** Accepts a Spotify URI or a bare 22-character track id. */
function trackUri(value: string | undefined): string | null | undefined {
  if (value == null) return undefined;
  if (isSpotifyUri(value)) return value;
  if (SPOTIFY_ID_PATTERN.test(value)) return `spotify:track:${value}`;
  return null;
}

const CompanionServerAPIv1: FastifyPluginCallback<CompanionServerAPIv1Options> = async (fastify, options) => {
  const memoryStore = options.getMemoryStore();
  const codes = createPairingCodes();
  const authorizationWindows: BrowserWindow[] = [];
  let pairingSession = 0;
  const endPairing = () => {
    pairingSession++;
    codes.clear();
    for (const window of authorizationWindows) {
      if (!window.isDestroyed()) window.close();
    }
  };
  const onPairingChanged = (current: MemoryStoreSchema, previous: MemoryStoreSchema) => {
    if (previous.companionServerAuthWindowEnabled && !current.companionServerAuthWindowEnabled) endPairing();
  };
  memoryStore.onStateChanged(onPairingChanged);
  fastify.addHook("preClose", async () => {
    memoryStore.removeOnStateChanged(onPairingChanged);
    endPairing();
  });

  const requirePlayer = () => {
    const playback = options.getPlayback();
    if (!playback?.provider) throw new PlayerUnavailableError();
    return playback;
  };
  const toCommand = (commandRequest: APIV1CommandRequestBodyType): PlayerCommand | null => {
    switch (commandRequest.command) {
      case "playPause":
      case "play":
      case "pause":
      case "volumeUp":
      case "volumeDown":
      case "mute":
      case "unmute":
      case "next":
      case "previous":
      case "toggleLike":
        return { type: commandRequest.command };

      case "setVolume": {
        const volume = commandRequest.data;
        if (isNaN(volume) || volume < 0 || volume > 100) {
          throw new InvalidVolumeError(volume);
        }
        return { type: "setVolume", volume };
      }

      case "seekTo": {
        const position = commandRequest.data;
        const durationSeconds = (playerStateStore.getState().track?.durationMs ?? NaN) / 1000;
        if (isNaN(position) || position < 0 || !Number.isFinite(durationSeconds) || position > durationSeconds) {
          throw new InvalidPositionError(position);
        }
        return { type: "seekTo", positionMs: Math.round(position * 1000) };
      }

      case "changeVideo": {
        const uri = trackUri(commandRequest.data.videoId);
        const contextUri = commandRequest.data.playlistId;
        if (uri === null || (contextUri != null && !isSpotifyUri(contextUri)) || (uri === undefined && contextUri == null)) {
          throw new InvalidChangeVideoRequestError();
        }
        return uri ? { type: "playUri", uri, ...(contextUri ? { contextUri } : {}) } : { type: "playUri", uri: contextUri };
      }

      case "repeatMode": {
        switch (commandRequest.data) {
          case LegacyRepeatMode.None:
            return { type: "setRepeat", repeat: RepeatMode.Off };
          case LegacyRepeatMode.All:
            return { type: "setRepeat", repeat: RepeatMode.Context };
          case LegacyRepeatMode.One:
            return { type: "setRepeat", repeat: RepeatMode.Track };
          default:
            throw new InvalidRepeatModeError(commandRequest.data);
        }
      }

      case "shuffle":
        return { type: "toggleShuffle" };

      case "playQueueIndex": {
        const index = commandRequest.data;
        const queue = playerStateStore.getState().queue;
        if (isNaN(index) || !queue || index > queue.items.length - 1) {
          throw new InvalidQueueIndexError(index);
        }
        return { type: "playQueueIndex", index, uri: queue.items[index].uri };
      }

      case "toggleDislike":
        // Spotify has no dislike. Accepted for compatibility, does nothing.
        return null;
    }
    return null;
  };
  const sendCommand = (commandRequest: APIV1CommandRequestBodyType) => {
    const playback = requirePlayer();
    const command = toCommand(commandRequest);
    if (command) void playback.execute(command);
  };

  await fastify.register(fastifyRateLimit, {
    global: true,
    max: 100,
    timeWindow: 1000 * 60
  });

  // Allow bursts from both Stream Deck's actions and its property inspector.
  // Each route has a separate budget. Closed-gate retries never count toward
  // the next session, and clients cannot change the key by changing appId.
  const pairingLimit = {
    max: 20,
    timeWindow: 1000,
    keyGenerator: () => (memoryStore.get("companionServerAuthWindowEnabled") ? String(pairingSession) : "closed")
  };

  fastify.post<{ Body: APIV1RequestCodeBodyType }>(
    "/auth/requestcode",
    {
      config: {
        rateLimit: pairingLimit
      },
      schema: {
        body: APIV1RequestCodeBody
      }
    },
    async (request, response) => {
      const companionServerAuthWindowEnabled = memoryStore.get("companionServerAuthWindowEnabled") === true;

      // API Users: The user has companion server authorization disabled, show a feedback error accordingly
      if (!companionServerAuthWindowEnabled) {
        throw new AuthorizationDisabledError();
      }

      const code = codes.issue(request.body.appId, request.body.appVersion, request.body.appName);
      if (code) {
        response.send({
          code
        });
      } else {
        throw new AuthorizationTimeOutError();
      }
    }
  );

  fastify.post<{ Body: APIV1RequestTokenBodyType }>(
    "/auth/request",
    {
      config: {
        rateLimit: pairingLimit
      },
      schema: {
        body: APIV1RequestTokenBody
      }
    },
    async (request, response) => {
      const companionServerAuthWindowEnabled = memoryStore.get("companionServerAuthWindowEnabled") === true;

      // There's too many authorization windows open and we have to reject this request for now (this is unlikely to occur but this prevents malicious use of spamming auth windows)
      // API Users: Show a friendly feedback that too many applications are trying to authorize at the same time
      if (authorizationWindows.length >= 5) {
        throw new AuthorizationTooManyError();
      }

      // API Users: The user has companion server authorization disabled, show a feedback error accordingly
      if (!companionServerAuthWindowEnabled) {
        throw new AuthorizationDisabledError();
      }

      // API Users: Make sure you /requestcode above
      const authData = codes.consume(request.body.appId, request.body.code);
      if (!authData) {
        throw new AuthorizationInvalidError();
      }

      const requestId = crypto.randomUUID();
      const session = pairingSession;

      let authorizationWindowClosed = false;

      // Create the authorization browser window.
      const authorizationWindow = new BrowserWindow({
        width: 640,
        height: 480,
        minimizable: false,
        maximizable: false,
        resizable: false,
        frame: false,
        titleBarStyle: "hidden",
        titleBarOverlay: {
          color: "#000000",
          symbolColor: "#BBBBBB",
          height: 36
        },
        webPreferences: {
          ...isolatedRendererPreferences,
          preload: path.join(__dirname, `../renderer/windows/authorize-companion/preload.cjs`),
          // The app name is chosen by the requesting client. It is encoded and prefixed so it can never be read as a command line switch.
          additionalArguments: [requestId, `${COMPANION_APP_NAME_ARGUMENT}${encodeURIComponent(authData.appName)}`, request.body.code]
        }
      });
      if (ALL_WINDOWS_VITE_DEV_SERVER_URL) authorizationWindow.loadURL(ALL_WINDOWS_VITE_DEV_SERVER_URL + "/windows/authorize-companion/index.html");
      else authorizationWindow.loadFile(path.join(__dirname, `../renderer/windows/authorize-companion/index.html`));
      authorizationWindow.show();
      authorizationWindow.flashFrame(true);

      authorizationWindow.webContents.setWindowOpenHandler(() => {
        return {
          action: "deny"
        };
      });

      authorizationWindow.webContents.on("will-navigate", event => {
        if (ALL_WINDOWS_VITE_DEV_SERVER_URL && URL.canParse(event.url) && new URL(event.url).origin === new URL(ALL_WINDOWS_VITE_DEV_SERVER_URL).origin) return;

        event.preventDefault();
      });

      authorizationWindows.push(authorizationWindow);

      try {
        // Open the DevTools.
        if (process.env.NODE_ENV === "development") {
          authorizationWindow.webContents.openDevTools({
            mode: "detach"
          });
        }

        let promiseResolve: (value: boolean | PromiseLike<boolean>) => void;
        let promiseInterval: string | number | NodeJS.Timeout;

        const resultListener = (event: Electron.IpcMainEvent, authorized: boolean) => {
          if (event.sender !== authorizationWindow.webContents || !event.senderFrame || event.senderFrame !== event.sender.mainFrame) return;

          clearInterval(promiseInterval);
          promiseResolve(authorized === true);
        };

        const closeListener = (event: Electron.IpcMainEvent) => {
          if (event && event.sender !== authorizationWindow.webContents) return;

          clearInterval(promiseInterval);
          promiseResolve(false);
        };

        const startTime = Date.now();
        const authorized = await new Promise<boolean>(resolve => {
          promiseResolve = resolve;
          promiseInterval = setInterval(() => {
            if (request.socket.destroyed) {
              clearInterval(promiseInterval);
              resolve(false);
            }

            if (Date.now() - startTime > 30 * 1000) {
              clearInterval(promiseInterval);
              resolve(false);
            }
          }, 250);

          ipcMain.on(`companionAuthorization:result:${requestId}`, resultListener);
          ipcMain.on(`companionWindow:close:${requestId}`, closeListener);
          authorizationWindow.once("closed", () => {
            authorizationWindowClosed = true;
            closeListener(null);
          });
        });

        if (!authorizationWindowClosed) {
          authorizationWindow.removeAllListeners();
          authorizationWindow.close();
        }
        ipcMain.removeListener(`companionAuthorization:result:${requestId}`, resultListener);
        ipcMain.removeListener(`companionWindow:close:${requestId}`, closeListener);

        if (authorized && session === pairingSession && !request.socket.destroyed && memoryStore.get("companionServerAuthWindowEnabled") === true) {
          const token = createAuthToken(options.getStore(), authData.appId, authData.appVersion, authData.appName);

          response.send({
            token
          });
          memoryStore.set("companionServerAuthWindowEnabled", false);
        } else {
          throw new AuthorizationDeniedError();
        }
      } finally {
        const index = authorizationWindows.indexOf(authorizationWindow);
        if (index > -1) {
          authorizationWindows.splice(index, 1);
        }
      }
    }
  );

  fastify.get(
    "/playlists",
    {
      config: {
        // This endpoint asks the active playback provider for the user's playlists.
        // API users: Please cache playlists, they are unlikely to change often.
        rateLimit: {
          hook: "preHandler",
          max: 1,
          timeWindow: 1000 * 30,
          keyGenerator: request => {
            return request.authId || request.ip;
          }
        }
      },
      preHandler: (request, response, next) => {
        return isAuthValidMiddleware(options.getStore(), request, response, next);
      }
    },
    async (request, response) => {
      const playback = requirePlayer();
      let timeout: NodeJS.Timeout;
      const playlists = await Promise.race([
        playback.listPlaylists(),
        new Promise<never>((_resolve, reject) => {
          timeout = setTimeout(() => reject(new PlayerTimeOutError()), 30_000);
        })
      ]).finally(() => clearTimeout(timeout));
      response.send(
        playlists
          .filter(item => item.kind === "playlist")
          .map(item => ({ id: item.uri, title: item.title, thumbnails: legacyArtwork(item.artworkUrl), thumbnailUrl: item.artworkUrl }))
      );
    }
  );

  fastify.get(
    "/state",
    {
      config: {
        // API users: Please utilize the realtime websocket to get the state. Request this endpoint as necessary, such as initial state fetching.
        rateLimit: {
          hook: "preHandler",
          max: 1,
          timeWindow: 100,
          keyGenerator: request => {
            return request.authId || request.ip;
          }
        }
      },
      preHandler: (request, response, next) => {
        return isAuthValidMiddleware(options.getStore(), request, response, next);
      }
    },
    (request, response) => {
      response.send(transformPlayerState(playerStateStore.getState()));
    }
  );

  fastify.post<{ Body: APIV1CommandRequestBodyType }>(
    "/command",
    {
      config: {
        rateLimit: {
          hook: "preHandler",
          max: 1,
          timeWindow: 100,
          keyGenerator: request => {
            return request.authId || request.ip;
          }
        }
      },
      schema: {
        body: APIV1CommandRequestBody
      },
      preHandler: (request, response, next) => {
        return isAuthValidMiddleware(options.getStore(), request, response, next);
      }
    },
    (request, response) => {
      sendCommand(request.body);
      response.code(204).send();
    }
  );

  fastify.io.of("/api/v1/realtime").use((socket, next) => {
    const token = socket.handshake.auth.token;
    const [validSession, tokenId] = isAuthValid(options.getStore(), token);
    if (validSession) {
      socket.data.tokenId = tokenId;
      next();
    } else {
      next(new UnauthenticatedError());
    }
  });
  // Will look into enabling sending commands/requests over the websocket at a later point in time
  /*fastify.io.of("/api/v1/realtime").on("connection", socket => {
      socket.on("command", (command: RemoteCommand) => {
        sendCommand(command);
      });
    });*/

  const stateStoreListener = (state: PlayerSnapshot) => {
    const realtimeClients = fastify.io.of("/api/v1/realtime");
    if (realtimeClients.sockets.size > 0) realtimeClients.emit("state-update", transformPlayerState(state));
  };
  playerStateStore.addEventListener(stateStoreListener);

  fastify.addHook("onClose", async () => {
    playerStateStore.removeEventListener(stateStoreListener);
  });
};

export default CompanionServerAPIv1;
