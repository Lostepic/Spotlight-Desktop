// Preload for the embedded Spotify web player (open.spotify.com).
//
// IMPORTANT NOTES ABOUT THIS FILE
// - Runs isolated from the page (contextIsolation + sandbox). Nothing is exposed to the page's main
//   world: there is no contextBridge API. The only main-world code is scripts/page-hook.script.js,
//   installed with webFrame.executeJavaScript, which talks to this world with CustomEvents.
// - Everything read from the page (DOM, media session, hook events) is untrusted. The main process
//   validates every snapshot again (src/main/playback/web-player-provider.ts).
// - This preload also runs during sign-in (accounts.spotify.com and identity providers). Only the
//   top-level open.spotify.com page gets the bridge, observers and command handling.
// - Never route audio through Web Audio (Widevine-protected output cannot be processed), and never
//   block, skip or mute ads.
//
// State flow: MutationObserver on the player bar + Media Session / hook events -> throttled read
// (at most 4 Hz) -> only changed fields are sent on "playerView:snapshot". A 1 Hz heartbeat
// re-attaches observers, polls the media element (stall detection), checks progress drift and the
// environment (Widevine / sign-in / Free). The track URI is resolved by track-identity.ts; a new
// track is held back for up to 1.5 s while its URI is looked up.
// Channel overview: see ./protocol.ts.

import { ipcRenderer } from "electron";
import { PlaybackState, type PlayerCommand, type PlayerSnapshot, type Queue } from "~shared/playback";
import type { PlayerViewSettings } from "../../main/music-access";
import { PageBridge } from "./bridge";
import { executeCommand, type CommandHost } from "./commands";
import { checkWidevine, readStatus } from "./environment";
import { currentPath, isAllowedPath, navigateInPage } from "./navigation";
import { hideNotice, showNotice } from "./overlay";
import { readQueue, readVisibleQueue } from "./queue";
import { find, setMissGate, setMissReporter, type SelectorName } from "./selectors";
import { readSnapshot } from "./state";
import { nowPlayingKey, TrackIdentity } from "./track-identity";
import type { ViewAudioOutput, TrustedShortcut, ViewRequest, ViewStatus } from "./protocol";

const playerPage = window === window.top && location.protocol === "https:" && location.hostname === "open.spotify.com";

window.addEventListener("DOMContentLoaded", () => {
  ipcRenderer.send("playerView:loaded");
});

if (playerPage) startPlayerBridge();

