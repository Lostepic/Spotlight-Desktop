# Spotlight Desktop user guide

Spotlight Desktop is an independent client for Spotify. It is not affiliated with or endorsed by Spotify. If something does not work, see [Troubleshooting and FAQ](TROUBLESHOOTING.md).

Spotlight is a standalone app: every screen is its own interface, and it plays music itself through its **built-in player**, which uses Spotify's official Web Playback SDK and appears in your Spotify account as the Connect device **Spotlight Desktop**. You can also play on any of your other Spotify Connect devices from **Play on**. Spotify Premium is required.

Settings open from the gear in the title bar (or the tray menu). They have eleven sections in the sidebar: Playback, Appearance, Audio, Shortcuts, Small Display, Discord & scrobbling, Stream Deck & OBS, Lyrics & stats, Spotify account, General and About. The search box at the top of the sidebar (Ctrl+F or /) searches every setting; Enter jumps to it.

## First-run setup

The first time you start Spotlight, the main window shows a three-step setup. Spotify only lets personal apps like Spotlight play and control music through a developer app that you own. It is free and you only create it once.

1. **Welcome.** What Spotlight is, and that it needs Spotify Premium. Choose **Get started**.
2. **Developer app.**
   1. Choose **Open dashboard** (<https://developer.spotify.com/dashboard>), sign in with your Spotify account (accept the developer terms if asked) and choose **Create app**. Any name and description are fine, for example "Spotlight Desktop".
   2. In **Redirect URIs**, add exactly the address the setup shows (**Copy** puts it on the clipboard):

      ```
      http://127.0.0.1:4381/callback
      ```

      Spotify does not accept `localhost` here; it must be `127.0.0.1`.
   3. Under "Which API/SDKs are you planning to use?", tick **Web API** and **Web Playback SDK**, then **Save**. Choose **I have my app**.
3. **Sign in.** In your developer app open **Settings**, copy the **Client ID** and paste it into Spotlight (you do not need the client secret). Choose **Sign in with Spotify**: your browser opens Spotify's sign-in page; approve it and come back. **Cancel sign-in** stops a sign-in you did not finish.

New developer apps are in Spotify's personal tier (development mode): the app owner needs Premium and only up to 5 Spotify accounts can sign in. If Spotify refuses the sign-in, or you want another account to use your Client ID, add the account under **User Management** in the dashboard.

Your sign-in is kept encrypted with your operating system's secure storage. **Settings → Spotify account** shows the same steps later, and **Disconnect** forgets the sign-in. Changing the Client ID also signs you out. Trouble signing in: [Troubleshooting](TROUBLESHOOTING.md#spotify-refuses-the-sign-in).

### Upgrading from 0.2.0 or earlier: sign in again

The built-in player needs three extra permissions (`streaming`, `user-read-email`, `user-read-private`). If you signed in before 0.3.0, Spotlight keeps working as a remote control and shows **Sign in again to enable the built-in player** in the main window and in **Settings → Spotify account**. Choose it, approve in the browser, and the built-in player starts. If your developer app was created before 0.3.0, also tick **Web Playback SDK** in its settings on the dashboard.

## Playing music

- **Press play.** When nothing is playing on any of your devices, Spotlight plays on its built-in player ("Spotlight Desktop"). If you chose a default device and it is available, that one is used instead.
- **Play on** (the device button in the player bar, the speaker button on Small Display, or **Play on…** in the command palette) lists your devices with **Spotlight Desktop (this app)** first. One click moves playback there. Computers, phones and tablets are marked **Lossless**: the official Spotify app on them can play lossless with Premium.
- If the built-in player is not ready, **Play on** shows why (for example **Sign in again**, Premium required, or protected playback still preparing) with a button to fix it.

### Settings → Playback

- **Built-in player**: turn Spotlight's own player on or off. Off, Spotlight is purely a remote control for your other devices.
- **Device name**: how Spotlight appears in Spotify Connect (default "Spotlight Desktop").
- **Play here when nothing is playing**: Spotlight makes itself the active device at start-up and when you press play with nothing playing anywhere.
- The status line shows whether the built-in player is ready, and whether protected playback (Widevine) is ready.
- **Default device**: the star sets the device Spotlight prefers; **Play here** moves playback to a device now.
- **Start playback automatically**: when nothing is playing anywhere, Play sends playback to your default device, the built-in player or another available device.
- **Open the Spotify app automatically** (only when the built-in player is off): when no device is available at all, Spotlight starts the official app.
- **Media keys for other devices** is off by default. The built-in player already answers media keys and the Windows media controls, and so does the official app. Turn it on only when you control a device that does not, such as a speaker.

### Sound quality and output

- The built-in player streams what Spotify gives its web player: up to about 256 kbps AAC. It plays through the system default output. To use a different speaker, open Windows Settings → System → Sound → Volume mixer and choose an output device for Spotlight Desktop.
- For lossless, choose the official Spotify app under **Play on**, then in the official app open **Settings → Audio quality** and set **Streaming quality** to **Lossless**. Lossless needs a plan that includes it.
- Spotlight has no in-app equalizer, because Spotify's stream is DRM-protected. A system-wide EQ such as [Equalizer APO](https://sourceforge.net/projects/equalizerapo/) on Windows works with both the built-in player and the official app, because it applies to the Windows output device. **Settings → Audio** has links for both.

Known limits: Spotify's Web API cannot jump straight into the queue, so picking a song far down Up Next may skip forward several times or start that song on its own. The built-in player needs a VMP-signed build (official builds are; see DEVELOPMENT.md for your own).

## Appearance and windows

- **Theme**: the palette button in the title bar, or **Settings → Appearance → Theme**: Midnight, Graphite (true black), Aurora or Daylight. **Tint with album artwork** blends colours from the current cover into the interface.
- **Mini-player**: the mini-player button in the title bar, or **Settings → Appearance → Compact mini-player**. Leave it with the expand button.
- **Custom CSS**: choose a CSS file under **Settings → Appearance** to restyle Spotlight's main window.
- **General**: tray icon, start with your computer, start minimized, and **Resume your session** (with an option to stay paused on launch).
- **Shortcuts**: global shortcuts for play/pause, next, previous, like, volume, shuffle and repeat. They are empty by default.

## Small Display (Echo Show 5, spacedesk, small touch screens)

1. Connect the screen first. For an Echo Show 5, install spacedesk on Windows and open the spacedesk viewer in the Echo Show's browser so it becomes an extra Windows display.
2. Turn on **Small Display mode** with the tablet button in the title bar or **Settings → Appearance**.
3. In Now Playing, use the monitor button to pick the display. The layout adapts to landscape (for example 960 × 480) and portrait.

Screens:

- **Now Playing**: large previous / play / next, like, shuffle, repeat, seek and volume. The speaker button opens **Play on**.
- **Up Next**: opens at the current track. Tap a row to play it; scroll or drag, and move between groups of 60 at the ends of the list.
- **Browse**: search at the top; Home, Search, Library, Now Playing and Play/Pause on the bottom bar. Browse shows Spotlight's own lists, with Back.

The button with the desktop icon returns to the normal layout.

## Stream Deck and other companions

1. **Settings → Stream Deck & OBS**: turn on **Companion server**. It listens only on this computer, at `127.0.0.1:9873`.
2. Turn on **Pair a Stream Deck or companion**.
3. In your Stream Deck plugin, set the host to `127.0.0.1` and the port to `9873`, then start authorization. Plugins written for YTM Desktop work once their port is changed from 9863 to 9873.
4. Spotlight shows an approval window with the plugin name and a four-digit code. Check the code matches the plugin and choose **Allow**.

Paired companions are listed in the same section; the remove button next to one disconnects it immediately. Developers: see [COMPANION-API.md](COMPANION-API.md).

### Stream Deck plugin

Spotlight has its own Stream Deck plugin (Stream Deck 7.1 or later), with Play/Pause showing the album art, Next, Previous, Like, Shuffle, Repeat, Volume, Mute, Now Playing and a Stream Deck + dial.

1. Install it: download the `.streamDeckPlugin` file from the [latest release](https://github.com/Lostepic/Spotlight-Desktop/releases/latest) and double-click it. To build it yourself instead, use Node.js 24 (`cd streamdeck-plugin`, `npm install`, `npm run pack`); the file appears in `streamdeck-plugin/dist`.
2. In Spotlight, turn on **Companion and plugin server** and **Pair a Stream Deck or companion** (steps 1 and 2 above).
3. Drag any Spotlight action onto a key and press **Pair** in its settings panel. Approve the request in Spotlight after checking the four-digit code. You pair once for all keys.

Keys show "Not paired", "Offline" or "Pair again" when they cannot reach Spotlight. Details: [STREAM-DECK.md](STREAM-DECK.md).

## Other integrations

Discord, ListenBrainz and Last.fm are under **Settings → Discord & scrobbling**; the now-playing export is under **Settings → Stream Deck & OBS**; notifications are under **Settings → General**. Details are in [INTEGRATIONS.md](INTEGRATIONS.md).

- **Discord Rich Presence**: see [Discord](#discord) below.
- **ListenBrainz**: paste your user token from listenbrainz.org.
- **Last.fm**: create an API account at <https://www.last.fm/api/account/create>, paste the API key and shared secret, choose **Save**, then **Connect Last.fm** and approve in the browser. When you play on the official Spotify app, it may already scrobble to Last.fm itself; turn one of them off to avoid duplicates.
- **Now-playing export** writes `now-playing.txt`, `now-playing.json` and `now-playing-artwork.jpg` to `Documents/Spotlight Desktop` for OBS text and image sources.
- **Notifications** show a desktop notification when the track changes.

Tokens, secrets and sign-ins are stored with your operating system's secure storage and are never shown again in Settings.

## Lyrics, stats and power features

- **Lyrics**: synced lyrics come from [LRCLIB](https://lrclib.net). Choose **Lyrics** in the sidebar; on Small Display tap the lyrics button in the header. Lyrics are off until you turn them on: the first time, the lyrics view explains what is sent and offers **Turn on lyrics** (or use **Settings → Lyrics & stats**). Spotlight then sends the song title, artist, album and length to lrclib.net, and nothing else; results are cached on this computer. Tap a line to jump there, use **Back to now** after scrolling, and change the text size on Small Display.
- **Your Stats**: Spotlight records plays on this computer (a song counts after 30 seconds) and shows your top artists, songs and albums, a listening calendar, streaks and more. Open **Your Stats** in the sidebar. Pick a range (7 days, 4 weeks, 6 months, a calendar year or all time), sort by plays or minutes, and choose **Recap card** to save a shareable 1080 × 1350 PNG of your top artists and songs. Export your history as CSV or JSON, turn recording off, or clear it in **Settings → Lyrics & stats**. History never leaves this computer. **From Spotify** also shows Spotify's own top artists and songs.
- **Command palette**: press **Ctrl+K** (⌘K on macOS) anywhere in the main window. Type a command (play, like, shuffle, theme…), a time such as `1:30` to seek, `vol 40` for volume, or `sleep 20` for a sleep timer. It also searches Spotify. **Add to playlist…**: if you signed in before 0.2.0, sign in again so Spotlight may edit your playlists.
- **Sleep timer**: from the moon button in the player bar or Small Display, or the palette. Choose a preset, any number of minutes, or **End of this song**. The volume fades out over the last 30 seconds (0 to 120 in **Settings → Lyrics & stats**), playback pauses, and the volume goes back to where it was. Cancelling or quitting Spotlight during the fade also puts the volume back.
- **Ambient mode**: the sunrise button in the title bar shows a full-window clock and Now Playing. Small Display shows a clock after 10 minutes without playback (change or turn it off in Settings).
- **Stream Deck**: see [Stream Deck plugin](#stream-deck-plugin) below.

## Discord

Turn on **Discord rich presence** and your Discord profile shows **Listening to ...** with the song, the artists, the album art and a progress bar, whichever device is playing. The desktop Discord app must be running on the same computer (the browser version of Discord cannot show it). Spotlight finds Discord by itself, also when Discord starts after Spotlight or restarts.

- **Discord activity headline** picks what your member-list entry shows after "Listening to": the app name, the artist (default) or the song.
- **Show Discord playback button** adds an **Open in Spotify** button to your activity, so friends can open the track. It only appears when the track's Spotify link is known.
- **Keep presence while paused** (off by default): when off, your activity disappears as soon as you pause. When on, it stays with "Paused" and no progress bar. Stopping playback always clears it.
- **Test presence** shows a sample activity on your profile for 10 seconds, so you can check everything works. It also works while the integration is off.
- The status line under the setting says **Connected to Discord**, **Discord is not running** (Spotlight keeps trying in the background) or **Discord rejected the application ID**.

**Application ID.** Discord shows activities under a Discord application. If your Spotlight build does not include one yet, or you want your own:

1. Open <https://discord.com/developers/applications>, sign in, and choose **New Application**. Name it **Spotlight Desktop** (Discord shows this name in "Listening to ..." when the headline is set to the app name).
2. Optional but recommended: on **Rich Presence → Art Assets**, upload the Spotlight icon (`config/icons/spotlight-1024.png` in the source, or any square PNG of at least 512 × 512) and name the asset `spotlight`. It is shown when a track has no album art, and as the small badge on the album art.
3. On **General Information**, copy the **Application ID** (a number of 17 to 20 digits; it is public, not a secret).
4. In Spotlight, paste it in **Settings → Discord & scrobbling → Discord application ID**. Spotlight reconnects straight away.

Discord allows 5 activity updates every 20 seconds, so when you skip through many songs quickly your profile catches up a few seconds later. If nothing shows up, check that **Discord → User Settings → Activity Privacy → Share your detected activities with others** is on.

## Updates, uninstalling and reset

### Updates

**Settings → About** shows the version and the update state. Installed Windows builds that were built with an update feed check for updates on their own (shortly after start and then periodically), download them in the background and show **Restart to update** when one is ready. Builds without a feed, such as one you built yourself or ran unpacked, say **Updates are managed manually**: download the new version from the project's releases page (**View latest release**) and install it over the old one. Your settings and sign-in are kept. macOS and Linux builds are updated by installing the new package. Spotlight never installs an update without you restarting it.

### Uninstalling

- **Windows (installer)**: Settings → Apps → Installed apps → Spotlight Desktop → Uninstall. Unpacked builds are removed by deleting their folder.
- **macOS**: drag Spotlight Desktop from Applications to the Bin. **Linux**: remove the package with your package manager.
- Uninstalling leaves your settings, sign-in and listening history in the app's data folder (usually `%APPDATA%\Spotlight Desktop` on Windows). Delete that folder to remove them as well.
- Spotlight also stays in your Spotify account's list of connected apps until you remove it at <https://www.spotify.com/account/apps/>. You can delete your developer app on the Spotify developer dashboard if you no longer want it.

### Reset

**Settings → About → Reset all data** signs you out, restores every setting to its default and deletes the listening history, cached lyrics and local performance data on this computer. It asks for confirmation, restarts Spotlight and cannot be undone. It does not change your Spotify account. To forget only the sign-in use **Disconnect** in **Settings → Spotify account**. **Export diagnostics** and **Open logs folder** are in the same place; see [Troubleshooting](TROUBLESHOOTING.md).

## Coming from YTM Desktop

Spotlight Desktop started from [YTM Desktop](https://github.com/ytmdesktop/ytmdesktop) (YouTube Music Desktop App) and is licensed under the same GPL. It is a different app for a different service:

- It plays Spotify, not YouTube Music, and needs Spotify Premium plus your own Client ID (see [First-run setup](#first-run-setup)).
- It keeps its own settings and data; nothing is imported from YTM Desktop, and both apps can be installed side by side.
- The companion server listens on port **9873** instead of 9863, so a YTM Desktop Stream Deck plugin or script works with Spotlight once its port is changed and it is paired again. Track and album ids are Spotify URIs, dislike does nothing and `adPlaying` is always false. See [Porting a YTM Desktop Stream Deck plugin](COMPANION-API.md#porting-a-ytm-desktop-stream-deck-plugin) and [Stream Deck](STREAM-DECK.md#existing-ytm-desktop-plugins).
