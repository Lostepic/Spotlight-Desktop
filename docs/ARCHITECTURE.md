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
- **Web player provider** (`src/main/playback/web-player-provider.ts`, stub): talks to `src/renderer/spotifyview/preload.ts`. Reserved channels: `playerView:execute` (main → view, `PlayerCommand`), `playerView:snapshot` (view → main, `Partial<PlayerSnapshot>`; register in `start()`, check `isPlayerViewSender`). Audio output device: setting `playback.audioOutputDeviceId`, applied in the view with `setSinkId` (no Web Audio processing of Widevine audio).
- **Connect provider** (`src/main/playback/connect-provider.ts`, stub): Spotify Web API with Authorization Code + PKCE, loopback redirect on `127.0.0.1`, the user's own `connect.clientId`, refresh token in `connect.refreshToken` (safeStorage). API client in `src/main/spotify-api/**`. Publishes memory key `connectStatus` (`ConnectStatus`).

## IPC channels

Registered in `application.ts` (foundation) and `src/main/ipc/*.ts` (one module per area, each `registerXIpc(context: AppContext)`).

| Module | Channels |
| --- | --- |
| `application.ts` | `mainWindow:minimize/maximize/restore/close/requestWindowState`, push `mainWindow:stateChanged`; `settingsWindow:open/minimize/maximize/restore/close/restartapplication`, push `settingsWindow:stateChanged`; `playerView:loaded`, `playerView:switchFocus` (`"main" \| "player"`), `playerView:navigateDefault`, `playerView:recreate`, `playerView:openCurrentSongInBrowser`, push to view `playerView:navigationStateChanged`; `app:getVersion`, `app:openRepository`, `app:openReleases`, `app:checkForUpdates`, `app:restartApplicationForUpdate` |
| `ipc/playback-ipc.ts` | `playback:execute` (send, main), `playback:getState`, `playback:search` (≤200 chars), `playback:browse`, `playback:listDevices`, push `playback:state` |
| `ipc/settings-ipc.ts` | `settings:get`, `settings:set` (individual keys only), `settings:setMany`, push `settings:stateChanged`; `memoryStore:subscribe`, `memoryStore:set` (only `companionServerAuthWindowEnabled`), push `memoryStore:stateChanged`; `companions:list`, `companions:revoke`, push `companions:changed`; `plugins:list` |
| `ipc/connect-ipc.ts` | `connect:getStatus`, `connect:signIn`, `connect:signOut` |
| `ipc/integrations-ipc.ts` | `listenBrainz:setToken`; Last.fm channels go here |
| `small-display.ts` (`SmallDisplayController.register`) | `smallDisplay:getPresentation/getState/setMode/browse/browsePage/search/back/fullscreen/chooseDisplay/watchQueue/playQueueItem/command`, push `smallDisplay:state`, `smallDisplay:queue`, `smallDisplay:presentation`, `smallDisplay:browseResult` |
| companion server | `companionAuthorization:*` (approval window) |

Add a channel by adding it to the owning module and preload; do not add `ipcMain` handlers to `application.ts` unless you own the foundation.

## Settings

Schema and defaults: `src/shared/store/schema.ts` (`StoreSchema`, `SettingsSnapshot`, `MemoryStoreSchema`) and `defaultSettings` in `application.ts`. Fresh schema, `metadata.version` 1, no migrations from YTM Desktop.

- `playback`: `mode` (`"web" | "connect"`), `continueWhereYouLeftOff`, `continueWhereYouLeftOffPaused`, `enableSpeakerFill`, `progressInTaskbar`, `audioOutputDeviceId`
- `connect`: `clientId`, `refreshToken` (encrypted, never sent to renderers), `preferredDeviceId`
- `integrations`: companion server, Discord, `nowPlayingExportEnabled`, `listenBrainzEnabled`/`listenBrainzToken`, `lastFmEnabled`/`lastFmSessionKey` (encrypted)/`lastFmUsername`, plugin manager, `localTelemetryEnabled`
- `appearance`: `customCSSEnabled`, `customCSSPath`, `zoom`, `trayIconStyle`, `themePreset`, `compactMode`, `smallDisplayMode`
- `shortcuts`: `playPause`, `next`, `previous`, `toggleLike`, `volumeUp`, `volumeDown`, `volumeDelta`, `shuffle`, `repeat`, `navigateBack`, `navigateForward`
- `state`: `lastUrl`, `lastTrackUri`, `lastContextUri`, `lastProgressMs`, `windowBounds`, `windowMaximized`

`src/main/settings-access.ts` decides what renderers see and may write: `settingsSnapshot()` strips secrets and adds `hasRefreshToken`, `hasListenBrainzToken`, `hasLastFmSession`; `individualSettings` / `validateIndividualSetting()` cover `settings:set`; `mergeSettings()` validates `settings:setMany` (e.g. `playback.mode`, `connect.clientId`). The player view only receives `playerViewSettings()` from `music-access.ts`.

## Ownership

| Area | Owns |
| --- | --- |
| foundation | `src/main/application.ts`, `src/main/app-context.ts`, `src/main/playback/index.ts`, `src/main/playback/provider.ts`, `src/shared/playback.ts`, `src/main/player-state-store/**`, `src/main/music-access.ts`, build config, `forge.config.ts`, `package.json` |
| web-player | `src/renderer/spotifyview/**`, `src/main/playback/web-player-provider.ts`, `src/main/playback/web-session.ts` (may extend; must never block ads or other Spotify requests) |
| connect | `src/main/spotify-api/**`, `src/main/playback/connect-provider.ts`, `src/main/ipc/connect-ipc.ts` |
| ui | `src/renderer/components/**`, `src/renderer/windows/main/**`, `src/main/small-display.ts`, `src/shared/small-display.ts`, `src/main/ipc/playback-ipc.ts`, `src/assets/**` |
| integrations | `src/main/integrations/**`, `src/shared/integrations/**`, `src/main/ipc/integrations-ipc.ts` |
| settings-audio | `src/renderer/windows/settings/**`, `src/shared/store/schema.ts`, `src/main/settings-access.ts`, `src/main/ipc/settings-ipc.ts`, `src/main/audio-output.ts` (new) |

Changes outside your area should be small, additive and listed in your hand-off.

## Tests

`yarn test:unit` (Node, no build): `tests/maintenance.cjs` (navigation, settings, store, commands, manager, small display, scrobbling, shortcuts), `tests/discord.cjs`, `tests/dependencies.cjs` (companion server; installer adapter needs Node 24), `tests/exports.cjs`. `yarn test:built` and `yarn test:ui` need `yarn package`.
