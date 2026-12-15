# Integrations

Every integration reads the provider-neutral `PlayerSnapshot` from `src/main/player-state-store`, so each one works the same whether the built-in engine or another Spotify Connect device is playing, unless this page says otherwise. Code: `src/main/integrations/**`; shared types: `src/shared/integrations/**`; settings IPC: `src/main/ipc/integrations-ipc.ts`.

| Integration | Setting(s) | Built-in engine | Other Connect device |
| --- | --- | --- | --- |
| Companion server (Stream Deck) | `integrations.companionServerEnabled` | yes | yes |
| Discord Rich Presence | `integrations.discordPresenceEnabled`, `discordShowPlaybackButton`, `discordActivityDisplay`, `discordShowPaused`, `discordClientId` | yes | yes |
| ListenBrainz | `integrations.listenBrainzEnabled` + token | yes | yes |
| Last.fm | `integrations.lastFmEnabled` + API account + sign-in | yes | yes (see the double-scrobble note) |
| Now-playing export (OBS) | `integrations.nowPlayingExportEnabled` | yes | yes |
| Desktop notifications | `general.showNotificationOnSongChange` | yes | yes |
| Custom CSS (main window) | `appearance.customCSSEnabled`, `customCSSPath` | yes | yes |
| Media keys / SMTC | none (engine media session), `integrations.connectMediaKeysEnabled` (other devices) | automatic | opt-in |

## Companion server

