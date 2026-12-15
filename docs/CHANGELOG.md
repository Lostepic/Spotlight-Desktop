# Changelog

## 0.1.0 — 2026-12-15

First development release.

Spotlight Desktop is a new, independent desktop client for Spotify, based on YTM Desktop 3.5.7. It is not affiliated with or endorsed by Spotify.

### Playback

- Two playback modes behind one provider interface, switchable in **Settings → Playback**:
  - **Built-in web player**: Spotify's web player in a castlabs Widevine Electron build. Spotlight reads state and sends commands through the page's own controls, with the Widevine status and a friendly notice when protected playback is unavailable. Output-device selection; no in-app EQ (the stream is DRM-protected).
  - **Spotify Connect**: controls the official Spotify app or any Connect device through the Spotify Web API, signed in with your own developer Client ID (Authorization Code + PKCE, loopback redirect on `127.0.0.1:4381`). Keeps the official app's quality, including lossless, and works with system-wide EQ. Device picker, preferred device, automatic transfer and optional launch of the official app.
- Uses only Web API endpoints available to new developer apps as of 2026 (the new `/me/library` endpoints, search capped at 10 per type, no `/browse`, recommendations or audio features).

### Interface

- New app icon: a gradient S on a dark rounded square, with matching tray, title bar and settings marks.
- New main window design with four themes (Midnight, Graphite, Aurora, Daylight) and optional colour tint from the album artwork.
- Native Connect-mode window: Home, Search, Your Library, Now Playing and Up Next.
- Compact mini-player.
- Small Display mode ported to the new player model: Now Playing, paged Up Next, Browse (Home, Search, Library), display picker, portrait and landscape, device picker in Connect mode.
- Rebuilt Settings with General, Appearance, Playback, Spotify Connect, Audio, Integrations, Shortcuts and About tabs, including step-by-step developer-app setup and a copyable redirect URI.

### Integrations

- Companion server on `127.0.0.1:9873` with pairing. The v1 API stays compatible with YTM Desktop Stream Deck plugins (change the port); the new v2 API exposes Spotify-native state, commands, devices and playlists over REST and Socket.IO.
- Discord Rich Presence as a Listening activity, with an optional user-supplied Discord application id.
- ListenBrainz scrobbling, and new Last.fm scrobbling with your own API account.
- Now-playing export for OBS now also writes the cover art.
- Notifications include the album and replace the previous one.
- Optional media keys in Connect mode.

### Security and reliability

- OAuth sign-in uses PKCE with state checks, a single-use loopback listener bound to `127.0.0.1`, and safe handling of repeated or cancelled sign-ins. Refresh tokens and scrobbling keys are stored with the operating system's secure storage.
- The player view only navigates to Spotify, and to the sign-in pages of Google, Apple and Facebook while you sign in. Redirect checks apply to the main frame only, so embedded sign-in widgets keep working.
- Connect mode ignores poll results that arrive after a newer command, so a pause or skip is never undone by a stale update.
- Progress is estimated between polls, so scrobbling, taskbar progress, the OBS export and resume-on-launch stay accurate in Connect mode.
- Resume on launch restores the last track and position in Connect mode.
- Seeking respects the web player's own controls and is disabled while an ad plays.

### Removed

- All YouTube Music code, including ad blocking, ad skipping, SponsorBlock, the equalizer and the volume ratio. Spotlight never blocks or skips Spotify's ads, never uses librespot and never downloads or decrypts streams.

### Known limitations

- The web-player integration depends on the markup of open.spotify.com and has not yet been exercised while signed in.
- Unsigned (non-EVS) builds may be refused Widevine playback or limited in quality by Spotify.
- The built-in Discord application id is not set yet.
