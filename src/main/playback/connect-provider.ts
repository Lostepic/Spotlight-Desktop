import { BasePlaybackProvider } from "./provider";
import type { PlayerCommand } from "../../shared/playback";

/**
 * Connect mode: controls the official Spotify app (or any Spotify Connect device) through the
 * Spotify Web API. OAuth Authorization Code + PKCE with a loopback redirect on 127.0.0.1 and the
 * user's own Client ID (setting connect.clientId). Tokens live in safeStorage (connect.refreshToken).
 *
 * OWNER: connect agent. Stub only. The API client belongs in src/main/spotify-api/**.
 *  - start(): load/refresh tokens, begin polling GET /me/player (+ /me/player/queue), emit snapshots.
 *  - execute(): map commands to Web API calls (play/pause/next/previous/seek/volume/shuffle/repeat/queue/transfer).
 *  - listDevices(), search(), browse(), listPlaylists(): return data (non-null BrowseResult).
 *  - Publish sign-in state to memoryStore "connectStatus".
 */
export default class ConnectProvider extends BasePlaybackProvider {
  public readonly id = "connect" as const;
  public readonly usesPlayerView = false;

  public async start(): Promise<void> {
    // Filled in by the connect agent.
  }

  public async stop(): Promise<void> {
    // Filled in by the connect agent.
  }

  public async execute(command: PlayerCommand): Promise<void> {
    void command;
  }
}
