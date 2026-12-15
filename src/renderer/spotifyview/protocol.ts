// Messages between the player view preload (src/renderer/spotifyview/preload.ts) and the web
// player provider (src/main/playback/web-player-provider.ts). Types and constants only: this file
// is imported by both the sandboxed preload and the main process, so it must not use DOM or Node APIs.
//
// Channels (all checked with isPlayerViewSender in the main process):
//   playerView:execute       main -> view   PlayerCommand (already validated by parsePlayerCommand)
//   playerView:request       main -> view   (id: number, request: ViewRequest)
//   playerView:response      view -> main   (id: number, ok: boolean, result?: unknown)
//   playerView:snapshot      view -> main   Partial<PlayerSnapshot> (untrusted, re-validated in main)
//   playerView:status        view -> main   ViewStatus (untrusted)
//   playerView:navigate      view -> main   path (string) the view could not open in-page; main validates and loads it
//   playerView:inputRequest  view -> main   TrustedShortcut name; main sends trusted key events for allow-listed shortcuts
//   playerView:selectorMiss  view -> main   selector name (SelectorName); logged, rate-limited

export type ViewRequest =
  { kind: "readQueue" } | { kind: "listOutputDevices" } | { kind: "setOutputDevice"; deviceId: string | null } | { kind: "navigate"; path: string };

export type ViewAudioOutput = {
  /** MediaDeviceInfo.deviceId for kind "audiooutput". "default" is the system default. */
  id: string;
  label: string;
  /** True for the device the player currently outputs to. */
  selected?: boolean;
};

export type ViewStatus = {
  /** Result of navigator.requestMediaKeySystemAccess("com.widevine.alpha", ...) in the view. */
  widevine: "unknown" | "available" | "unavailable";
  /** The web player told us the browser is unsupported or protected content is disabled. */
  unsupported: boolean;
  /** A sign-in / sign-up button is shown instead of the account menu. */
  signedOut: boolean;
  /** The account looks like Spotify Free (an upgrade button is visible). null when unknown. */
  free: boolean | null;
};

/**
 * Spotify web player keyboard shortcuts the main process may send as trusted input events.
 * Used only as a last resort when clicking a control did not work (e.g. removing a track from
 * Liked Songs, which otherwise opens a playlist picker). See TRUSTED_SHORTCUTS in the provider.
 */
export type TrustedShortcut = "playPause" | "next" | "previous" | "toggleLike" | "toggleShuffle" | "cycleRepeat" | "volumeUp" | "volumeDown";

export const TRUSTED_SHORTCUT_NAMES: readonly TrustedShortcut[] = [
  "playPause",
  "next",
  "previous",
  "toggleLike",
  "toggleShuffle",
  "cycleRepeat",
  "volumeUp",
  "volumeDown"
];

/** Paths the view may ask main to load when in-page navigation fails. Main re-validates with playerNavigation(). */
export const VIEW_PATH_PATTERN =
  /^\/(?:(?:track|episode|album|playlist|artist|show)\/[A-Za-z0-9]{22}|search(?:\/[^?#]{1,2000})?|collection(?:\/[a-z]{1,32})?|queue)?$/;
