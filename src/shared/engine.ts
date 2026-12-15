// Spotlight's built-in engine: IPC contract between the main process (src/main/engine) and the hidden engine
// window (src/renderer/engine), which runs Spotify's official Web Playback SDK and registers Spotlight as its own
// Spotify Connect device. Pure types and validators only: nothing here may depend on Electron or Node.
//
// Channels (every handler in main checks the sender with context.senderIs(event, "engine")):
//
//   engine:getToken   invoke  engine -> main  () => string | null      fresh access token for the SDK's getOAuthToken
//                                                                        callback; null when signed out or the session
//                                                                        lacks ENGINE_SCOPES (main publishes the reason)
//   engine:getConfig  invoke  engine -> main  () => EngineConfig        device name, volume and output device at start
//   engine:event      send    engine -> main  (event: EngineEvent)      validated with parseEngineEvent in main
//   engine:command    push    main -> engine  (command: EngineCommand)  sent by EngineHost.command()
//
// Audio output selection does not go through these channels: the SDK plays inside its own https://sdk.scdn.co
// iframe, which the engine page cannot reach (cross-origin), so main enumerates outputs and calls setSinkId in that
// frame directly (src/main/engine/output.ts).
//
// Hard rules: the engine only plays what the SDK plays. No stream capture, no Web Audio processing of the SDK's
// output, no ad blocking or skipping, no DRM circumvention.

/** The official SDK script. The engine page's CSP allows scripts from this origin only (plus its own bundle). */
export const ENGINE_SDK_URL = "https://sdk.scdn.co/spotify-player.js";

/** Default Connect device name (setting engine.deviceName). */
export const ENGINE_DEFAULT_DEVICE_NAME = "Spotlight Desktop";

