# Changelog

## 0.2.0 — 2026-12-15

### New

- **Synced lyrics** from LRCLIB: karaoke-style lyrics with word timing where available, tap a line to seek, plain-lyrics fallback, cached on this computer. In Connect mode under **Lyrics** in the sidebar, in the web player as a side panel (rail button **Lyrics**), and on Small Display as a full page. Opt-in: off until you choose **Turn on lyrics** in the lyrics view or in **Settings → Lyrics & stats**, since the song's title, artist, album and length are sent to lrclib.net. Requests identify only as `SpotlightDesktop/<version>`.
- **Your Stats**: plays are recorded locally in both modes (a song counts after 30 s). Top artists, songs and albums by plays or minutes, On repeat, a listening calendar, hour and weekday charts, streaks, new discoveries, a separate "From Spotify" card, CSV/JSON export, and a shareable 1080×1350 recap card.
- **Command palette** (Ctrl+K / ⌘K): fuzzy search over every playback and app command, typed shortcuts (`1:30`, `vol 40`, `sleep 20`), inline Spotify search in Connect mode, theme switching, switch playback mode, and **Add current song to playlist…**.
- **Sleep timer** with a gentle fade-out (configurable 0–120 s), presets, any length, or end of the current song; works across mode switches and puts the volume back when cancelled, when the mode is switched mid-fade, and when Spotlight quits mid-fade.
- **Ambient mode**: full-window Now Playing with an artwork-coloured drifting background and a large clock; Small Display shows an idle clock after a configurable time without playback.
- **Stream Deck plugin** (`streamdeck-plugin/`, see `docs/STREAM-DECK.md`): Play/Pause with artwork, Next/Previous, Like, Shuffle, Repeat, Volume, Mute, Now Playing and a Stream Deck + dial with a touch-strip layout, over the companion API v2.
- Main window navigation: Connect mode sidebar (Now Playing, Lyrics, Up Next, Home, Search, Library, Your Stats); web mode rail to switch between the web player and Spotlight's own panels.

### Discord Rich Presence

- Listening activity with album art, a progress bar that follows seeks, title and album links, an Open in Spotify button, optional Paused presence, connection status in Settings, **Test presence**, reconnects when Discord restarts, and stays within Discord's 5 updates per 20 s.

### Built-in web player

- Reads Spotify's current web player markup (Now Playing widget v2), including the real track id, liked state, shuffle, repeat, exact progress and volume, buffering, and the device when the web player controls another device. Scrobbling, notifications and lyrics no longer depend on the track id arriving at the same moment as the title.

### Fixes

- Built-in web player: the player no longer covers the navigation rail after start-up or a window reload (the layout the window sent while loading was reset afterwards).
- Lyrics cache: quitting before any lyrics were looked up no longer empties the cache file.
- Listening history: a play written while Windows crashed no longer takes the next play down with it; month files too large to load are never rewritten.

### Connect

- New scopes `playlist-modify-private` and `playlist-modify-public` for adding songs to playlists (`POST /playlists/{id}/items`). Sign in again in **Settings → Spotify Connect** to use it.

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
