# Architecture

Spotlight Desktop is an Electron (castlabs ECS, Widevine) + Vite + Vue 3 app. This document lists the seams between areas so they can be worked on in parallel. Read it before changing playback, IPC, settings or windows.

Hard rules for every area:

- No librespot or other unofficial playback, no stream download/decryption/recording, no DRM circumvention, no blocking or skipping of Spotify ads.
- "Spotify" never appears in the product name, executable or icon. Text may say "for Spotify"; the README states the app is not affiliated with or endorsed by Spotify.
- Renderers stay sandboxed with `contextIsolation`; every `ipcMain` handler checks its sender with `context.senderIs(event, kind)` (or `isPlayerViewSender`); the player view only navigates within the allow-list in `src/main/music-access.ts`; secrets are stored with `safeStorage` and never sent to renderers.

## Processes and windows

| Piece | Path | Notes |
| --- | --- | --- |
| Entry / installer callbacks | `src/main/index.ts`, `src/main/windows-install.ts` | Squirrel install dir `spotlight_desktop`, exe `spotlight-desktop.exe`, protocol `spotlight://` |
| App shell (foundation) | `src/main/application.ts` | Windows, player view lifecycle, tray, taskbar, shortcuts, updater, IPC registration |
| Shared context | `src/main/app-context.ts` | `AppContext` passed to IPC modules |
| Main window UI | `src/renderer/windows/main/**` | preload exposes `window.spotlight` (`MainWindowApi`) |
| Settings window | `src/renderer/windows/settings/**` | preload exposes `window.spotlight` (`SettingsWindowApi`) |
| Companion approval | `src/renderer/windows/authorize-companion/**` | `AuthorizeCompanionApi` |
| Player view | `src/renderer/spotifyview/preload.ts` | `WebContentsView` that loads `https://open.spotify.com/` (web mode only) |

`window.spotlight` is typed in `src/renderer/@types/global.d.ts` as `MainWindowApi & SettingsWindowApi & AuthorizeCompanionApi`.

The player view uses partition `persist:spotify` (`persist:spotify-dev` unpackaged) and a Chrome-like user agent (`src/main/playback/web-session.ts`). It is only created after `components.whenReady()` reports Widevine; status is in memory store key `widevineStatus` (`WidevineStatus`).

## Playback

```
renderer ──playback:execute──▶ PlaybackManager ──execute()──▶ active PlaybackProvider
                                     ▲                              │ emits "snapshot" (Partial<PlayerSnapshot>)
                                     └──────── playerStateStore ◀───┘ ──▶ playback:state, small display, integrations
```

