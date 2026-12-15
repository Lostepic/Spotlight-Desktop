<p align="center"><img src="screenshots/logo.png" width="120" height="120" alt="Spotlight Desktop icon"></p>

<h1 align="center">Spotlight Desktop</h1>

<p align="center">An independent, open-source desktop client for Spotify, built for big screens, small screens and Stream Deck.</p>

<p align="center">
  <a href="docs/CHANGELOG.md"><img alt="Version 0.2.0" src="https://img.shields.io/badge/version-0.2.0-ff4f8b?style=flat-square"></a>
  <a href="LICENSE"><img alt="License: GPL-3.0-only" src="https://img.shields.io/badge/license-GPL--3.0--only-blue?style=flat-square"></a>
  <img alt="Platforms: Windows, macOS, Linux" src="https://img.shields.io/badge/platforms-Windows%20%7C%20macOS%20%7C%20Linux-555?style=flat-square">
  <a href="https://github.com/castlabs/electron-releases"><img alt="Electron 45 with Widevine (castlabs)" src="https://img.shields.io/badge/Electron-45%20%2B%20Widevine-47848f?style=flat-square&logo=electron&logoColor=white"></a>
  <img alt="Node.js 24.22 or newer" src="https://img.shields.io/badge/node-%E2%89%A524.22-339933?style=flat-square&logo=nodedotjs&logoColor=white">
  <img alt="Built with Vue 3 and TypeScript" src="https://img.shields.io/badge/Vue%203-TypeScript-42b883?style=flat-square&logo=vuedotjs&logoColor=white">
  <a href="docs/STREAM-DECK.md"><img alt="Stream Deck ready" src="https://img.shields.io/badge/Stream%20Deck-ready-7b5cff?style=flat-square"></a>
  <img alt="Status: development release" src="https://img.shields.io/badge/status-development%20release-ffb347?style=flat-square">
</p>

Play at your desk, shrink it to a mini-player, put a touch-friendly layout on a small second screen such as an Echo Show 5, and control it all from a Stream Deck. Use Spotify's web player built in, or turn Spotlight into a remote for the official Spotify app to keep its lossless audio.

**Spotlight Desktop is not affiliated with, endorsed by or sponsored by Spotify.** Spotify is a trademark of Spotify AB. You need your own Spotify account. Some features need Spotify Premium (see below).

[User guide](docs/USER-GUIDE.md) · [Changelog](docs/CHANGELOG.md) · [Integrations](docs/INTEGRATIONS.md) · [Stream Deck](docs/STREAM-DECK.md) · [Companion API](docs/COMPANION-API.md) · [Development](docs/DEVELOPMENT.md) · [Architecture](docs/ARCHITECTURE.md)

> Status: 0.2.0 is a development release. It has been checked in automated tests and a packaged build, and Connect mode has been used end to end with a real account, but not yet in long-term everyday use. The built-in web player needs a VMP-signed build for protected playback (see Install). Expect rough edges, especially in the built-in web player, which depends on the layout of Spotify's web page.

## Screenshots

### Small Display mode

[![Now Playing on a 960×480 small display: artwork, large transport controls, timeline and volume](screenshots/small-display.png)](screenshots/small-display.png)

| Portrait | Browse in Connect mode |
| --- | --- |
| [![Portrait layout with artwork above the controls](screenshots/small-display-portrait.png)](screenshots/small-display-portrait.png) | [![Home with recently played albums and the bottom navigation bar](screenshots/small-display-browse.png)](screenshots/small-display-browse.png) |

### Settings

[![Playback settings comparing the built-in web player with Spotify Connect](screenshots/settings-playback.png)](screenshots/settings-playback.png)

<sub>Screenshots use sample data.</sub>

## Two ways to play

You choose a playback mode in **Settings → Playback**. Both modes use the same window, mini-player, Small Display, shortcuts and integrations.

| | Built-in web player | Spotify Connect |
| --- | --- | --- |
| What plays the audio | Spotify's own web player (open.spotify.com), running inside Spotlight | The official Spotify app on this computer, or any Spotify Connect device (speaker, phone, console) |
| Audio quality | Whatever Spotify serves its web player: up to about 256 kbps AAC with Premium, lower on Free | Whatever the playing device supports, including **lossless** in the official desktop app where your plan offers it |
| Equalizer | No in-app EQ (see below) | System-wide EQ such as Equalizer APO applies to the official app |
| Output device | Selectable in **Settings → Audio** | Chosen in the official app or device |
| Account | Free or Premium | Premium, plus your own free Spotify developer app (a Client ID) |

