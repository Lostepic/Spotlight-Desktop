import type { EngineStatus } from "../engine";

export enum TrayIconStyle {
  Auto = 0,
  White = 1,
  Black = 2
}

export enum ThemePreset {
  Midnight = 0,
  Graphite = 1,
  Aurora = 2,
  Daylight = 3
}

export type StoreSchema = {
  metadata: {
    version: 1;
  };
  general: {
    disableHardwareAcceleration: boolean;
    hideToTrayOnClose: boolean;
    showNotificationOnSongChange: boolean;
    startOnBoot: boolean;
    startMinimized: boolean;
  };
  appearance: {
    customCSSEnabled: boolean;
    customCSSPath: string | null;
    zoom: number;
    trayIconStyle: TrayIconStyle;
    themePreset: ThemePreset;
    compactMode: boolean;
    smallDisplayMode: boolean;
    /** Tint the desktop UI (main window, mini-player, Small Display) with colours from the current artwork. */
    artworkTint: boolean;
  };
  playback: {
    /** Resume the last song (state.lastTrackUri/lastProgressMs) on launch when nothing is playing. */
    continueWhereYouLeftOff: boolean;
    continueWhereYouLeftOffPaused: boolean;
    enableSpeakerFill: boolean;
    progressInTaskbar: boolean;
  };
  /**
   * Spotlight's built-in engine: the official Web Playback SDK in a hidden, sandboxed window, registered as a
   * Spotify Connect device (Premium only). See src/main/engine and docs/ARCHITECTURE.md.
   */
  engine: {
    /** Run the built-in engine. Off = Spotlight only controls other Connect devices. */
    enabled: boolean;
    /** Connect device name shown in Spotify apps and the device picker (1-64 characters). Default "Spotlight Desktop". */
    deviceName: string;
    /** When nothing is playing on any device, commands and resume-on-launch play on the engine. */
    autoActivate: boolean;
    /** Engine (SDK) volume 0-100, restored when the engine starts. */
    volume: number;
  };
  audio: {
    /**
     * Output device for the built-in engine (HTMLMediaElement.setSinkId id, as enumerated in the SDK's sdk.scdn.co frame
     * inside the engine window). null = system default. Applied by EngineHost (src/main/engine/output.ts), listed for
     * Settings by src/main/audio-output.ts. Other Connect devices ignore it.
     */
    outputDeviceId: string | null;
  };
  connect: {
    /** Client ID of the user's own Spotify developer app. Public value, not a secret. */
    clientId: string;
    /** safeStorage-encrypted (hex) OAuth refresh token. Never exposed to renderers. */
    refreshToken: string | null;
    /** Connect device to target when nothing is active. */
    preferredDeviceId: string | null;
    /** When a command arrives and no device is active, transfer playback to preferredDeviceId (or the engine / another device). */
    autoTransfer: boolean;
    /** Launch the official Spotify app (spotify: URI) when no device is available and the engine is off or unavailable. */
    launchOfficialApp: boolean;
  };
  integrations: {
    companionServerEnabled: boolean;
    companionServerAuthTokens: string | null; // array[object] | Encrypted for security
    companionServerCORSWildcardEnabled: boolean;
    discordPresenceEnabled: boolean;
    discordShowPlaybackButton: boolean;
    discordActivityDisplay: number;
    /** Discord application id override (digits). Empty uses DISCORD_CLIENT_ID from the build. */
    discordClientId: string;
    /** Keep the Discord activity (marked Paused) while playback is paused instead of clearing it. */
    discordShowPaused: boolean;
    nowPlayingExportEnabled: boolean;
    listenBrainzEnabled: boolean;
    listenBrainzToken: string | null;
    lastFmEnabled: boolean;
    /** safeStorage-encrypted (hex) Last.fm session key. Never exposed to renderers. */
    lastFmSessionKey: string | null;
    lastFmUsername: string | null;
    /** API key of the user's own Last.fm API account. Public value. */
    lastFmApiKey: string;
    /** safeStorage-encrypted (hex) Last.fm shared secret. Never exposed to renderers. */
    lastFmApiSecret: string | null;
    /**
     * Also claim the hardware media keys as global shortcuts (for when another app holds SMTC). The engine's media
     * session already receives them through the system media controls.
     */
    connectMediaKeysEnabled: boolean;
    pluginManagerEnabled: boolean;
    pluginPermissionGrants: Record<string, string[]>;
    localTelemetryEnabled: boolean;
  };
  lyrics: {
    /** Look up synced lyrics on lrclib.net for the current song (title, artist, album and length are sent). */
    enabled: boolean;
  };
  history: {
    /** Record plays locally (userData/history) for listening stats. */
    enabled: boolean;
  };
  sleepTimer: {
    /** Fade the volume out over this many seconds before the sleep timer pauses (0-120). */
    fadeSeconds: number;
  };
  ambient: {
    /** Small Display: show the idle clock after this many minutes without playback (0 = off, max 240). */
    idleMinutes: number;
  };
  shortcuts: {
    playPause: string;
    next: string;
    previous: string;
    toggleLike: string;
    volumeUp: string;
    volumeDown: string;
    volumeDelta: number;
    shuffle: string;
    repeat: string;
    /** Back/forward in Spotlight's own screens (pushed to the main window as mainWindow:navigate). */
    navigateBack: string;
    navigateForward: string;
  };
  state: {
    lastTrackUri: string;
    lastContextUri: string;
    lastProgressMs: number;
    windowBounds: Electron.Rectangle | null;
    windowMaximized: boolean;
  };
  developer: {
    enableDevTools: boolean;
  };
};