- **Types**: `src/shared/playback.ts`: `PlaybackProviderId` (`"web" | "connect"`), `PlaybackState` (`unknown|paused|playing|buffering`), `RepeatMode` (`off|context|track`), `Track`, `QueueItem`, `Queue`, `PlaybackDevice`, `PlaybackContext`, `PlayerSnapshot`, `PlayerCommand`, `BrowsePage` (`home|explore|library`), `MediaItem`, `MediaSection`, `BrowseResult`, helpers `isSpotifyUri`, `emptySnapshot`, `parsePlayerCommand` (validates untrusted commands), `pickArtwork`.
- **Store**: `src/main/player-state-store/index.ts` holds one frozen `PlayerSnapshot`: `getState()`, `update(partial)` (sets `progressUpdatedAt` when `progressMs` is given), `reset(provider)`, `addEventListener(fn)` / `removeEventListener(fn)`. Only the `PlaybackManager` writes to it.
- **Provider contract**: `src/main/playback/provider.ts`: `PlaybackProvider { id; usesPlayerView; start(); stop(); execute(command); on/off("snapshot"); search?(query); browse?(page); listDevices?(); listPlaylists?(); playerViewChanged?() }`. Extend `BasePlaybackProvider` and call `this.emitSnapshot(partial)`. The `PlaybackProviderContext` gives `store`, `memoryStore`, `getPlayerView()`, `isPlayerViewSender(event)`.
- **Manager**: `src/main/playback/index.ts` (`PlaybackManager`). Follows setting `playback.mode`, stops the old provider, resets the store, starts the new one, sets memory key `playbackMode` and emits `providerChanged` (the shell then creates or disposes the player view). It normalises `volumeUp`/`volumeDown` to `setVolume` (step from `shortcuts.volumeDelta`) and `cycleRepeat` to `setRepeat` before calling the provider. Optional capabilities default to `null` / `[]`.
- **Web player provider** (`src/main/playback/web-player-provider.ts`): the track URI comes from the main-world hook reading the Now Playing widget's React props read-only (`track-identity.ts`); Widget v2 selectors are in `selectors.ts`. It talks to `src/renderer/spotifyview/preload.ts`, which reads `navigator.mediaSession`, a main-world hook (`scripts/page-hook.script.js`, CustomEvents with a random token) and the DOM (`selectors.ts`, ordered fallbacks; misses are logged once a minute as "Web player: no element matched selector set"). Channels (types in `src/renderer/spotifyview/protocol.ts`): `playerView:execute` (main → view, `PlayerCommand`), `playerView:snapshot` / `playerView:status` / `playerView:selectorMiss` (view → main), `playerView:request` / `playerView:response` (queue, output devices), `playerView:navigate`, `playerView:inputRequest` (allow-listed trusted shortcuts sent with `sendInputEvent`). All are registered in `start()`, removed in `stop()`, sender-checked with `isPlayerViewSender`, and every value is re-validated in main. Search and browse navigate the web player instead of returning data. Audio output device: setting `playback.audioOutputDeviceId`, applied by `src/main/audio-output.ts` (settings-audio) with `HTMLMediaElement.setSinkId` (no Web Audio processing of Widevine audio). Device IDs are salted per origin and partition, so they are listed and applied inside the player view: audio-output runs short scripts in its own isolated world (id 1873, never the page's main world) that enumerate `audiooutput` devices and switch every media element in the document (plus a capture `play`/`loadedmetadata` listener). It also sends `playerView:setAudioOutput` (`deviceId: string`, `""` = system default) to the view on every load and change; the spotifyview preload should apply it to any media element the page keeps outside the document. Device labels need the view's session to allow device enumeration with labels (web-session); without labels the list falls back to "Output device N".
- **Connect provider** (`src/main/playback/connect-provider.ts`): Spotify Web API with Authorization Code + PKCE, loopback redirect on `127.0.0.1`, the user's own `connect.clientId`, refresh token in `connect.refreshToken` (safeStorage). API client in `src/main/spotify-api/**`. Publishes memory key `connectStatus` (`ConnectStatus`). See [Connect](#connect).

## Connect

Connect mode controls the official Spotify app (or any Spotify Connect device) through the Spotify Web API. Spotlight plays no audio in this mode, so the official app keeps its own quality (up to lossless) and system-wide EQ (e.g. Equalizer APO) applies. No librespot, no streaming scope.

### Setting up a Spotify developer app (user steps)

1. Open https://developer.spotify.com/dashboard, sign in and choose **Create app**. Any name/description; tick **Web API**.
2. Add the redirect URI **`http://127.0.0.1:4381/callback`** exactly. Spotify does not accept `localhost`; loopback redirects must use `127.0.0.1` (or `[::1]`) with an explicit port. (PKCE requests may use another loopback port with the same path, which Spotlight falls back to when 4381 is busy.)
3. Copy the **Client ID** into Settings → Connect (`connect.clientId`). There is no client secret: PKCE never needs one.
4. New apps start on the **Personal** tier (formerly Development Mode): the app owner needs Spotify Premium and only up to 5 users added under **User Management** can sign in. Add your own account there if sign-in returns 403.
5. Press **Sign in** in Settings; the default browser opens accounts.spotify.com and returns to the loopback listener.

Scopes: `user-read-playback-state user-modify-playback-state user-read-currently-playing user-library-read user-library-modify playlist-read-private playlist-modify-private playlist-modify-public user-read-recently-played user-top-read`. The playlist-modify scopes were added in 0.2.0 (Add to playlist); older sessions must sign in again.

### Endpoints used (all available to new Personal-tier apps, checked against the 2024-2026 changelogs)

