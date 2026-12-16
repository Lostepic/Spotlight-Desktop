<p align="center"><img src="screenshots/logo.png" width="120" height="120" alt="Spotlight Desktop icon"></p>

<h1 align="center">Spotlight Desktop</h1>

<p align="center">An independent, open-source desktop client for Spotify, built for big screens, small screens and Stream Deck.</p>

<p align="center"><a href="https://github.com/Lostepic/Spotlight-Desktop/releases/latest"><b>Download for Windows</b></a> · <a href="#install">Install guide</a> · <a href="docs/USER-GUIDE.md">User guide</a></p>

<p align="center">
  <a href="https://github.com/Lostepic/Spotlight-Desktop/releases/latest"><img alt="Version 0.4.0" src="https://img.shields.io/badge/version-0.4.0-ff4f8b?style=flat-square"></a>
  <a href="LICENSE"><img alt="License: GPL-3.0-only" src="https://img.shields.io/badge/license-GPL--3.0--only-blue?style=flat-square"></a>
  <img alt="Platforms: Windows, macOS, Linux" src="https://img.shields.io/badge/platforms-Windows%20%7C%20macOS%20%7C%20Linux-555?style=flat-square">
  <a href="https://github.com/castlabs/electron-releases"><img alt="Electron 45 with Widevine (castlabs)" src="https://img.shields.io/badge/Electron-45%20%2B%20Widevine-47848f?style=flat-square&logo=electron&logoColor=white"></a>
  <img alt="Node.js 24.22 or newer" src="https://img.shields.io/badge/node-%E2%89%A524.22-339933?style=flat-square&logo=nodedotjs&logoColor=white">
  <img alt="Built with Vue 3 and TypeScript" src="https://img.shields.io/badge/Vue%203-TypeScript-42b883?style=flat-square&logo=vuedotjs&logoColor=white">
  <a href="docs/STREAM-DECK.md"><img alt="Stream Deck ready" src="https://img.shields.io/badge/Stream%20Deck-ready-7b5cff?style=flat-square"></a>
  <img alt="Status: development release" src="https://img.shields.io/badge/status-development%20release-ffb347?style=flat-square">
</p>

Play at your desk, shrink it to a mini-player, put a touch-friendly layout on a small second screen such as an Echo Show 5, and control it all from a Stream Deck. Spotlight is a standalone app with its own interface on every screen: it plays music itself through its built-in player, and can also play on any of your other Spotify Connect devices, including the official Spotify app for lossless audio.

**Spotlight Desktop is not affiliated with, endorsed by or sponsored by Spotify.** Spotify is a trademark of Spotify AB. You need Spotify Premium and a free Spotify developer app of your own (the first-run setup walks you through it).

