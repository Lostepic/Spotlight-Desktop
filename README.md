# Spotlight Desktop

An independent, open-source desktop client for Spotify on Windows, macOS and Linux. Use the full desktop player at your desk, switch to a touch-friendly layout for a tablet or a small second screen, and control it from a Stream Deck.

**Spotlight Desktop is not affiliated with, endorsed by or sponsored by Spotify.** Spotify is a trademark of Spotify AB. You need your own Spotify account; Spotify Premium is required for full-quality playback and for remote control through Spotify Connect.

[User guide](docs/USER-GUIDE.md) · [Changelog](docs/CHANGELOG.md) · [Development](docs/DEVELOPMENT.md) · [Architecture](docs/ARCHITECTURE.md)

> Status: 0.1.0 is a foundation release for development. Playback providers are being built; expect missing features.

## What it does

- **Two ways to play.** *Web player mode* runs Spotify's own web player inside a Widevine-enabled Electron build, at the highest quality Spotify offers that player for your account. *Connect mode* remote-controls the official Spotify app or another Spotify Connect device through the Spotify Web API.
- **Use a smaller screen.** Small Display mode gives you large playback controls, browsing and search, and a pageable Up Next queue, for example on an Echo Show 5 connected as a Windows display.
- **Connect your desktop tools.** Pair a compatible Stream Deck connector through the local companion server, export now-playing data for OBS, or enable Discord Rich Presence, ListenBrainz or Last.fm scrobbling.
- **Make it your own.** Themes, a compact mini-player, global shortcuts and custom CSS.

What it will never do: download, decrypt or record streams; use unofficial playback libraries such as librespot; circumvent DRM; or block Spotify's ads.

## Install

There are no public builds yet. See [Development](docs/DEVELOPMENT.md) to build from source.

## License and credits

The app source is open source under [GPL-3.0-only](LICENSE). It is derived from the YTM Desktop / YouTube Music Desktop App project and its contributors.

This is not an official Spotify, Amazon, spacedesk or Elgato product. Spotify's service, software and content are not licensed by this repository.