- Player: `GET /me/player` (`additional_types=track,episode`), `GET /me/player/queue`, `GET /me/player/devices`, `PUT /me/player` (transfer), `PUT /me/player/play|pause|seek|volume|shuffle|repeat`, `POST /me/player/next|previous`, `GET /me/player/recently-played`.
- Library: `GET /me/library/contains`, `PUT /me/library`, `DELETE /me/library` (February 2026 replacements for `/me/tracks/contains`, `PUT/DELETE /me/tracks`; max 40 URIs), `GET /me/playlists`, `GET /me/albums`, `POST /playlists/{id}/items` (playlist-tools.ts).
- Personalisation: `GET /me/top/tracks`, `GET /me/top/artists`. `GET /me` for the display name (Personal-tier apps no longer get `product`/`country`/`email`).
- Search: `GET /search`, `limit` capped at 10 per type (February 2026).
- Not used (restricted or removed for new apps): recommendations, related artists, audio features/analysis, featured/category playlists, `/browse/*`, artist top tracks, `/me/tracks/contains`, playlist `/tracks` paths (renamed to `/items`).

### Modules (`src/main/spotify-api/`)

| File | Purpose |
| --- | --- |
| `pkce.ts` | Pure: verifier/challenge (S256), state, `buildAuthorizeUrl`, `parseCallback`, `SPOTIFY_SCOPES`, `DEFAULT_REDIRECT_URI` (`http://127.0.0.1:4381/callback`), `isValidClientId` |
| `tokens.ts` | Pure + fetch: `exchangeCode`, `refreshAccessToken`, `parseTokenResponse` (keeps the old refresh token when Spotify does not rotate it), `needsRefresh`/`refreshDelay` (refresh 60 s before expiry), `refreshRetryDelay` (5 s doubling, max 5 min) |
| `loopback.ts` | One-shot HTTP listener bound to `127.0.0.1` only; accepts only `GET /callback` with the matching `state`; forged/unrelated requests do not end the sign-in; closes after the callback or 5 min |
| `client.ts` | `SpotifyApiClient`: typed endpoints; on 401 forces one token refresh and retries; on 429 waits `Retry-After` (≤10 s, otherwise throws `RATE_LIMITED` with `retryAfterMs`); GETs retry once on 5xx/network errors |
| `errors.ts` | `SpotifyApiError { code, status, reason, retryAfterMs }`, `mapApiError`, `describeError` (user-facing text). Codes: `NO_ACTIVE_DEVICE`, `PREMIUM_REQUIRED`, `UNAUTHORIZED`, `FORBIDDEN`, `RESTRICTED`, `NOT_FOUND`, `RATE_LIMITED`, `QUOTA_EXCEEDED`, `SERVER_ERROR`, `NETWORK`, `UNKNOWN` |
| `mapping.ts` | Pure API → shared model: `mapPlaybackState`, `mapTrack`, `mapQueue`, `mapDevice`, `mapSearch`, media items, `estimateProgress`, `progressDrifted`, `likedSongsItem` (`spotify:user:<id>:collection`) |
| `account.ts` | `SpotifyAccount` (one per app, `getSpotifyAccount(deps)`): sign-in, sign-out, token refresh timer, refresh token in `connect.refreshToken` (safeStorage hex), profile, memory key `connectStatus`. Changing `connect.clientId` signs out. A rejected refresh token (`invalid_grant`) signs out with a message |
| `index.ts` | Re-exports plus the functions below |

### Main-side API for other areas

All take `deps = { store, memoryStore }` (the app singletons) and work in either playback mode:

- `getConnectStatus(deps): ConnectStatus`
- `signInToSpotify(deps): Promise<boolean>`: opens the browser, resolves when finished. Never throws.
- `cancelSpotifySignIn(deps)`, `signOutOfSpotify(deps): boolean`
- `listSpotifyDevices(deps): Promise<PlaybackDevice[]>`, `transferSpotifyPlayback(deps, deviceId, play?)`
- `getSpotifyAccount(deps)` for anything else (`.api` is the typed client, `.on("status" | "signedIn" | "signedOut")`).

