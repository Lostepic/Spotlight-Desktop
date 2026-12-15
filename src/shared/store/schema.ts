import type { PlaybackProviderId } from "../playback";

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
    /** "web" = built-in Spotify web player, "connect" = control the official app / a Connect device. */
    mode: PlaybackProviderId;
    continueWhereYouLeftOff: boolean;
    continueWhereYouLeftOffPaused: boolean;
    enableSpeakerFill: boolean;
    progressInTaskbar: boolean;
    /**
     * Output device for the built-in web player (HTMLMediaElement.setSinkId id, as enumerated inside the
     * player view's origin). null = system default. Applied by src/main/audio-output.ts. Not used in connect mode.
     */
    audioOutputDeviceId: string | null;
  };
  connect: {
    /** Client ID of the user's own Spotify developer app. Public value, not a secret. */
    clientId: string;
    /** safeStorage-encrypted (hex) OAuth refresh token. Never exposed to renderers. */
    refreshToken: string | null;
    /** Connect device to target when nothing is active. */
    preferredDeviceId: string | null;
    /** When connect mode starts (or a command arrives) and no device is active, transfer playback to preferredDeviceId (or this computer's app). */
    autoTransfer: boolean;
    /** Launch the official Spotify app (spotify: URI) when connect mode starts and no device is available. */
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
    /** Connect mode: also answer hardware media keys (for when the official app is not running on this PC). */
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
    navigateBack: string;
    navigateForward: string;
  };
  state: {
    /** Last open.spotify.com page in the built-in player. */
    lastUrl: string;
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

/** An audio output reported by the built-in web player view (settings: audioOutput:list). */
export type AudioOutputDevice = {
  /** Chromium media device ID, valid only inside the player view's origin and partition. */
  deviceId: string;
  label: string;
};

export type AudioOutputList = {
  /** False when there is no player view to ask (connect mode, view not loaded yet). */
  available: boolean;
  devices: AudioOutputDevice[];
};

/** What the settings window may read. Secrets are replaced by has* flags. */
export type SettingsSnapshot = Pick<StoreSchema, "general" | "appearance" | "playback" | "shortcuts" | "lyrics" | "history" | "sleepTimer" | "ambient"> & {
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
  /** Connect mode, while signed in: why playback cannot be controlled right now (see spotify-api/account.ts). */
  issue?: "noActiveDevice" | "launchingApp" | "premiumRequired" | "forbidden" | "rateLimited" | "quotaExceeded";
};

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
  playbackMode: PlaybackProviderId;
  connectStatus: ConnectStatus;
  widevineStatus: WidevineStatus;
  playerViewLoadTimedout: boolean;
  playerViewLoading: boolean;
  playerViewLoadingError: boolean;
  playerViewLoadingStatus: string;
  playerViewUnresponsive: boolean;
};
