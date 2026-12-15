// Minimal copies of the companion API v2 types (src/shared/playback.ts in the app).
// The plugin is built separately from the app, so it keeps its own copy of the
// fields it reads. Unknown fields are ignored.

export type PlaybackState = "unknown" | "paused" | "playing" | "buffering";
export type RepeatMode = "off" | "context" | "track";

export type Artwork = { url: string; width?: number | null; height?: number | null };

export type Track = {
  id?: string;
  uri?: string;
  title: string;
  artists: string[];
  album?: string;
  artworkUrl?: string | null;
  artwork?: Artwork[];
  durationMs: number;
  liked?: boolean | null;
  kind?: "track" | "episode";
};

export type PlayerSnapshot = {
  provider: string;
  track: Track | null;
  state: PlaybackState;
  progressMs: number;
  progressUpdatedAt: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  device?: { id?: string | null; name: string; type?: string } | null;
  /** Added by the companion server: Date.now() on the app side when the snapshot was sent. */
  serverTime?: number;
};

export type PlayerCommand =
  | { type: "playPause" }
  | { type: "next" }
  | { type: "previous" }
  | { type: "seekTo"; positionMs: number }
  | { type: "setVolume"; volume: number }
  | { type: "volumeUp"; step?: number }
  | { type: "volumeDown"; step?: number }
  | { type: "mute" }
  | { type: "unmute" }
  | { type: "toggleShuffle" }
  | { type: "cycleRepeat" }
  | { type: "toggleLike" };

/** Connection state shown on keys and in the property inspector. */
export type ConnectionStatus = "unpaired" | "connecting" | "connected" | "disconnected" | "unauthorized" | "pairing";

/** Plugin-wide settings, stored in the Stream Deck global settings. The property inspector never receives the token. */
export type GlobalSettings = {
  host?: string;
  port?: number;
  token?: string;
};
