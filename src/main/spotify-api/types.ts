// Response shapes of the Spotify Web API (https://developer.spotify.com/documentation/web-api), trimmed to
// the fields Spotlight reads. Everything is optional-friendly because Spotify omits or nulls fields for local
// files, unavailable items, restricted (Personal tier) apps and podcasts. Mapping code must not trust any field.

export type ApiImage = {
  url: string;
  width?: number | null;
  height?: number | null;
};

export type ApiSimpleArtist = {
  id?: string | null;
  uri?: string | null;
  name?: string | null;
};

export type ApiArtist = ApiSimpleArtist & {
  images?: ApiImage[] | null;
  genres?: string[] | null;
};

export type ApiSimpleAlbum = {
  id?: string | null;
  uri?: string | null;
  name?: string | null;
  album_type?: string | null;
  images?: ApiImage[] | null;
  artists?: ApiSimpleArtist[] | null;
  release_date?: string | null;
};

export type ApiTrack = {
  type: "track";
  id?: string | null;
  uri?: string | null;
  name?: string | null;
  duration_ms?: number | null;
  explicit?: boolean | null;
  is_local?: boolean | null;
  artists?: ApiSimpleArtist[] | null;
  album?: ApiSimpleAlbum | null;
};

export type ApiShow = {
  id?: string | null;
  uri?: string | null;
  name?: string | null;
  publisher?: string | null;
  images?: ApiImage[] | null;
};

export type ApiEpisode = {
  type: "episode";
  id?: string | null;
  uri?: string | null;
  name?: string | null;
  duration_ms?: number | null;
  explicit?: boolean | null;
  images?: ApiImage[] | null;
  show?: ApiShow | null;
};

export type ApiPlayable = ApiTrack | ApiEpisode;

export type ApiDevice = {
  id?: string | null;
  is_active?: boolean | null;
  is_private_session?: boolean | null;
  is_restricted?: boolean | null;
  name?: string | null;
  type?: string | null;
  volume_percent?: number | null;
  supports_volume?: boolean | null;
};

export type ApiRepeatState = "off" | "track" | "context";

/** GET /me/player (Get Playback State). 204 (null here) when nothing is playing anywhere. */
export type ApiPlaybackState = {
  device?: ApiDevice | null;
  repeat_state?: ApiRepeatState | null;
  shuffle_state?: boolean | null;
  context?: { type?: string | null; uri?: string | null } | null;
  timestamp?: number | null;
  progress_ms?: number | null;
  is_playing?: boolean | null;
  item?: ApiPlayable | null;
  currently_playing_type?: "track" | "episode" | "ad" | "unknown" | null;
  actions?: { disallows?: Record<string, boolean | undefined> | null } | null;
};

/** GET /me/player/queue */
export type ApiQueue = {
  currently_playing?: ApiPlayable | null;
  queue?: (ApiPlayable | null)[] | null;
};

export type ApiPaging<T> = {
  items?: (T | null)[] | null;
  total?: number | null;
  next?: string | null;
  limit?: number | null;
  offset?: number | null;
};

export type ApiCursorPaging<T> = {
  items?: (T | null)[] | null;
  next?: string | null;
  cursors?: { after?: string | null; before?: string | null } | null;
};

export type ApiSimplePlaylist = {
  id?: string | null;
  uri?: string | null;
  name?: string | null;
  description?: string | null;
  images?: ApiImage[] | null;
  owner?: { id?: string | null; display_name?: string | null } | null;
  /** Renamed from `tracks` in February 2026. Older responses may still use `tracks`. */
  items?: { total?: number | null } | null;
  tracks?: { total?: number | null } | null;
};

/** GET /playlists/{id}/items. The February 2026 API calls the entry `item`; older responses used `track`. */
export type ApiPlaylistItem = { added_at?: string | null; item?: ApiPlayable | null; track?: ApiPlayable | null; is_local?: boolean | null };

export type ApiSavedTrack = { added_at?: string | null; track?: ApiTrack | null };

export type ApiSavedAlbum = { added_at?: string | null; album?: ApiSimpleAlbum | null };

export type ApiPlayHistory = { track?: ApiTrack | null; played_at?: string | null; context?: { uri?: string | null; type?: string | null } | null };

/** GET /me. Personal tier apps no longer receive product, country or email (February 2026). */
export type ApiUser = {
  id?: string | null;
  display_name?: string | null;
  product?: string | null;
  account_id?: string | null;
};

export type ApiSearchResponse = {
  tracks?: ApiPaging<ApiTrack> | null;
  artists?: ApiPaging<ApiArtist> | null;
  albums?: ApiPaging<ApiSimpleAlbum> | null;
  playlists?: ApiPaging<ApiSimplePlaylist> | null;
  shows?: ApiPaging<ApiShow> | null;
  episodes?: ApiPaging<ApiEpisode> | null;
};

/** POST https://accounts.spotify.com/api/token */
export type ApiTokenResponse = {
  access_token?: string;
  token_type?: string;
  scope?: string;
  expires_in?: number;
  refresh_token?: string;
};
