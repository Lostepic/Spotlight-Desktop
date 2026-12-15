import type { PlaybackProviderId } from "../playback";

export enum TrayIconStyle {
  Auto = 0,
  White = 1,
  Black = 2
}

export enum ThemePreset {
  Midnight = 0,
  OLED = 1,
  Ocean = 2,
  Violet = 3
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
  };
  playback: {
    /** "web" = built-in Spotify web player, "connect" = control the official app / a Connect device. */
    mode: PlaybackProviderId;
    continueWhereYouLeftOff: boolean;
    continueWhereYouLeftOffPaused: boolean;
    enableSpeakerFill: boolean;
    progressInTaskbar: boolean;
    /** Output device for the built-in web player (HTMLMediaElement.setSinkId id). null = system default. */
    audioOutputDeviceId: string | null;
  };
  connect: {
    /** Client ID of the user's own Spotify developer app. Public value, not a secret. */
    clientId: string;
    /** safeStorage-encrypted (hex) OAuth refresh token. Never exposed to renderers. */
    refreshToken: string | null;
    /** Connect device to target when nothing is active. */
    preferredDeviceId: string | null;
  };
  integrations: {
    companionServerEnabled: boolean;
    companionServerAuthTokens: string | null; // array[object] | Encrypted for security
    companionServerCORSWildcardEnabled: boolean;
    discordPresenceEnabled: boolean;
    discordShowPlaybackButton: boolean;
    discordActivityDisplay: number;
    nowPlayingExportEnabled: boolean;
    listenBrainzEnabled: boolean;
    listenBrainzToken: string | null;
    lastFmEnabled: boolean;
    /** safeStorage-encrypted (hex) Last.fm session key. Never exposed to renderers. */
    lastFmSessionKey: string | null;
    lastFmUsername: string | null;
    pluginManagerEnabled: boolean;
    pluginPermissionGrants: Record<string, string[]>;
    localTelemetryEnabled: boolean;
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

/** What the settings window may read. Secrets are replaced by has* flags. */
export type SettingsSnapshot = Pick<StoreSchema, "general" | "appearance" | "playback" | "shortcuts"> & {
  connect: Omit<StoreSchema["connect"], "refreshToken"> & { hasRefreshToken: boolean };
  integrations: Omit<StoreSchema["integrations"], "companionServerAuthTokens" | "listenBrainzToken" | "lastFmSessionKey"> & {
    hasListenBrainzToken: boolean;
    hasLastFmSession: boolean;
  };
};

export type UpdateState = "disabled" | "idle" | "checking" | "current" | "downloading" | "ready" | "restarting" | "error";

export type ConnectStatus = {
  state: "signedOut" | "signingIn" | "signedIn" | "error";
  displayName?: string;
  product?: string;
  message?: string;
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