Local REST + Socket.IO API on `127.0.0.1:9873` with pairing. See [COMPANION-API.md](COMPANION-API.md). Its v1 API keeps the JSON shape of YTM Desktop, so plugins written for YTM Desktop work after changing the port from 9863 to 9873 (see [Coming from YTM Desktop](USER-GUIDE.md#coming-from-ytm-desktop)). Problems connecting: [Troubleshooting](TROUBLESHOOTING.md#stream-deck-or-companion-cannot-connect-port-9873).

## Discord Rich Presence

Code: `src/main/integrations/discord-presence/` (`index.ts` lifecycle and status, `activity.ts` payload, `throttle.ts` rate limit, `minimal-discord-client/` the IPC client). It behaves the same for every device because it only reads the provider-neutral `PlayerSnapshot`.

### Activity

A **Listening** activity (`type: 2`), like Spotify's own presence:

| Field | Value |
| --- | --- |
| `details` | track or episode title, linked (`details_url`) to `https://open.spotify.com/track/<id>` (or `/episode/`) |
| `state` | artists; for episodes the show name. `Paused · <artists>` while paused (only with `discordShowPaused`) |
| `status_display_type` | `discordActivityDisplay`: 0 the application name, 1 the state = artists (default), 2 the details = title. This is what the member list shows after "Listening to" |
| `assets.large_image` | the album art's https URL itself (Discord accepts external image URLs up to 256 characters), else the `spotlight` asset |
| `assets.large_text` / `large_url` | album (or show) name / the album on open.spotify.com |
| `assets.small_image` | the `spotlight` asset as a badge on the artwork ("Spotlight Desktop" or "Paused"); omitted when the large image is already the logo |
| `timestamps` | `start`/`end` in Unix ms while playing, so Discord draws a progress bar. Progress is interpolated from `progressUpdatedAt`. A jump of more than 2 s (a seek) moves the bar; smaller sampling jitter does not resend anything. Omitted while paused |
| `buttons` | **Open in Spotify** (`discordShowPlaybackButton`), only when the provider knows the real track or episode id; otherwise there is no button and no `details_url` |

Text fields are whitespace-collapsed, truncated to 128 characters with "…" (never splitting a surrogate pair), and 1-character strings are padded to Discord's 2-character minimum.

**Pause and stop.** With `discordShowPaused` off (default), pausing clears the activity. With it on, the activity stays, marked "Paused", without timestamps. Stopping (no track) always clears it. Buffering keeps the progress bar.

**Rate limit.** Discord accepts 5 activity updates per 20 seconds. `ActivityThrottle` waits 750 ms to merge bursts, then sends only the newest payload, never more than 5 per sliding 20-second window, and skips payloads identical to the last one sent. A pause that is undone within the merge window sends nothing.

### Connection

`minimal-discord-client` connects to Discord's local IPC endpoint: `\\?\pipe\discord-ipc-0` to `-9` on Windows; on Linux and macOS `discord-ipc-N` in `$XDG_RUNTIME_DIR`, `$TMPDIR`, `$TMP`, `$TEMP` and `/tmp`, plus the Flatpak (`app/com.discordapp.Discord`, Canary, PTB, Vesktop) and Snap (`snap.discord`) subdirectories when present. It sends handshake v1 (`{ v: 1, client_id }`) and only counts as connected after Discord's `READY` dispatch. PINGs are answered with PONG. Closing the pipe removes the activity on Discord's side.

| Status (`DiscordPresenceStatus`) | Meaning | Retry |
| --- | --- | --- |
| `disabled` | integration off | none |
| `no-client-id` | neither the setting nor `DISCORD_CLIENT_ID` is set | none |
| `connecting` | first attempt | |
| `connected` | `READY` received | |
| `not-running` | no Discord answered, or Discord quit | 5 s, doubling to 60 s, for as long as the setting is on |
| `invalid-client-id` | Discord closed the handshake with code 4000 "Invalid Client ID" | every 5 minutes |

The memory-store flag `discordPresenceConnectionFailed` is true for `not-running` and `invalid-client-id`.

**IPC** (`src/main/ipc/integrations-ipc.ts`, settings window only): `discord:getStatus` (invoke, returns the status), `discord:testPresence` (invoke, returns `DiscordTestResult`: shows a sample activity for 10 seconds, then the real one; while the integration is off it uses a short-lived connection with `integrations.discordClientId` or the built-in id), `discord:retry` (send, reconnect now), and `discord:statusChanged` (main to settings, pushed on every change). Types and status texts are in `src/shared/integrations/discord.ts`.

### Discord application

Discord shows activities under a Discord *application*. Its name is what "Listening to …" shows when `discordActivityDisplay` is 0. Spotlight Desktop cannot use YouTube Music Desktop's application.

To create it (maintainers for the built-in id, or any user for their own):

1. At <https://discord.com/developers/applications> choose **New Application** and name it **Spotlight Desktop**.
2. Under **Rich Presence → Art Assets**, upload `config/icons/spotlight-1024.png` and name the asset `spotlight` (Discord needs at least 512 × 512; asset names are lower case). It may take a few minutes before Discord serves a new asset. No other assets are needed: album art is sent as a URL.
3. Copy the **Application ID** from **General Information**. It is public, not a secret.
4. Put it in **one** of these places:
   - built-in: `DISCORD_CLIENT_ID` in `src/main/integrations/discord-presence/client-id.ts`, for every user of the build;
   - per user: **Settings → Discord & scrobbling → Discord application ID**, stored as `integrations.discordClientId` (17–20 digits, validated in `mergeSettings`). It overrides the built-in id, and changing it reconnects straight away.
5. Turn on **Discord rich presence** and press **Test presence**.

`tests/discord.cjs` runs a fake Discord server on a real named pipe (a Unix socket elsewhere) and checks the handshake, payload shape, PING/PONG, throttling, seek handling, clearing on pause and stop, paused presence, reconnecting after Discord restarts, invalid ids and the test action. Against the real Discord client, a handshake with an unknown id was confirmed to close with code 4000 "Invalid Client ID".

## Scrobbling

Both scrobblers use the same rule (`scrobbleThresholdReached` in `listening-session.ts`): the track is longer than 30 seconds, and it has really been listened to for half its length or 4 minutes, whichever comes first. `ListeningSession` counts only observed playback. Seeks, pauses, buffering and sleep do not count, and a repeat of the same track starts a new play. Podcast episodes (`track.kind === "episode"`) are not scrobbled. Each play sends a "now playing" update once, then one scrobble, with the time the play started.

### ListenBrainz

The user token is set through `listenBrainz:setToken` and stored with `safeStorage`. Listens include the open.spotify.com track and album URLs. `media_player` is "Spotlight Desktop" while the built-in engine plays (`device.isEngine`) and "Spotify" for any other Connect device.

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

**Official app note.** When playback is on the official Spotify app, it can scrobble to Last.fm itself (Spotify settings → Social → Connect to Last.fm). If both are on, every play is scrobbled twice. Settings should show `LASTFM_CONNECT_MODE_NOTE` next to the Last.fm option.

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

`appearance.customCSSEnabled` and `customCSSPath` (an absolute local `.css` file, up to 2 MB) inject the stylesheet into Spotlight's own main window (`src/main/integrations/custom-css/`). The file is watched and reloaded when it changes, and re-inserted after each main-window load. Themes remain the supported way to restyle the app; custom CSS may break between releases.

## Media keys and Windows SMTC

- **Built-in engine.** The Web Playback SDK in the hidden engine window publishes `navigator.mediaSession` (`enableMediaSession`). Chromium passes it to the system media controls: SMTC on Windows (title, artist, art, buttons), MPRIS on Linux, and Now Playing on macOS. Hardware media keys are routed back to the SDK. Nothing is registered by Spotlight, and the `HardwareMediaKeyHandling` feature must stay enabled. The main window never plays media, so nothing competes with it.
- **Other Connect devices.** The official Spotify app already owns SMTC and the media keys on its computer, and its actions reach Spotlight through the Web API. Spotlight therefore leaves the keys alone by default, because taking them as well would toggle playback twice. With `integrations.connectMediaKeysEnabled` on, `MediaPlayPause`, `MediaNextTrack`, `MediaPreviousTrack` and `MediaStop` are registered as global shortcuts that send commands through the `PlaybackManager`. Use this when controlling a speaker or phone while the official app is not running on this computer.
- **User shortcuts** (Settings → Shortcuts) work for every device and take precedence. A media key that is already bound to one of them is left alone.
- The taskbar thumbnail buttons and the taskbar progress bar (in `application.ts`) also work for every device.

## Settings window channels (`window.spotlight`)

| Preload member | Channel |
| --- | --- |
| `setListenBrainzToken(token \| null)` | `listenBrainz:setToken` |
| `lastFm.setCredentials(apiKey \| null, apiSecret?)` | `lastFm:setCredentials` |
| `lastFm.signIn()` | `lastFm:signIn` → `LastFmSignInResult` |
| `lastFm.cancelSignIn()` | `lastFm:cancelSignIn` |
| `lastFm.signOut()` | `lastFm:signOut` |

Every handler accepts calls from the settings window only. Secrets are never returned.
