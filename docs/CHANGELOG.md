# Changelog

## 0.4.1 — 2026-12-28: dependency updates

### Dependencies

- Updated Vue 3.5.48, Fastify 5.12.10, TypeBox 1.4.10 and 15 development tools.
- Dependabot security alerts and security fixes are now enabled for the repository.

## 0.4.0 — 2026-12-15: reliability, library and accessibility

### Playback reliability

- Every Web API request times out (12 s) and token requests too (15 s); a hung network no longer stalls polling.
- Polling restarts after sign-in returns; the built-in player is recovered after waking from sleep (it is checked twice and recreated if Spotify no longer lists it), and a 404 on play or transfer recreates it and retries once.
- The account retries immediately on wake or when the network returns; refresh back-off is capped at one minute and honours Retry-After.
- Next and Previous are never sent twice after a timeout. A transient token failure no longer raises an authentication error in the engine page.
- A crash-looping or unresponsive engine window is recreated, then retried every five minutes.
- Rate limits are shared: background polls fail fast, user commands wait the window out once (up to 10 s), and newer volume or seek commands replace older waiting ones. Idempotent writes retry once on 502, 503, 504 or a network error.
- New **offline** and **starting the built-in player** banners, short command-failure toasts, and slower polling while no window is visible.

### Library and browsing

- **Album, playlist, artist and Liked Songs pages** with Show more paging and a Back button (Alt+Left).
- **Row context menu** (right-click, Shift+F10 or the More button): Play, Open page, Add to queue, Save, Add to playlist, Copy link, Open in Spotify.
- **Save hearts** on songs and albums, and **Add to playlist** for any song, episode or album you can edit.
- Search includes podcasts and episodes; library playlists and albums load up to 500 items.
- Open a Spotify link by dropping it on the window, from the command palette, or with `spotlight://play|open|control`; links are also handled at startup and while running.

### Accessibility and interface

- Windows high-contrast (forced-colors) support throughout, better Daylight contrast, and artwork-derived accents kept at 4.5:1 contrast.
- Keyboard seeking (arrows 5 s, Page Up and Down 30 s, Home and End), screen-reader announcements for track and like changes, focus management on view changes.
- New shortcuts: Ctrl+L like, Ctrl+Q queue, Ctrl+1 to 6 views, J and K in lists, Alt+Left back.
- Animations and tickers pause while the window is hidden; the font loads without a flash; the tray shows the current track with Play/Pause, Like, Shuffle and Repeat, and Windows gets a jump list.
- Window bounds and maximized state are saved correctly in compact mode.

### Security and hardening

- Windows deny every permission request except clipboard writes and block unexpected navigation and web views.
- Page content security policies carry no WebSocket sources in builds and allow images only from Spotify's CDN hosts.
- Keyboard shortcut values are validated as Electron accelerators.
- New tests: IPC sender and payload guards (10 modules), redaction and diagnostics, playback routing, and consistency checks for version, links and the product name.

### Support

- **Diagnostics**: Open logs folder, Export diagnostics (redacted) and Reset all data in Settings → About.

### Documentation and project health

