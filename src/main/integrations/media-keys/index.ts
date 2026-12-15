import { globalShortcut } from "electron";
import Conf from "conf";
import log from "electron-log";
import type { PlayerCommand } from "../../../shared/playback";
import type { StoreSchema } from "~shared/store/schema";
import type { PlaybackManager } from "../../playback";
import IIntegration from "../integration";

// How hardware media keys and Windows SMTC reach the active provider:
//
// - Built-in (web) mode: the open.spotify.com player sets navigator.mediaSession. Chromium forwards that
//   session to the system (SMTC on Windows, MPRIS on Linux, Now Playing on macOS) and routes the hardware
//   media keys back to it, so nothing is registered here.
// - Connect mode: the app plays no audio. The official Spotify app already owns SMTC and the media keys, and
//   its actions sync back through the Web API. Registering the keys as well would toggle playback twice, so
//   they are only claimed when the user turns on integrations.connectMediaKeysEnabled (for example when they
//   control a speaker or phone and the official app is not running on this computer).
//
// User-defined global shortcuts (settings "shortcuts") work in both modes and take precedence: a media key
// that is already bound to one of them is left alone.

const MEDIA_KEYS: ReadonlyArray<readonly [string, PlayerCommand]> = [
  ["MediaPlayPause", { type: "playPause" }],
  ["MediaNextTrack", { type: "next" }],
  ["MediaPreviousTrack", { type: "previous" }],
  ["MediaStop", { type: "pause" }]
];

export default class MediaKeys implements IIntegration {
  private store: Conf<StoreSchema>;
  private playback: PlaybackManager;
  private enabled = false;
  private owned = new Set<string>();
  private unsubscribeStore: (() => void) | null = null;
  private readonly onProviderChanged = () => this.sync();

  public provide(store: Conf<StoreSchema>, playback: PlaybackManager): void {
    if (this.store === store && this.playback === playback) return;
    this.unsubscribe();
    this.store = store;
    this.playback = playback;
    if (this.enabled) this.subscribe();
  }

  public enable(): void {
    if (this.enabled) return;
    this.enabled = true;
    this.subscribe();
    this.sync();
  }

  public disable(): void {
    this.enabled = false;
    this.unsubscribe();
    this.release();
  }

  /** Re-applies the registrations. Call after anything ran globalShortcut.unregisterAll(). */
  public sync(): void {
    // unregisterAll() elsewhere may have removed keys this class still believes it owns.
    for (const key of [...this.owned]) {
      if (!globalShortcut.isRegistered(key)) this.owned.delete(key);
    }
    if (!this.wanted()) {
      this.release();
      return;
    }
    for (const [key, command] of MEDIA_KEYS) {
      if (this.owned.has(key) || globalShortcut.isRegistered(key)) continue;
      try {
        if (globalShortcut.register(key, () => void this.playback?.execute(command).catch((): void => undefined))) this.owned.add(key);
        else log.info(`Media key unavailable: ${key}`);
      } catch {
        log.info(`Media key could not be registered: ${key}`);
      }
    }
  }

  private wanted(): boolean {
    return (
      this.enabled && !!this.store && !!this.playback && this.playback.mode === "connect" && this.store.get("integrations.connectMediaKeysEnabled") === true
    );
  }

  private release(): void {
    for (const key of this.owned) {
      try {
        globalShortcut.unregister(key);
      } catch {
        // Already gone.
      }
    }
    this.owned.clear();
  }

  private subscribe(): void {
    if (!this.store || !this.playback || this.unsubscribeStore) return;
    this.playback.on("providerChanged", this.onProviderChanged);
    const unsubscribe = this.store.onDidChange("integrations", (value, previous) => {
      if (value?.connectMediaKeysEnabled !== previous?.connectMediaKeysEnabled) this.sync();
    });
    this.unsubscribeStore = () => {
      unsubscribe();
      this.playback?.off("providerChanged", this.onProviderChanged);
    };
  }

  private unsubscribe(): void {
    this.unsubscribeStore?.();
    this.unsubscribeStore = null;
  }
}