/** Engine (SDK) device ids are 40 hex characters today; accept a little more so a format change does not break playback. */
const DEVICE_ID = /^[A-Za-z0-9_-]{1,128}$/;
/** Chromium media device ids (setSinkId). "" = system default. */
const SINK_ID = /^[A-Za-z0-9_=+/.-]{0,256}$/;
const SPOTIFY_URI = /^spotify:[a-z]+(?::[A-Za-z0-9._-]{1,64}){1,3}$/;
/** Artwork comes from Spotify's image CDNs only. */
const IMAGE_URL = /^https:\/\/[A-Za-z0-9.-]+\.(?:scdn\.co|spotifycdn\.com)\/[^\s"'<>\\]{1,400}$/;
const MAX_MESSAGE = 300;
const MAX_TEXT = 300;
const MAX_ARTISTS = 10;
const MAX_IMAGES = 6;
/** Upcoming tracks the SDK reports (normally 2). */
export const ENGINE_MAX_NEXT_TRACKS = 10;

export type EngineState =
  /** engine.enabled is off. */
  | "disabled"
  /** This Electron build has no Widevine (not castlabs ECS) or the CDM failed to install. */
  | "unsupported"
  /** Waiting for the Widevine CDM component. */
  | "waitingForWidevine"
  /** No Spotify sign-in (Settings -> Connect). */
  | "signedOut"
  /** Signed in, but the session predates the engine scopes: "Sign in again to enable the built-in player". */
  | "needsConsent"
  /** The engine window is loading the SDK / connecting. */
  | "starting"
  /** Registered as a Connect device (deviceId set). */
  | "ready"
  /** The SDK reported not_ready (offline); it reconnects on its own. */
  | "notReady"
  /** A fatal SDK error (see error). The host retries with backoff where that can help. */
  | "error";

/** The SDK's error events: initialization_error, authentication_error, account_error, playback_error, autoplay_failed. */
export type EngineErrorKind = "initialization" | "authentication" | "account" | "playback" | "autoplay";

export type EngineStatus = {
  state: EngineState;
  /** The engine's Connect device id while ready / notReady. */
  deviceId?: string;
  /** Device name in use. */
  deviceName?: string;
  error?: EngineErrorKind;
  /** User-facing text. */
  message?: string;
};

/**
 * False when the engine cannot register without the user doing something first (turned off, no Widevine, signed
 * out, needs consent, or a fatal account/initialization/authentication error). Starting, waiting for Widevine and
 * transient "not ready" states can still become ready.
 */
export function engineCanBecomeReady(status: EngineStatus | null | undefined): boolean {
  if (!status) return false;
  const { state, error } = status;
  return !(
    state === "disabled" ||
    state === "unsupported" ||
    state === "signedOut" ||
    state === "needsConsent" ||
    (state === "error" && (error === "account" || error === "initialization" || error === "authentication"))
  );
}

/** What the engine window gets at start (engine:getConfig). */
export type EngineConfig = {
  deviceName: string;
  /** 0..1, the SDK's volume scale. */
  volume: number;
};

/** Repeat mode as the SDK reports it: 0 off, 1 context, 2 track. */
export type EngineRepeatMode = 0 | 1 | 2;

/** A track (or episode) from the SDK's track_window, trimmed and validated. */
export type EngineTrack = {
  uri: string;
  /** Base-62 id ("" when the SDK has none). */
  id: string;
  name: string;
  artists: string[];
  album: string;
  albumUri: string | null;
  /** https images from Spotify's CDNs, largest first. */
  images: { url: string; width: number; height: number }[];
  durationMs: number;
  kind: "track" | "episode";
};

/** The parts of the SDK's WebPlaybackState that main uses (player_state_changed), already validated. */
export type EnginePlayerState = {
  paused: boolean;
  loading: boolean;
  positionMs: number;
  durationMs: number;
  /** SDK timestamp (epoch ms) of the position sample. */
  timestamp: number;
  trackUri: string | null;
  contextUri: string | null;
  shuffle: boolean;
  repeatMode: EngineRepeatMode;
  /** track_window.current_track (trackUri is its uri). */
  track: EngineTrack | null;
  /** track_window.next_tracks (Up Next), at most ENGINE_MAX_NEXT_TRACKS. */
  nextTracks: EngineTrack[];
};

/** Player calls main can make on the engine (SDK methods) while it is the active device. */
export type EnginePlayerAction = "togglePlay" | "pause" | "resume" | "seek" | "nextTrack" | "previousTrack" | "setVolume";

export const ENGINE_PLAYER_ACTIONS: readonly EnginePlayerAction[] = ["togglePlay", "pause", "resume", "seek", "nextTrack", "previousTrack", "setVolume"];

/** engine -> main (engine:event). */
export type EngineEvent =
  /** The page and preload are running; the SDK script is being loaded. */
  | { type: "loaded" }
  /** window.onSpotifyWebPlaybackSDKReady fired and the Player was created. */
  | { type: "sdkReady" }
  /** "ready": registered as a Connect device. */
  | { type: "ready"; deviceId: string }
  /** "not_ready": the device went offline. */
  | { type: "notReady"; deviceId: string }
  /** "player_state_changed": null when playback moved to another device. */
  | { type: "playerState"; state: EnginePlayerState | null }
  /** One of the SDK's error events. */
  | { type: "error"; kind: EngineErrorKind; message: string }
  /** Answer to { type: "player" }: whether the SDK call succeeded. */
  | { type: "result"; requestId: number; ok: boolean };

/** main -> engine (engine:command). */
export type EngineCommand =
  /** player.connect() */
  | { type: "connect" }
  /** player.disconnect() */
  | { type: "disconnect" }
  /** player.setVolume(volume), 0..1 */
  | { type: "setVolume"; volume: number }
  /** player.setName(name) */
  | { type: "setName"; name: string }
  /** player.activateElement() (needed by some autoplay policies; the host also allows autoplay without a gesture). */
  | { type: "activateElement" }
  /**
   * Re-register the device: disconnect and connect again, or (recreate) also replace the Spotify.Player. Used after
   * network loss, sleep/resume, rejected tokens and when the device vanished from /me/player/devices.
   */
  | { type: "reconnect"; recreate: boolean }
  /**
   * An SDK player call, answered with { type: "result", requestId }. value: seek position in ms (seek) or
   * volume 0..1 (setVolume).
   */
  | { type: "player"; requestId: number; action: EnginePlayerAction; value?: number };

export const ENGINE_ERROR_KINDS: readonly EngineErrorKind[] = ["initialization", "authentication", "account", "playback", "autoplay"];

export function isEngineDeviceId(value: unknown): value is string {
  return typeof value === "string" && DEVICE_ID.test(value);
}

export function isEngineSinkId(value: unknown): value is string {
  return typeof value === "string" && SINK_ID.test(value);
}

/** A usable Connect device name: 1-64 printable characters after trimming. Returns null otherwise. */
export function normalizeDeviceName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  // eslint-disable-next-line no-control-regex
  const name = value.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return name.length >= 1 && name.length <= 64 ? name : null;
}