[User guide](docs/USER-GUIDE.md) · [Changelog](docs/CHANGELOG.md) · [Integrations](docs/INTEGRATIONS.md) · [Stream Deck](docs/STREAM-DECK.md) · [Companion API](docs/COMPANION-API.md) · [Troubleshooting and FAQ](docs/TROUBLESHOOTING.md) · [Development](docs/DEVELOPMENT.md) · [Architecture](docs/ARCHITECTURE.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

> Status: 0.4.0 is a development release. It has been checked in automated tests and a packaged, VMP-signed build, and remote control of other devices has been used end to end with a real account. The built-in player arrived in 0.3.0 and has had limited everyday listening; it needs a VMP-signed build for protected playback (see Install). Expect rough edges.

## Screenshots

### Desktop and Settings

[![Now Playing in the main window: artwork, title, built-in player badge, timeline and transport controls](screenshots/now-playing.png)](screenshots/now-playing.png)

[![Settings, Playback page: built-in player status and options](screenshots/settings.png)](screenshots/settings.png)

### Small Display mode

[![Now Playing on a 960×480 small display: artwork, large transport controls, timeline and volume](screenshots/small-display.png)](screenshots/small-display.png)

| Portrait | Browse |
| --- | --- |
| [![Portrait layout with artwork above the controls](screenshots/small-display-portrait.png)](screenshots/small-display-portrait.png) | [![Home with recently played albums and the bottom navigation bar](screenshots/small-display-browse.png)](screenshots/small-display-browse.png) |

### First-run setup

[![First-run setup, step 2: create your free Spotify developer app](screenshots/onboarding.png)](screenshots/onboarding.png)

<sub>Screenshots use sample data.</sub>

## How Spotlight plays

Every screen in Spotlight is its own interface: there is no Spotify web page inside the app. Playback works like any Spotify Connect app.

| | Built-in player (default) | Play on another device |
| --- | --- | --- |
| What plays the audio | Spotlight itself. Its built-in player uses Spotify's official [Web Playback SDK](https://developer.spotify.com/documentation/web-playback-sdk) and appears in your Spotify account as its own Connect device, **Spotlight Desktop** | Any Spotify Connect device you pick under **Play on**: the official Spotify app on this or another computer, a phone, a speaker, a console |
| Audio quality | What Spotify streams to its web player: up to about 256 kbps AAC | Whatever that device supports, including **lossless** in the official Spotify app where your plan offers it |
| Equalizer | No in-app EQ (see below). A system-wide EQ such as Equalizer APO applies, because it works on the Windows output device | Set on that device; system-wide EQ applies to the official app on this computer |
| Output device | System default; choose another for Spotlight Desktop in the Windows Volume mixer | Chosen in that app or device |

Both need **Spotify Premium** (Spotify only allows playback through its SDK and remote control through its Web API for Premium accounts) and your own free Spotify developer app (a Client ID). The first-run setup in the main window walks you through creating it and signing in; after that, press play and the music starts in Spotlight. Lyrics, stats, the mini-player, Small Display, Stream Deck, Discord, scrobbling and every other feature work the same whichever device is playing.

### The honest quality explanation

Spotlight cannot make Spotify sound better than Spotify allows, and it does not try to:

- The built-in player plays exactly the stream Spotify's Web Playback SDK receives, at the quality Spotify gives its web player. That stream is protected with Widevine DRM, which is why the app uses the [castlabs Electron for Content Security](https://github.com/castlabs/electron-releases) build. Protected audio cannot be passed through an in-app equalizer or effects chain, so Spotlight has no in-app EQ. A system-wide EQ (for example Equalizer APO on Windows) still applies, because it works on the output device after the audio leaves the app.
- For lossless, pick the official Spotify app under **Play on**. Spotlight then remote-controls it, and the official app keeps its own quality settings (including lossless) while you keep using Spotlight's interface.

What Spotlight will never do: use librespot or other unofficial playback libraries, download, decrypt or record streams, circumvent DRM, or block or skip Spotify's ads.

## Features

- **Synced lyrics** from [LRCLIB](https://lrclib.net), karaoke style with word timing where available: tap a line to jump there. In the sidebar and full screen on Small Display. Off until you turn it on, because the song's title, artist, album and length are sent to lrclib.net.
- **Your Stats**: plays are recorded on this computer, whichever device plays. Top artists, songs and albums, On repeat, a listening calendar, hour and weekday charts, streaks and discoveries, CSV/JSON export, and a **recap card** you can save as a PNG to share. Nothing leaves your computer.
- **Command palette** (Ctrl+K / ⌘K): every command in one fuzzy search, plus shortcuts such as `1:30` to seek, `vol 40` or `sleep 20`, Spotify search, theme switching and **Add current song to playlist…**.
- **Sleep timer** with a gentle volume fade-out, presets or "end of this song", which puts the volume back afterwards.
- **Ambient mode**: a full-window clock and Now Playing over a slowly drifting background coloured from the artwork, and an idle clock on Small Display.
- **Discord Rich Presence**: "Listening to" with album art, a progress bar that follows seeks, links and an optional **Open in Spotify** button, connection status and a **Test presence** button. Bring your own Discord application ID (see the [user guide](docs/USER-GUIDE.md#discord)).
- **Stream Deck plugin** of its own (`streamdeck-plugin/`): Play/Pause with album art, Next/Previous, Like, Shuffle, Repeat, Volume, Mute, Now Playing, and a Stream Deck + dial with a touch-strip layout. See [STREAM-DECK.md](docs/STREAM-DECK.md).
- **Desktop player** with four themes (Midnight, Graphite, Aurora, Daylight), optional colour tint from the album artwork, custom CSS, and interface scaling.
- **Compact mini-player** with artwork, transport controls, like and seek.
- **Small Display mode** for an Echo Show 5 connected as a Windows display through spacedesk, or any small touch screen: large Now Playing controls, Up Next with a paged queue, Browse (Home, Search, Library), a display picker, and landscape or portrait layouts.
- **Stream Deck and other companions** through a local REST and Socket.IO server on `127.0.0.1:9873` with pairing. The v1 API is compatible with plugins written for YTM Desktop (change the port); v2 exposes Spotify-native state and commands. See [COMPANION-API.md](docs/COMPANION-API.md).
- **Integrations**: ListenBrainz and Last.fm scrobbling, now-playing export (text, JSON and cover art) for OBS, and desktop notifications.
- **Desktop conveniences**: global shortcuts, media keys and Windows media controls (through the built-in player's media session), tray icon, start with your computer, resume your session on launch, taskbar progress, and update plumbing.
- **Play on**: one-click device picker with the built-in player first, a default device, playing here automatically when nothing else is playing, and an optional launch of the official app when the built-in player is turned off.

## Install

**Windows 10/11 (64-bit):** download `Spotlight-Desktop-<version>-Setup.exe` from the [latest release](https://github.com/Lostepic/Spotlight-Desktop/releases/latest) and run it. It installs for your user and needs no admin rights. Windows SmartScreen may warn because the installer is not code-signed yet: choose **More info**, then **Run anyway**. The same release has a Stream Deck plugin and `SHA256SUMS.txt` to verify the downloads.

You need Spotify **Premium** and your own free Spotify developer Client ID; the welcome screen walks you through both.

**macOS and Linux:** the release pipeline builds them (see [RELEASING.md](docs/RELEASING.md)) once its signing credentials are set up; until then, build from source.

**Build from source.** You need Node.js 24.22 or newer with Corepack:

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
