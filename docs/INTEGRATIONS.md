# Integrations

Every integration reads the provider-neutral `PlayerSnapshot` from `src/main/player-state-store`, so each one works the same in built-in (web) mode and Connect mode unless this page says otherwise. Code: `src/main/integrations/**`; shared types: `src/shared/integrations/**`; settings IPC: `src/main/ipc/integrations-ipc.ts`.

| Integration | Setting(s) | Web mode | Connect mode |
| --- | --- | --- | --- |
| Companion server (Stream Deck) | `integrations.companionServerEnabled` | yes | yes |
| Discord Rich Presence | `integrations.discordPresenceEnabled`, `discordShowPlaybackButton`, `discordActivityDisplay`, `discordClientId` | yes | yes |
| ListenBrainz | `integrations.listenBrainzEnabled` + token | yes | yes |
| Last.fm | `integrations.lastFmEnabled` + API account + sign-in | yes | yes (see the double-scrobble note) |
| Now-playing export (OBS) | `integrations.nowPlayingExportEnabled` | yes | yes |
| Desktop notifications | `general.showNotificationOnSongChange` | yes | yes |
| Custom CSS | `appearance.customCSSEnabled`, `customCSSPath` | yes | no (no web player) |
| Media keys / SMTC | none (web), `integrations.connectMediaKeysEnabled` (Connect) | automatic | opt-in |

## Companion server

Local REST + Socket.IO API on `127.0.0.1:9873` with pairing. See [COMPANION-API.md](COMPANION-API.md).

## Discord Rich Presence

The integration shows a **Listening** activity, like Spotify's own presence:

- track title (links to the track on open.spotify.com)
- artists
- album art: the Spotify image URL, or the `spotlight-logo` asset when the URL is too long
- album name (links to the album)
- start and end timestamps while playing, so Discord draws a progress bar
- a play or pause badge
- an optional **Listen on Spotify** button

When paused, the timestamps are removed. After 30 seconds of pause, the activity is cleared. `discordActivityDisplay` picks what the member list shows: 0 is the application name, 1 the artist (default) and 2 the track.

**Application id.** Discord shows activities under a Discord *application*, and the application's name is what appears in "Listening to …". Spotlight Desktop cannot use YouTube Music Desktop's application, so:

1. The id built into the app is `DISCORD_CLIENT_ID` in `src/main/integrations/discord-presence/client-id.ts`. It is empty until a "Spotlight Desktop" application is registered at <https://discord.com/developers/applications>. Upload the Rich Presence art assets `spotlight-logo`, `play-border` and `pause-border` to that application.
2. Users can override the built-in id with the setting `integrations.discordClientId` (17–20 digits, validated in `mergeSettings`). For example, they can register their own application called "Spotify" so Discord reads "Listening to Spotify". Changing the setting reconnects straight away.
3. When both are empty, the integration stays idle and logs `Discord presence has no application id configured`.

The presence connects over Discord's local IPC pipe (`minimal-discord-client`). It retries with backoff (5 s doubling to 60 s) for as long as the setting is on. `discordPresenceConnectionFailed` in the memory store reports a failed connection.

## Scrobbling

Both scrobblers use the same rule (`scrobbleThresholdReached` in `listening-session.ts`): the track is longer than 30 seconds, and it has really been listened to for half its length or 4 minutes, whichever comes first. `ListeningSession` counts only observed playback. Seeks, pauses, buffering and sleep do not count, and a repeat of the same track starts a new play. Podcast episodes (`track.kind === "episode"`) are not scrobbled. Each play sends a "now playing" update once, then one scrobble, with the time the play started.

### ListenBrainz

The user token is set through `listenBrainz:setToken` and stored with `safeStorage`. Listens include the open.spotify.com track and album URLs. `media_player` is "Spotify" in Connect mode (the official app plays the audio) and "Spotlight Desktop" in web mode.

### Last.fm

Last.fm needs an API account, and Spotlight Desktop does not ship one, so each user creates their own:

1. Create an API account at <https://www.last.fm/api/account/create> (any name; the callback URL can be empty).
2. In Settings, paste the **API key** and **shared secret**. The settings window calls `lastFm:setCredentials(apiKey, apiSecret)`. Both are 32 hex characters. The key is stored in clear text (`integrations.lastFmApiKey`; Last.fm treats it as public). The secret is encrypted with `safeStorage` (`integrations.lastFmApiSecret`). Settings only sees `hasLastFmApiSecret`.
3. **Sign in** calls `lastFm:signIn`, which runs Last.fm's desktop authentication:
   - `auth.getToken`
   - open `https://www.last.fm/api/auth/?api_key=…&token=…` in the default browser
   - poll `auth.getSession` every 3 seconds for up to 5 minutes

   The resulting session key is stored encrypted in `integrations.lastFmSessionKey`, and the user name in `lastFmUsername`. The result is a `LastFmSignInResult` (`src/shared/integrations/lastfm.ts`). `lastFm:cancelSignIn` stops waiting. The app never sees the user's Last.fm password.