- **Troubleshooting and FAQ** (`docs/TROUBLESHOOTING.md`): sign-in refusals, Premium, Widevine, audio output, 256 kbps versus lossless, port 9873, Discord, logs, reset and SmartScreen, plus answers on Premium, the Client ID, the 5-user limit and ads (never blocked or skipped).
- **Settings → About** gains **Open logs folder**, **Export diagnostics** (redacted) and **Reset all data** (confirmed in the main process), and says **Updates are managed manually** when there is no update feed.
- The Settings page has a strict content security policy: connect sources are `'self'` only and images come only from Spotify's CDN hosts.
- `SECURITY.md` (private reporting), `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, a richer pull request template and issue templates with install type, Premium and Widevine fields.
- CI: a Windows package and startup job, an advisory dependency audit and Dependabot for npm and GitHub Actions. New user-guide sections on updates, uninstalling and reset, a release runbook and code signing notes for developers, and a "Coming from YTM Desktop" note.
- Tests: table-driven checks of the companion Host and Origin guards and of the Settings CSP.

## 0.3.1 — 2026-12-15: interface polish

Every screen was reworked so nothing is clipped, overflows or scrolls behind a bar, at every window size from the
minimum up to 2560×1440, at 125 % display scaling, on Small Display screens from 320×360 to 1024×600, and in all
four themes.

### Settings

- **Redesigned Settings window**: a sidebar with search (Ctrl+F or /), an account card and 11 sections with coloured
  icons; it shrinks to an icon rail below 760 px. One scrolling page per section with a sticky header, status cards
  (built-in player, audio quality, Discord, Stream Deck pairing, Spotify account), grouped setting cards with
  switches, segmented buttons, value sliders, validated text fields and a shortcut recorder, a brief **Saved**
  confirmation, and a **Restart to apply** button when needed.
- **Search** covers every setting's title, description and keywords; results are grouped by page, work with the
  arrow keys, and Enter opens the page, scrolls to the setting and highlights it.
- **Appearance** has theme preview tiles; **Shortcuts** are grouped into Playback, Volume and Navigation; **About**
  shows version, updates, source and licence. Settings now follows the app theme, Daylight included.
- **Audio**: the in-app speaker picker is gone. Choose the output for Spotlight Desktop in Windows Settings →
  System → Sound → Volume mixer; the page explains 256 kbps AAC and lossless through the official app.

### Main window

- **Title bar** fits its 36 px height; app buttons fold into a **More** menu in narrow windows, and **Theme** opens a
  menu of the four themes.
- **Sidebar** collapses to an icon rail below 1000 px, and its **Playing on** card is never pushed off screen.
- **Player bar** keeps the transport centred, cuts long titles with an ellipsis (scrolling on hover), adds a
  **Lyrics** button, and hides secondary items in steps instead of wrapping.
- **Play on** opens as a popover next to the button that opened it (player bar, sidebar, Now Playing or the
  no-device banner) and as a bottom sheet on Small Display. The **sleep timer** uses the shared menu with a live
  countdown. The **command palette** keeps its search field and footer fixed and shows an empty state.
- **Now Playing** and **Up Next** are new desktop layouts: controls sit with the track info at any size, the queue
  has a sticky header, fixed-height rows and a highlighted current song.
- **Home, Search and Library**: one scroll area with a sticky header, content centred on large windows, shelves with
  edge fades and back/next buttons instead of scrollbars, loading skeletons and specific empty states.
- **Stats** has a sticky range header and a clear empty state; the recap card uses the shared dialog.
  **Lyrics** lines never scroll under the header. **Onboarding** keeps its buttons visible at the minimum size.
- **Mini-player** fits title, artist, controls and progress at 390×145.

### Small Display

- Now Playing fits short and narrow screens, with large **Browse music** and **Play on** buttons when nothing plays.
- Up Next no longer widens with long titles; rows and page buttons are touch-sized.
- Lyrics, the idle clock (portrait and 320 px, readable in Daylight) and Browse/Search fit every size; all controls
  are at least 40 px.

### Everywhere

- Menus, popovers, the palette and dialogs render on their own layers, stay inside the window and close on outside
  click and Escape. Transitions use shared timings and stop under reduced motion.
- Thin, theme-coloured scrollbars without the Windows arrow buttons.

### Fixed

- With the official Spotify app playing, pause and play could go to the idle built-in player instead. Commands now
  go to the built-in player only when it is really the active device.

## 0.3.0 — 2026-12-15

Spotlight is now a fully native, standalone app: every screen is its own interface, and it plays music itself.

### Removed

- **The embedded Spotify web page** ("Built-in web player" mode) is gone: no open.spotify.com view, no web-mode rail or layout, no playback-mode switch, and no custom CSS for Spotify's page (custom CSS now styles Spotlight's own main window). Old `playback.mode` settings are ignored.

### New

- **Built-in player.** Spotlight plays through Spotify's official Web Playback SDK in a hidden, sandboxed window and appears in your Spotify account as its own Connect device, **Spotlight Desktop** (name configurable). It streams what Spotify gives its web player (up to about 256 kbps AAC) and needs Spotify Premium and a VMP-signed build. Play, pause, skip, seek and volume go straight to the player while it is active, Up Next and Now Playing update instantly, the Windows media controls and media keys work through its media session, and **Settings → Audio → Output device** picks the speaker. It reconnects after sleep and network drops, and explains Premium, sign-in and protected-playback problems in plain words.
- **First-run setup**: a three-step, full-window guide (welcome, create your free developer app with the redirect URI and a Copy button, paste the Client ID and sign in) replaces the old setup in Settings for new users.
- **Play on**: a one-click device picker in the player bar, Small Display and command palette (**Play on…**), with the built-in player first, then the active device, then the rest. Computers, phones and tablets carry a **Lossless** hint for the official Spotify app. When nothing is playing anywhere, Spotlight makes itself the active device, unless your default device is available.
- **Sign in again** prompt: sign-ins from before 0.3.0 lack the `streaming`, `user-read-email` and `user-read-private` permissions the built-in player needs. Spotlight detects this from the token response, keeps remote control working, and shows **Sign in again to enable the built-in player** in the main window, Play on and Settings.

### Changed

- Settings: **Spotify Connect** is now **Spotify account** (Client ID, sign in, sign in again); **Playback** has the built-in player switch, device name, play-here-when-idle, engine and Widevine status and the default device list; **Audio** explains quality (built-in up to 256 kbps AAC, lossless through the official app) and that a system-wide EQ such as Equalizer APO applies to both.
- Developer apps now need **Web Playback SDK** ticked as well as **Web API**.
- ListenBrainz reports `media_player` "Spotlight Desktop" while the built-in player plays and "Spotify" for other devices. The player reports the engine's quality instead of "Set by the Spotify app" when it plays.
- Small Display: the volume slider keeps touch size on screens narrower than 380 px.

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