/** Setting engine.volume (0-100) to the SDK's 0..1 scale. */
export function engineVolume(setting: unknown): number {
  return typeof setting === "number" && Number.isFinite(setting) ? Math.max(0, Math.min(100, setting)) / 100 : 1;
}

function finiteMs(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.min(Math.floor(value), 24 * 3600_000) : 0;
}

function optionalUri(value: unknown): string | null {
  return typeof value === "string" && value.length <= 200 && SPOTIFY_URI.test(value) ? value : null;
}

// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/g;

function text(value: unknown): string {
  return typeof value === "string" ? value.replace(CONTROL_CHARACTERS, "").trim().slice(0, MAX_TEXT) : "";
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function dimension(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.min(Math.floor(value), 10_000) : 0;
}

/**
 * Validates a track. Accepts both the trimmed EngineTrack and the SDK's WebPlaybackTrack
 * ({ uri, id, type, name, duration_ms, artists: [{ name }], album: { uri, name, images: [{ url, width, height }] } }).
 */
export function parseEngineTrack(input: unknown): EngineTrack | null {
  const raw = record(input);
  if (!raw) return null;
  const uri = optionalUri(raw.uri);
  if (!uri) return null;
  const album = record(raw.album);
  const artists = (Array.isArray(raw.artists) ? raw.artists : [])
    .slice(0, MAX_ARTISTS)
    .map(artist => (typeof artist === "string" ? text(artist) : text(record(artist)?.name)))
    .filter(name => !!name);
  const imageList = Array.isArray(raw.images) ? raw.images : Array.isArray(album?.images) ? album.images : [];
  const images = imageList
    .map(image => record(image))
    .filter((image): image is Record<string, unknown> => !!image && typeof image.url === "string" && IMAGE_URL.test(image.url))
    .map(image => ({ url: image.url as string, width: dimension(image.width), height: dimension(image.height) }))
    .sort((a, b) => b.width - a.width)
    .slice(0, MAX_IMAGES);
  const kind = raw.kind === "episode" || raw.type === "episode" || uri.startsWith("spotify:episode:") ? "episode" : "track";
  const id = typeof raw.id === "string" && /^[A-Za-z0-9]{1,64}$/.test(raw.id) ? raw.id : "";
  return {
    uri,
    id,
    name: text(raw.name),
    artists,
    album: typeof raw.album === "string" ? text(raw.album) : text(album?.name),
    albumUri: optionalUri(raw.albumUri ?? album?.uri),
    images,
    durationMs: finiteMs(raw.durationMs ?? raw.duration_ms),
    kind
  };
}

/**
 * Trims the SDK's WebPlaybackState (player_state_changed / getCurrentState) to an EnginePlayerState.
 * Runs in the engine page; main validates the result again with parseEnginePlayerState.
 */
export function engineStateFromSdk(input: unknown): EnginePlayerState | null {
  const raw = record(input);
  if (!raw || typeof raw.paused !== "boolean") return null;
  const window = record(raw.track_window);
  const track = parseEngineTrack(window?.current_track);
  const next = Array.isArray(window?.next_tracks) ? window.next_tracks : [];
  return {
    paused: raw.paused,
    loading: raw.loading === true,
    positionMs: finiteMs(raw.position),
    durationMs: finiteMs(raw.duration),
    timestamp: typeof raw.timestamp === "number" && Number.isFinite(raw.timestamp) ? raw.timestamp : 0,
    trackUri: track?.uri ?? null,
    contextUri: optionalUri(record(raw.context)?.uri),
    shuffle: raw.shuffle === true,
    repeatMode: raw.repeat_mode === 1 || raw.repeat_mode === 2 ? raw.repeat_mode : 0,
    track,
    nextTracks: next
      .slice(0, ENGINE_MAX_NEXT_TRACKS)
      .map(parseEngineTrack)
      .filter((item): item is EngineTrack => !!item)
  };
}

/** Validates the trimmed player state the engine sends. Returns undefined when it is not a valid state object. */
export function parseEnginePlayerState(input: unknown): EnginePlayerState | null | undefined {
  if (input === null) return null;
  if (!input || typeof input !== "object" || Array.isArray(input)) return undefined;
  const raw = input as Record<string, unknown>;
  if (typeof raw.paused !== "boolean") return undefined;
  const repeat = raw.repeatMode === 1 || raw.repeatMode === 2 ? raw.repeatMode : 0;
  const track = parseEngineTrack(raw.track);
  const next = Array.isArray(raw.nextTracks) ? raw.nextTracks : [];
  return {
    paused: raw.paused,
    loading: raw.loading === true,
    positionMs: finiteMs(raw.positionMs),
    durationMs: finiteMs(raw.durationMs),
    timestamp: typeof raw.timestamp === "number" && Number.isFinite(raw.timestamp) ? raw.timestamp : 0,
    trackUri: track?.uri ?? optionalUri(raw.trackUri),
    contextUri: optionalUri(raw.contextUri),
    shuffle: raw.shuffle === true,
    repeatMode: repeat,
    track,
    nextTracks: next
      .slice(0, ENGINE_MAX_NEXT_TRACKS)
      .map(parseEngineTrack)
      .filter((item): item is EngineTrack => !!item)
  };
}

function isRequestId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Validates an untrusted engine:event payload. Returns null when it is malformed. */
export function parseEngineEvent(input: unknown): EngineEvent | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;
  switch (raw.type) {
    case "loaded":
    case "sdkReady":
      return { type: raw.type };
    case "ready":
    case "notReady":
      return isEngineDeviceId(raw.deviceId) ? { type: raw.type, deviceId: raw.deviceId } : null;
    case "playerState": {
      const state = parseEnginePlayerState(raw.state);
      return state === undefined ? null : { type: "playerState", state };
    }
    case "error":
      return ENGINE_ERROR_KINDS.includes(raw.kind as EngineErrorKind)
        ? { type: "error", kind: raw.kind as EngineErrorKind, message: typeof raw.message === "string" ? raw.message.slice(0, MAX_MESSAGE) : "" }
        : null;
    case "result":
      return isRequestId(raw.requestId) && typeof raw.ok === "boolean" ? { type: "result", requestId: raw.requestId, ok: raw.ok } : null;
    default:
      return null;
  }
}