4. `lastFm:signOut` forgets the session. `lastFm:setCredentials(null)` forgets the API account too. Saving a different API key also signs out, because a session belongs to one key.

Scrobbles use the primary artist, as Spotify's own Last.fm scrobbler does, plus the track, album and duration. Failed scrobbles caused by network errors, service errors or rate limits are kept in memory (at most 200, none older than 14 days). They are sent in batches of 50 with the next scrobble, or after a 60-second retry. If Last.fm reports the session as invalid (access revoked), the session is cleared and the user has to sign in again.

**Connect mode note.** The official Spotify app can scrobble to Last.fm itself (Spotify settings → Social → Connect to Last.fm). If both are on, every play is scrobbled twice. Settings should show `LASTFM_CONNECT_MODE_NOTE` next to the Last.fm option.

## Now-playing export (OBS)

When `integrations.nowPlayingExportEnabled` is on, these files are kept up to date in `Documents/Spotlight Desktop/`:

| File | Content |
| --- | --- |
| `now-playing.txt` | `Artist — Title`, or empty when nothing is playing. Use it for an OBS Text source ("Read from file"). |
| `now-playing.json` | `title`, `artist`, `artists[]`, `album`, `uri`, `url`, `artwork` (URL), `artworkFile` (path), `duration` and `progress` (seconds), `playing`, `kind`, `provider`, `device`, `updatedAt` |
| `now-playing-artwork.jpg` | The current cover (about 640 px), for an OBS Image source. Removed when nothing is playing. |

How the files are written:

- Every write is atomic (a temporary file, then a rename).
- Unchanged state is not rewritten.
- The JSON is updated at most once per second, and always ends with the latest state (for example, a pause).
- Artwork is only downloaded from Spotify image hosts (`*.scdn.co`, `*.spotifycdn.com`) over https, up to 2 MB.

## Desktop notifications

`general.showNotificationOnSongChange` shows a silent toast when a new track starts playing, with the title, artists, album and cover (the same artwork host rules as above). A new toast replaces the previous one. On Windows the toasts use the app's AppUserModelID.

## Custom CSS

`appearance.customCSSEnabled` and `customCSSPath` (an absolute local `.css` file, up to 2 MB) inject the stylesheet into the built-in open.spotify.com player view. The file is watched and reloaded when it changes. It only applies in web mode, because Connect mode has no web player. The app's own UI uses themes instead. The CSS is only inserted into pages that pass `isPlayerPage`, so it never reaches sign-in pages.

## Media keys and Windows SMTC

- **Web mode.** The Spotify web player publishes `navigator.mediaSession`. Chromium passes it to the system media controls: SMTC on Windows (title, artist, art, buttons), MPRIS on Linux, and Now Playing on macOS. Hardware media keys are routed back to the player. Nothing is registered by Spotlight, and the `HardwareMediaKeyHandling` feature must stay enabled.
- **Connect mode.** Spotlight plays no audio itself. The official Spotify app already owns SMTC and the media keys, and its actions reach Spotlight through the Web API. Spotlight therefore leaves the keys alone by default, because taking them as well would toggle playback twice. With `integrations.connectMediaKeysEnabled` on, `MediaPlayPause`, `MediaNextTrack`, `MediaPreviousTrack` and `MediaStop` are registered as global shortcuts that send commands through the `PlaybackManager`. Use this when controlling a speaker or phone while the official app is not running on this computer.
- **User shortcuts** (Settings → Shortcuts) work in both modes and take precedence. A media key that is already bound to one of them is left alone.
- The taskbar thumbnail buttons and the taskbar progress bar (in `application.ts`) also work in both modes.

## Settings window channels (`window.spotlight`)

| Preload member | Channel |
| --- | --- |
| `setListenBrainzToken(token \| null)` | `listenBrainz:setToken` |
| `lastFm.setCredentials(apiKey \| null, apiSecret?)` | `lastFm:setCredentials` |
| `lastFm.signIn()` | `lastFm:signIn` → `LastFmSignInResult` |
| `lastFm.cancelSignIn()` | `lastFm:cancelSignIn` |
| `lastFm.signOut()` | `lastFm:signOut` |

Every handler accepts calls from the settings window only. Secrets are never returned.