/** Where the user creates the Spotify developer app whose Client ID is entered in Settings. */
export const SPOTIFY_DEVELOPER_DASHBOARD_URL = "https://developer.spotify.com/dashboard";

/** Help pages the settings window may open (settings:openHelpLink). The URLs live in src/main/ipc/settings-ipc.ts. */
export type HelpLinkId =
  "spotifyDeveloperDashboard" | "spotifyAudioQuality" | "equalizerApo" | "lastFmApiAccount" | "listenBrainzToken" | "discordDeveloperPortal";

/** An audio output reported by the built-in engine window (settings: audioOutput:list). */
export type AudioOutputDevice = {
  /** Chromium media device ID, valid only inside the engine window's origin and session. */
  deviceId: string;
  label: string;
};

export type AudioOutputList = {
  /** False when there is no engine to ask (engine disabled or not running yet). */
  available: boolean;
  devices: AudioOutputDevice[];
};

/** What the settings window may read. Secrets are replaced by has* flags. */
export type SettingsSnapshot = Pick<
  StoreSchema,
  "general" | "appearance" | "playback" | "engine" | "audio" | "shortcuts" | "lyrics" | "history" | "sleepTimer" | "ambient"
> & {
  connect: Omit<StoreSchema["connect"], "refreshToken"> & { hasRefreshToken: boolean };
  integrations: Omit<StoreSchema["integrations"], "companionServerAuthTokens" | "listenBrainzToken" | "lastFmSessionKey" | "lastFmApiSecret"> & {
    hasListenBrainzToken: boolean;
    hasLastFmSession: boolean;
    hasLastFmApiSecret: boolean;
  };
};

export type UpdateState = "disabled" | "idle" | "checking" | "current" | "downloading" | "ready" | "restarting" | "error";

export type ConnectStatus = {
  state: "signedOut" | "signingIn" | "signedIn" | "error";
  displayName?: string;
  product?: string;
  message?: string;
  /** While signed in: why playback cannot be controlled right now (see spotify-api/account.ts). */
  issue?: "noActiveDevice" | "launchingApp" | "premiumRequired" | "forbidden" | "rateLimited" | "quotaExceeded";
  /**
   * While signed in: the granted scopes lack ENGINE_SCOPES (sessions from before the built-in engine). Remote control
   * keeps working; the UI should offer "Sign in again to enable the built-in player" (connect:signIn).
   */
  needsConsent?: boolean;
};

/** Widevine CDM (castlabs ECS components API), required by the built-in engine. */
export type WidevineStatus = {
  state: "pending" | "ready" | "error" | "unsupported";
  version?: string;
  message?: string;
};

export type MemoryStoreSchema = {
  discordPresenceConnectionFailed: boolean;
  shortcutsPlayPauseRegisterFailed: boolean;
  shortcutsNextRegisterFailed: boolean;
  shortcutsPreviousRegisterFailed: boolean;
  shortcutsToggleLikeRegisterFailed: boolean;
  shortcutsVolumeUpRegisterFailed: boolean;
  shortcutsVolumeDownRegisterFailed: boolean;
  shortcutsShuffleRegisterFailed: boolean;
  shortcutsRepeatRegisterFailed: boolean;
  shortcutsNavigateBackRegisterFailed: boolean;
  shortcutsNavigateForwardRegisterFailed: boolean;
  companionServerAuthWindowEnabled: boolean;
  safeStorageAvailable: boolean;
  updateState: UpdateState;
  connectStatus: ConnectStatus;
  widevineStatus: WidevineStatus;
  /** The built-in engine (src/main/engine). */
  engineStatus: EngineStatus;
};