`ConnectStatus` (`src/shared/store/schema.ts`): `state` `signedOut | signingIn | signedIn | error`, `displayName?`, `product?` (usually absent for Personal-tier apps), `message?` (user-facing), `issue?` while signed in: `noActiveDevice | launchingApp | premiumRequired | forbidden | rateLimited | quotaExceeded`. The UI should show `message` when `issue` is set (e.g. a "Pick a device" button for `noActiveDevice`).

### ConnectProvider behaviour

- Polls `GET /me/player`: 1 s while playing (or just after the track's end), 5 s paused, 5/10/20/30 s backoff while nothing plays or on errors, and waits out 429s. Progress is interpolated locally: progress is only republished when the track/state changes or the sample drifts > 1.5 s, and only changed fields are emitted.
- Queue (`GET /me/player/queue`, current item at index 0) on track change and every 30 s while playing; `setQueueWatched(true)` (called through `PlaybackManager.setQueueWatched` when Small Display Up Next opens) raises that to 5 s. Liked status via `GET /me/library/contains` on track change.
- Commands: every `PlayerCommand`. `mute`/`unmute` set device volume to 0 and restore it. `toggleLike` uses `PUT/DELETE /me/library`. `playQueueIndex` plays the current context with an offset when the item belongs to it, otherwise skips forward (≤ 20) or plays the URI. `playUri` plays contexts as contexts and tracks inside `contextUri` with an offset. `transferToDevice` also stores `connect.preferredDeviceId`.
- No active device: if `connect.autoTransfer` (default true) a command transfers to `preferredDeviceId` → active → a Computer → any unrestricted device and retries (play endpoints target the device directly). If there is no device at all, play-type commands launch the official app (`shell.openExternal("spotify:")`) and transfer once it registers (up to 30 s). At start, with nothing playing, it transfers (autoTransfer) or launches the app (`connect.launchOfficialApp`, default false).
- Search: tracks, artists, albums, playlists (10 each). Browse: `home` = recently played, on repeat (top tracks short term), top artists, your playlists; `explore` = top artists (recent), top songs 6 months, all-time favourites (Spotify's browse endpoints are unavailable to new apps); `library` = Liked Songs + playlists, saved albums. Signed out returns an empty result whose title asks the user to sign in.
- `audioQuality` is "Set by the Spotify app (up to lossless)".

## IPC channels

Registered in `application.ts` (foundation) and `src/main/ipc/*.ts` (one module per area, each `registerXIpc(context: AppContext)`).

| Module | Channels |
| --- | --- |
| `application.ts` | `mainWindow:minimize/maximize/restore/close/requestWindowState`, push `mainWindow:stateChanged`; `settingsWindow:open/minimize/maximize/restore/close/restartapplication`, push `settingsWindow:stateChanged`; `playerView:loaded`, `playerView:switchFocus` (`"main" \| "player"`), `playerView:navigateDefault`, `playerView:recreate`, `playerView:openCurrentSongInBrowser`; `app:getVersion`, `app:openRepository`, `app:openReleases`, `app:checkForUpdates`, `app:restartApplicationForUpdate` |
| `ipc/playback-ipc.ts` | `playback:execute` (send, main), `playback:getState`, `playback:search` (≤200 chars), `playback:browse`, `playback:listDevices`, push `playback:state` |
| `ipc/settings-ipc.ts` | `settings:get`, `settings:set` (individual keys only), `settings:setMany`, push `settings:stateChanged`; `memoryStore:subscribe`, `memoryStore:set` (only `companionServerAuthWindowEnabled`), push `memoryStore:stateChanged`; `companions:list`, `companions:revoke`, push `companions:changed`; `plugins:list`; `settings:transferPlayback` (connect mode, via `PlaybackManager.execute({type: "transferToDevice"})`), `settings:openSpotifyApp` (`spotify:`), `settings:openHelpLink` (fixed `HelpLinkId` allow-list), `settings:getRedirectUri` / `settings:copyRedirectUri` (`DEFAULT_REDIRECT_URI` from `spotify-api/pkce.ts`) |
| `audio-output.ts` (registered by settings-ipc) | `audioOutput:list` (settings → `AudioOutputList`); listens to `playerView:loaded`; sends `playerView:setAudioOutput` to the view |
| `ipc/connect-ipc.ts` | `connect:getStatus`, `connect:signIn` (resolves when the browser sign-in finishes), `connect:cancelSignIn`, `connect:signOut` |
| `ipc/integrations-ipc.ts` | `listenBrainz:setToken`, `lastFm:setCredentials`, `lastFm:signIn`, `lastFm:cancelSignIn` (send), `lastFm:signOut`; see `docs/INTEGRATIONS.md` |
| `small-display.ts` (appearance) | `appearance:chooseTheme` (native theme menu), `appearance:setCompact(boolean)` (main window only); themes are defined in `src/shared/themes.ts` and `src/assets/themes.css` |
| `small-display.ts` (`SmallDisplayController.register`) | `smallDisplay:getPresentation/getState/setMode/browse/browsePage/search/back/fullscreen/chooseDisplay/watchQueue/playQueueItem/command`, push `smallDisplay:state`, `smallDisplay:queue`, `smallDisplay:presentation`, `smallDisplay:browseResult` |
| `application.ts` (0.2.0) | `palette:setOverlay(boolean)` (main; hides the player view while the palette / ambient mode is open), `mainWindow:setWebLayout({left,right,hidden})` (main; web desktop rail and lyrics panel insets), push `palette:open` (Ctrl/Cmd+K in the player view) |
| `ipc/playback-ipc.ts` (0.2.0) | `playback:setMode("web" \| "connect")` (main) |
| `small-display.ts` (0.2.0) | `appearance:setTheme(id)` (main); presentation carries `ambientIdleMinutes` |
| `ipc/integrations-ipc.ts` (Discord) | `discord:getStatus`, `discord:testPresence`, `discord:retry` (settings), push `discord:statusChanged` |
| `lyrics/index.ts` | `lyrics:get`, `lyrics:refresh` (main), push `lyrics:update` |
| `history/index.ts` | `history:getStats`, `history:getSummary`, `history:fromSpotify`, `history:clear`, `history:export` (main, settings), `history:saveWrapped` (main), push `history:changed` |
| `sleep-timer.ts` | `sleepTimer:start`, `sleepTimer:cancel` (main), `sleepTimer:getStatus` (main, settings), push `sleepTimer:status` |
| `playlist-tools.ts` | `playlists:listWritable`, `playlists:addCurrent(playlistUri)` (main) |
| companion server | `companionAuthorization:*` (approval window); HTTP/Socket.IO API in `docs/COMPANION-API.md` |

Add a channel by adding it to the owning module and preload; do not add `ipcMain` handlers to `application.ts` unless you own the foundation.

## Settings

Schema and defaults: `src/shared/store/schema.ts` (`StoreSchema`, `SettingsSnapshot`, `MemoryStoreSchema`) and `defaultSettings` in `application.ts`. Fresh schema, `metadata.version` 1, no migrations from YTM Desktop.

- `playback`: `mode` (`"web" | "connect"`), `continueWhereYouLeftOff`, `continueWhereYouLeftOffPaused`, `enableSpeakerFill`, `progressInTaskbar`, `audioOutputDeviceId`
- `connect`: `clientId`, `refreshToken` (encrypted, never sent to renderers), `preferredDeviceId`, `autoTransfer` (connect provider: when nothing is active, play on `preferredDeviceId` or this computer's app), `launchOfficialApp` (connect provider: open `spotify:` when no device is available)
- `integrations`: companion server, Discord (`discordClientId` optional override), `nowPlayingExportEnabled`, `listenBrainzEnabled`/`listenBrainzToken`, `lastFmEnabled`/`lastFmSessionKey` (encrypted)/`lastFmUsername`/`lastFmApiKey`/`lastFmApiSecret` (encrypted), `connectMediaKeysEnabled`, plugin manager, `localTelemetryEnabled`
- `appearance`: `customCSSEnabled`, `customCSSPath`, `zoom`, `trayIconStyle`, `themePreset` (the theme), `compactMode`, `smallDisplayMode`, `artworkTint` (ui: tint main window / mini-player / Small Display from artwork)
- `lyrics`: `enabled` (LRCLIB lookups); `history`: `enabled` (local play recording); `sleepTimer`: `fadeSeconds` (0-120); `ambient`: `idleMinutes` (0-240, Small Display idle clock)
- `shortcuts`: `playPause`, `next`, `previous`, `toggleLike`, `volumeUp`, `volumeDown`, `volumeDelta`, `shuffle`, `repeat`, `navigateBack`, `navigateForward`
- `state`: `lastUrl`, `lastTrackUri`, `lastContextUri`, `lastProgressMs`, `windowBounds`, `windowMaximized`

`src/main/settings-access.ts` decides what renderers see and may write: `settingsSnapshot()` strips secrets and adds `hasRefreshToken`, `hasListenBrainzToken`, `hasLastFmSession`, `hasLastFmApiSecret`; `individualSettings` / `validateIndividualSetting()` cover `settings:set`; `mergeSettings()` validates `settings:setMany` (e.g. `playback.mode`, `connect.clientId`, `integrations.discordClientId`); numbers are only accepted for keys listed in `integerRanges` (zoom, tray icon style, theme preset, Discord headline, volume step) and must be integers in range, so add a range there when adding a numeric setting. The player view only receives `playerViewSettings()` from `music-access.ts`.

## Ownership

| Area | Owns |
| --- | --- |
| foundation | `src/main/application.ts`, `src/main/app-context.ts`, `src/main/playback/index.ts`, `src/main/playback/provider.ts`, `src/shared/playback.ts`, `src/main/player-state-store/**`, `src/main/music-access.ts`, build config, `forge.config.ts`, `package.json` |
| web-player | `src/renderer/spotifyview/**`, `src/main/playback/web-player-provider.ts`, `src/main/playback/web-session.ts` (may extend; must never block ads or other Spotify requests) |
| connect | `src/main/spotify-api/**`, `src/main/playback/connect-provider.ts`, `src/main/ipc/connect-ipc.ts` |
| ui | `src/renderer/components/**`, `src/renderer/windows/main/**`, `src/main/small-display.ts`, `src/shared/small-display.ts`, `src/main/ipc/playback-ipc.ts`, `src/assets/**` |
| integrations | `src/main/integrations/**`, `src/shared/integrations/**`, `src/main/ipc/integrations-ipc.ts` |
| lyrics | `src/main/lyrics/**`, `src/shared/lyrics.ts`, `src/renderer/components/Lyrics*` |
| history | `src/main/history/**`, `src/shared/history.ts`, `src/renderer/components/Stats*.vue` |
| power | `src/main/sleep-timer.ts`, `src/main/playlist-tools.ts`, `src/shared/palette.ts`, `CommandPalette.vue`, `SleepTimerChip.vue`, `Ambient*.vue` |
| streamdeck | `streamdeck-plugin/**` (own package; excluded from the app's lint, typecheck, prettier and packaging) |
| settings-audio | `src/renderer/windows/settings/**`, `src/shared/store/schema.ts`, `src/main/settings-access.ts`, `src/main/ipc/settings-ipc.ts`, `src/main/audio-output.ts` (new) |

Changes outside your area should be small, additive and listed in your hand-off.

## Tests

`yarn test:unit` (Node, no build): `tests/maintenance.cjs` (navigation, settings, store, commands, manager, small display, scrobbling, shortcuts), `tests/discord.cjs`, `tests/dependencies.cjs` (companion server; installer adapter needs Node 24), `tests/exports.cjs`, `tests/integrations.cjs`, `tests/web-player.cjs` (web player parsing, track identity), `tests/lyrics.cjs`, `tests/history.cjs`, `tests/power.cjs` (palette, sleep timer, ambient, playlist tools), `tests/spotify-api.cjs` (PKCE, tokens, client retry/429/401, error mapping, snapshot mapping, loopback receiver, ConnectProvider with a fake account). `yarn test:built` (bundles, Settings, Small Display) and `yarn test:ui` need `yarn package`; `yarn test:windows-startup` launches the packaged app with a temporary profile.
