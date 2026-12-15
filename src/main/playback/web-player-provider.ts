import { BasePlaybackProvider } from "./provider";
import type { PlayerCommand } from "../../shared/playback";

/**
 * Built-in mode: drives the official Spotify web player (open.spotify.com) running in the
 * embedded WebContentsView under castlabs ECS (Widevine).
 *
 * OWNER: web-player agent. Stub only. Expected design (see docs/ARCHITECTURE.md):
 *  - start(): register ipcMain listeners for the player view (channels "playerView:snapshot", ...)
 *    and validate every event with this.context.isPlayerViewSender(event).
 *  - execute(): forward the command to the view: getPlayerView()?.webContents.send("playerView:execute", command).
 *  - stop(): remove listeners.
 *  - search()/browse(): navigate the view and return null (results are shown in the view itself).
 * Never route audio through Web Audio (Widevine output cannot be processed) and never block or skip ads.
 */
export default class WebPlayerProvider extends BasePlaybackProvider {
  public readonly id = "web" as const;
  public readonly usesPlayerView = true;

  public async start(): Promise<void> {
    // Filled in by the web-player agent.
  }

  public async stop(): Promise<void> {
    // Filled in by the web-player agent.
  }

  public async execute(command: PlayerCommand): Promise<void> {
    void command;
  }
}