### The honest quality explanation

Spotlight cannot make Spotify sound better than Spotify allows, and it does not try to:

- The built-in mode plays exactly the stream Spotify's web player receives. That stream is protected with Widevine DRM, which is why the app uses the [castlabs Electron for Content Security](https://github.com/castlabs/electron-releases) build. Protected audio cannot be passed through an in-app equalizer or effects chain, so there is no in-app EQ in this mode.
- For the best quality, use **Connect mode**. Spotlight then becomes a remote control for the official Spotify app, which keeps its own quality settings (including lossless) and works with system-wide EQ.

What Spotlight will never do: use librespot or other unofficial playback libraries, download, decrypt or record streams, circumvent DRM, or block or skip Spotify's ads.

## Features

- **Synced lyrics** from [LRCLIB](https://lrclib.net), karaoke style with word timing where available: tap a line to jump there. In the Connect sidebar, beside the built-in web player, and full screen on Small Display. Off until you turn it on, because the song's title, artist, album and length are sent to lrclib.net.
- **Your Stats**: plays are recorded on this computer in both modes. Top artists, songs and albums, On repeat, a listening calendar, hour and weekday charts, streaks and discoveries, CSV/JSON export, and a **recap card** you can save as a PNG to share. Nothing leaves your computer.
- **Command palette** (Ctrl+K / ⌘K): every command in one fuzzy search, plus shortcuts such as `1:30` to seek, `vol 40` or `sleep 20`, search in Connect mode, theme switching and **Add current song to playlist…**.
- **Sleep timer** with a gentle volume fade-out, presets or "end of this song", which puts the volume back afterwards.
- **Ambient mode**: a full-window clock and Now Playing over a slowly drifting background coloured from the artwork, and an idle clock on Small Display.
- **Discord Rich Presence**: "Listening to" with album art, a progress bar that follows seeks, links and an optional **Open in Spotify** button, connection status and a **Test presence** button. Bring your own Discord application ID (see the [user guide](docs/USER-GUIDE.md#discord)).
- **Stream Deck plugin** of its own (`streamdeck-plugin/`): Play/Pause with album art, Next/Previous, Like, Shuffle, Repeat, Volume, Mute, Now Playing, and a Stream Deck + dial with a touch-strip layout. See [STREAM-DECK.md](docs/STREAM-DECK.md).
- **Desktop player** with four themes (Midnight, Graphite, Aurora, Daylight), optional colour tint from the album artwork, custom CSS for the web player, and interface scaling.
- **Compact mini-player** with artwork, transport controls, like and seek.
- **Small Display mode** for an Echo Show 5 connected as a Windows display through spacedesk, or any small touch screen: large Now Playing controls, Up Next with a paged queue, Browse (Home, Search, Library), a display picker, and landscape or portrait layouts.
- **Stream Deck and other companions** through a local REST and Socket.IO server on `127.0.0.1:9873` with pairing. The v1 API is compatible with plugins written for YTM Desktop (change the port); v2 exposes Spotify-native state and commands. See [COMPANION-API.md](docs/COMPANION-API.md).
- **Integrations**: ListenBrainz and Last.fm scrobbling, now-playing export (text, JSON and cover art) for OBS, and desktop notifications.
- **Desktop conveniences**: global shortcuts, media keys and Windows media controls, tray icon, start with your computer, resume your session on launch, taskbar progress, and update plumbing.
- **Connect extras**: device picker, a preferred device, automatic transfer when nothing is playing, and launching the official app when needed.

## Install

There are no public builds yet. To build from source you need Node.js 24.22 or newer with Corepack:

```sh
corepack enable
yarn install --immutable
yarn start          # run in development
yarn package        # unpacked app in out/
yarn make --arch x64  # installer for this platform in out/make
```

Distributed builds should be VMP-signed with castlabs EVS so that Widevine playback works reliably. See [DEVELOPMENT.md](docs/DEVELOPMENT.md).

## License and credits

Spotlight Desktop is free software under [GPL-3.0-only](LICENSE). It is based on [YTM Desktop](https://github.com/ytmdesktop/ytmdesktop) (YouTube Music Desktop App) and owes its desktop shell, companion server, Small Display work and much more to that project and its contributors.

This is not an official Spotify, Amazon, spacedesk, Elgato, Discord or Last.fm product. Spotify's service, software and content are not licensed by this repository.