function startPlayerBridge(): void {
  const READ_INTERVAL_MS = 250; // 4 Hz ceiling for DOM reads
  const HEARTBEAT_MS = 1000;
  const PROGRESS_DRIFT_MS = 1500;
  const PROGRESS_REFRESH_MS = 10_000;

  let readTimer: ReturnType<typeof setTimeout> | null = null;
  let forceProgress = true;
  let lastSent: Record<string, string> = {};
  let lastProgress: { progressMs: number; at: number; playing: boolean } | null = null;
  let lastQueue: Queue | null = null;
  let lastTrackUri: string | null = null;
  let status: ViewStatus = { widevine: "unknown", unsupported: false, signedOut: false, free: null };
  let observedBar: Element | null = null;
  let outputDeviceId: string | null = null;
  let mediaPoll: Promise<unknown> | null = null;

  const MISS_GRACE_MS = 30_000;
  /** Selector sets inside the now-playing widget: only expected while something is loaded. */
  const widgetSelectors = new Set<SelectorName>(["nowPlayingWidget", "trackTitleLink", "trackArtistLinks", "trackArtwork", "likeButton"]);
  let loadedAt = Date.now();

  setMissReporter(name => ipcRenderer.send("playerView:selectorMiss", name));
  // Report misses only once the player bar has rendered its controls (or, if the bar never shows
  // up while signed in, after a grace period), so page loads do not raise false alarms.
  setMissGate(name => {
    if (status.signedOut) return false;
    const bar = find("nowPlayingBar", document, false);
    const rendered = !!bar?.querySelector("button") && !!bar.querySelector('input[type="range"]');
    if (!rendered) return Date.now() - loadedAt > MISS_GRACE_MS;
    if (widgetSelectors.has(name)) return !!navigator.mediaSession?.metadata?.title;
    return true;
  });

  const bridge = new PageBridge(
    () => {
      forceProgress = true;
      scheduleRead();
    },
    () => scheduleRead()
  );
  void bridge.install().then(() => applyOutputDevice(outputDeviceId));
  const identity = new TrackIdentity(
    () => bridge.nowPlaying(),
    () => scheduleRead(),
    () => bridge.installed
  );

  function scheduleRead(): void {
    if (readTimer) return;
    readTimer = setTimeout(() => {
      readTimer = null;
      try {
        read();
      } catch {
        // A broken read must not stop future reads.
      }
    }, READ_INTERVAL_MS);
  }

  function queueAfterTrackChange(uri: string | null): Queue | null {
    if (!lastQueue || !uri) return null;
    const index = lastQueue.items.findIndex(item => item.uri === uri);
    if (index < 0) return null;
    return { items: lastQueue.items.slice(index), currentIndex: 0 };
  }

  function read(): void {
    const key = nowPlayingKey();
    const resolved = identity.resolve(key);
    const snapshot = readSnapshot(bridge, status.free, resolved.uri);
    let visible = readVisibleQueue(snapshot.track?.uri || null);
    // Fallback: the open Queue panel's "Now playing" row links the track itself.
    const track = snapshot.track;
    const first = visible?.items[visible.currentIndex];
    if (track && !track.uri && first && first.title === track.title) {
      identity.provide(key, first.uri);
      track.id = first.id;
      track.uri = first.uri;
      track.kind = first.uri.startsWith("spotify:episode:") ? "episode" : "track";
      visible = readVisibleQueue(track.uri);
    }
    // Hold a new URI-less track back briefly while its URI is looked up (one change, not two).
    const hold = !!track && !track.uri && resolved.pending;
    if (hold) delete snapshot.track;

    const uri = hold ? lastTrackUri : snapshot.track?.uri || null;
    const trackChanged = uri !== lastTrackUri;
    lastTrackUri = uri;

    if (visible) lastQueue = visible;
    else if (trackChanged) lastQueue = queueAfterTrackChange(uri);
    snapshot.queue = lastQueue;

    const changed: Partial<PlayerSnapshot> = {};
    for (const [key, value] of Object.entries(snapshot) as [keyof PlayerSnapshot, unknown][]) {
      if (key === "progressMs") continue;
      const serialized = JSON.stringify(value ?? null);
      if (lastSent[key] !== serialized) {
        lastSent[key] = serialized;
        (changed as Record<string, unknown>)[key] = value ?? null;
      }
    }

    if (typeof snapshot.progressMs === "number") {
      const now = Date.now();
      const playing = snapshot.state === PlaybackState.Playing;
      const expected = lastProgress ? lastProgress.progressMs + (lastProgress.playing ? now - lastProgress.at : 0) : null;
      if (
        forceProgress ||
        trackChanged ||
        "state" in changed ||
        expected === null ||
        Math.abs(expected - snapshot.progressMs) > PROGRESS_DRIFT_MS ||
        now - (lastProgress?.at ?? 0) > PROGRESS_REFRESH_MS
      ) {
        changed.progressMs = snapshot.progressMs;
        lastProgress = { progressMs: snapshot.progressMs, at: now, playing };
        forceProgress = false;
      }
    }

    if (Object.keys(changed).length) ipcRenderer.send("playerView:snapshot", changed);
  }

  function observeBar(): void {
    const bar = find("nowPlayingBar", document, false);
    if (bar === observedBar) return;
    barObserver.disconnect();
    observedBar = bar;
    if (bar) {
      barObserver.observe(bar, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: ["aria-checked", "aria-pressed", "aria-label", "aria-valuenow", "href", "src", "style", "value", "disabled", "data-active"]
      });
      scheduleRead();
    }
  }
  const barObserver = new MutationObserver(() => scheduleRead());

  function updateStatus(): void {
    const next = readStatus();
    if (JSON.stringify(next) !== JSON.stringify(status)) {
      status = next;
      ipcRenderer.send("playerView:status", status);
      if (status.widevine === "unavailable") showNotice("widevine");
      else if (status.unsupported) showNotice("unsupported");
      else hideNotice();
    }
  }

  /** The hook reports media events only; poll currentTime while playing so stalls can be detected. */
  function pollMedia(): void {
    if (mediaPoll || !bridge.installed || !bridge.media || bridge.media.paused || bridge.media.ended) return;
    mediaPoll = bridge.readMedia().finally(() => {
      mediaPoll = null;
      scheduleRead();
    });
  }

  function heartbeat(): void {
    try {
      observeBar();
      updateStatus();
      pollMedia();
      scheduleRead();
    } catch {
      // Keep the heartbeat alive.
    }
  }

  window.addEventListener("DOMContentLoaded", () => {
    loadedAt = Date.now();
    installFocusTrap();
    void checkWidevine().then(updateStatus);
    heartbeat();
    setInterval(heartbeat, HEARTBEAT_MS);
  });

  // Commands -------------------------------------------------------------------------------------
  const host: CommandHost = {
    bridge,
    trustedShortcut: (name: TrustedShortcut) => ipcRenderer.send("playerView:inputRequest", name),
    loadPath: (path: string, resume: PlayerCommand | null) => ipcRenderer.send("playerView:navigate", path, resume),
    refresh: () => {
      forceProgress = true;
      scheduleRead();
    },
    currentUri: () => lastTrackUri ?? ""
  };

  let commandChain: Promise<void> = Promise.resolve();
  ipcRenderer.on("playerView:execute", (_event, command: PlayerCommand) => {
    if (!command || typeof command !== "object" || typeof command.type !== "string") return;
    commandChain = commandChain.then(() => executeCommand(host, command)).catch((): undefined => undefined);
  });

  // Requests from the provider ---------------------------------------------------------------------
  ipcRenderer.on("playerView:request", (_event, id: unknown, request: ViewRequest) => {
    if (typeof id !== "number" || !request || typeof request !== "object") return;
    const reply = (ok: boolean, result?: unknown) => ipcRenderer.send("playerView:response", id, ok, result ?? null);
    const run = async () => {
      switch (request.kind) {
        case "readQueue": {
          const queue = await readQueue(lastTrackUri);
          if (queue) {
            lastQueue = queue;
            lastSent.queue = JSON.stringify(queue);
          }
          return reply(!!queue, queue);
        }
        case "listOutputDevices":
          return reply(true, await listOutputDevices());
        case "setOutputDevice":
          return reply(await applyOutputDevice(typeof request.deviceId === "string" ? request.deviceId : null));
        case "navigate": {
          if (typeof request.path !== "string" || !isAllowedPath(request.path)) return reply(false);
          if (await navigateInPage(request.path)) return reply(true, currentPath());
          ipcRenderer.send("playerView:navigate", request.path, null);
          return reply(true, request.path);
        }
        default:
          return reply(false);
      }
    };
    // Queue reads open/close panels, so they share the command queue.
    commandChain = commandChain.then(run).catch(() => reply(false));
  });

  // Output device ----------------------------------------------------------------------------------
  async function listOutputDevices(): Promise<ViewAudioOutput[]> {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const current = bridge.media?.sinkId || outputDeviceId || "";
      return devices
        .filter(device => device.kind === "audiooutput" && typeof device.deviceId === "string" && device.deviceId.length <= 512)
        .slice(0, 64)
        .map((device, index) => ({
          id: device.deviceId,
          label: (device.label || (device.deviceId === "default" ? "System default" : `Output ${index + 1}`)).slice(0, 200),
          selected: device.deviceId === current || (!current && device.deviceId === "default")
        }));
    } catch {
      return [];
    }
  }

  async function applyOutputDevice(deviceId: string | null): Promise<boolean> {
    outputDeviceId = deviceId && deviceId.length <= 512 ? deviceId : null;
    if (!bridge.installed) return false;
    // "" is the system default output.
    const requested = outputDeviceId && outputDeviceId !== "default" ? outputDeviceId : "";
    let sinkId = requested;
    // A missing device (unplugged, or an id from another origin) falls back to the system default.
    if (sinkId && !(await listOutputDevices()).some(device => device.id === sinkId)) sinkId = "";
    const { ok } = await bridge.request("sink", { sinkId });
    return ok && sinkId === requested;
  }

  // Sent by src/main/audio-output.ts whenever playback.audioOutputDeviceId changes or the view loads
  // ("" = system default). Media elements outside the document are only reachable through the hook.
  ipcRenderer.on("playerView:setAudioOutput", (_event, deviceId: unknown) => {
    if (typeof deviceId === "string") void applyOutputDevice(deviceId || null);
  });

  navigator.mediaDevices?.addEventListener?.("devicechange", () => {
    if (outputDeviceId) void applyOutputDevice(outputDeviceId);
  });

  // Settings ---------------------------------------------------------------------------------------
  function applyAppearance(appearance: PlayerViewSettings["appearance"] | undefined): void {
    if (!appearance) return;
    const root = document.documentElement;
    for (const name of Array.from(root.classList)) if (name.startsWith("spotlight-theme-")) root.classList.remove(name);
    root.classList.add(`spotlight-theme-${Number.isSafeInteger(appearance.themePreset) ? appearance.themePreset : 0}`);
    root.classList.toggle("spotlight-compact", appearance.compactMode === true);
    root.classList.toggle("spotlight-small-display", appearance.smallDisplayMode === true);
  }

  void ipcRenderer
    .invoke("settings:get", "playback")
    .then((playback: PlayerViewSettings["playback"] | undefined) => {
      const id = playback?.audioOutputDeviceId;
      if (typeof id === "string" && id) void applyOutputDevice(id);
    })
    .catch((): undefined => undefined);
  void ipcRenderer
    .invoke("settings:get", "appearance")
    .then((appearance: PlayerViewSettings["appearance"] | undefined) => applyAppearance(appearance))
    .catch((): undefined => undefined);

  ipcRenderer.on("settings:stateChanged", (_event, newState: PlayerViewSettings, oldState: PlayerViewSettings) => {
    if (newState?.playback?.audioOutputDeviceId !== oldState?.playback?.audioOutputDeviceId) {
      const id = newState?.playback?.audioOutputDeviceId;
      void applyOutputDevice(typeof id === "string" && id ? id : null);
    }
    applyAppearance(newState?.appearance);
  });

  // Keyboard focus: tabbing past the end of the page moves focus back to the app's title bar.
  function installFocusTrap(): void {
    const trap = document.createElement("div");
    trap.tabIndex = 32767;
    trap.setAttribute("aria-hidden", "true");
    trap.style.cssText = "position:fixed;width:0;height:0;overflow:hidden;";
    trap.addEventListener("focus", () => {
      trap.blur();
      ipcRenderer.send("playerView:switchFocus", "main");
    });
    document.body?.appendChild(trap);
  }

  // Reset per-page state when the page is restored from the back/forward cache.
  window.addEventListener("pageshow", event => {
    if (event.persisted) {
      lastSent = {};
      forceProgress = true;
      scheduleRead();
    }
  });
}