/** Validates a command in the engine window before running it (defence in depth; main only sends valid ones). */
export function parseEngineCommand(input: unknown): EngineCommand | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;
  switch (raw.type) {
    case "connect":
    case "disconnect":
    case "activateElement":
      return { type: raw.type };
    case "setVolume":
      return typeof raw.volume === "number" && raw.volume >= 0 && raw.volume <= 1 ? { type: "setVolume", volume: raw.volume } : null;
    case "setName": {
      const name = normalizeDeviceName(raw.name);
      return name ? { type: "setName", name } : null;
    }
    case "reconnect":
      return { type: "reconnect", recreate: raw.recreate === true };
    case "player": {
      if (!isRequestId(raw.requestId) || !ENGINE_PLAYER_ACTIONS.includes(raw.action as EnginePlayerAction)) return null;
      const action = raw.action as EnginePlayerAction;
      if (action === "seek")
        return finiteNumber(raw.value) && raw.value >= 0 ? { type: "player", requestId: raw.requestId, action, value: Math.floor(raw.value) } : null;
      if (action === "setVolume")
        return finiteNumber(raw.value) && raw.value >= 0 && raw.value <= 1 ? { type: "player", requestId: raw.requestId, action, value: raw.value } : null;
      return { type: "player", requestId: raw.requestId, action };
    }
    default:
      return null;
  }
}

/** User-facing text for an engine status (Settings, device picker). */
export function describeEngineStatus(status: EngineStatus | null | undefined): string {
  switch (status?.state) {
    case "disabled":
      return "The built-in player is turned off.";
    case "unsupported":
      return status.message || "This build cannot play protected audio (Widevine is unavailable).";
    case "waitingForWidevine":
      return "Preparing protected playback (Widevine)...";
    case "signedOut":
      return "Sign in to Spotify to use the built-in player.";
    case "needsConsent":
      return "Sign in again to enable the built-in player.";
    case "starting":
      return "Starting the built-in player...";
    case "ready":
      return `Ready as "${status.deviceName || ENGINE_DEFAULT_DEVICE_NAME}".`;
    case "notReady":
      return "The built-in player is offline. Reconnecting...";
    case "error":
      return status.message || "The built-in player stopped.";
    default:
      return "";
  }
}
