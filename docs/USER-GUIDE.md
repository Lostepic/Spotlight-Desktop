# Spotlight Desktop user guide

Spotlight Desktop is an independent client for Spotify. It is not affiliated with or endorsed by Spotify.

Settings open from the gear in the title bar (or the tray menu). They have eight tabs: General, Appearance, Playback, Spotify Connect, Audio, Integrations, Shortcuts and About. The search box at the top searches every tab.

## Choosing a playback mode

Open **Settings → Playback** and choose **Playback mode**. The two cards on that tab compare the modes.

- **Built-in web player** (default). Spotify's web player runs inside the app. Works with Free and Premium. Quality is what Spotify serves its web player (up to about 256 kbps AAC with Premium). No in-app equalizer, because the stream is DRM-protected.
- **Spotify Connect**. Spotlight remote-controls the official Spotify app or another Spotify Connect device, which plays the audio at its own quality (including lossless in the official app where your plan has it). Needs Premium and a one-time developer-app setup.

You can switch at any time. Themes, the mini-player, Small Display, shortcuts and integrations work in both modes.

## Built-in web player

1. Start the app. On first launch it downloads the Widevine module, which takes a few seconds. **Settings → Playback** shows its status.
2. Sign in to Spotify in the player view, the same way you would on open.spotify.com.
3. Optional: choose an output device under **Settings → Audio → Output device**. **System default** follows Windows. Device names appear once the player has permission to see them; otherwise they show as "Output device 1, 2, …".

If the player says the browser is not supported or protected content is unavailable, choose **Reload player**. If that does not help, use Connect mode.

## Spotify Connect

### One-time setup: create your Spotify developer app

Spotify only lets third-party apps control playback through its Web API, and each user brings their own free developer app. **Settings → Spotify Connect** shows these steps with a link and a Copy button.

1. Go to <https://developer.spotify.com/dashboard> and sign in with your Spotify account. Accept the developer terms if asked.
2. Choose **Create app**. Any name and description are fine (for example "My Spotlight"). Under "Which API/SDKs are you planning to use?", tick **Web API**.
3. In **Redirect URIs**, add exactly:

   ```
   http://127.0.0.1:4381/callback
   ```

   Spotify does not accept `localhost` here; it must be `127.0.0.1`. Save the app.
4. Open the app's **Settings** and copy the **Client ID**. You do not need the client secret.
5. New developer apps are in Spotify's personal tier: the app owner needs Premium and only up to 5 Spotify accounts can sign in. If you want another account to use your Client ID, add it under **User Management**.
6. In Spotlight, open **Settings → Spotify Connect**, paste the Client ID and choose **Connect Spotify account**. Your browser opens Spotify's sign-in page; approve it and return to the app. **Cancel** stops a sign-in you did not finish.

Your sign-in is kept encrypted with your operating system's secure storage. **Disconnect** forgets it. Changing the Client ID also signs you out.

### Everyday use

- Start the official Spotify app (or **Open Spotify app** in Settings). Spotlight shows what is playing on your account and controls it.
- **Choose device** (the device card in the sidebar, or the speaker button in Small Display) moves playback to another Spotify Connect device. The star in **Settings → Spotify Connect → Devices** sets your preferred device.
- **Start playback on my preferred device**: when nothing is playing anywhere, Play sends playback to your preferred device or this computer's Spotify app.
- **Open the Spotify app automatically**: when no device is available at all, Spotlight starts the official app.
- **Answer media keys in Connect mode** is off by default, because the official app already handles media keys. Turn it on only when the official app is not running on this computer.

### Best sound quality

- In the official Spotify app, open **Settings → Audio quality** and set **Streaming quality** (and **Download** if you use it) to **Lossless** or **Very high**. Lossless needs a plan that includes it.
- For an equalizer, use a system-wide EQ such as [Equalizer APO](https://sourceforge.net/projects/equalizerapo/) on Windows. It applies to the official app. **Settings → Audio** has links for both.

Known limits: Spotify's Web API cannot jump straight into the queue, so picking a song far down Up Next may skip forward several times or start that song on its own. The Web API does not report the actual stream quality, so the device badge shows "Lossless via Spotify app" as a hint.

## Appearance and windows

- **Theme**: the palette button in the title bar, or **Settings → Appearance → Theme**: Midnight, Graphite (true black), Aurora or Daylight. **Tint with album artwork** blends colours from the current cover into the interface.
- **Mini-player**: the mini-player button in the title bar, or **Settings → Appearance → Compact mini-player**. Leave it with the expand button.
- **Custom CSS** (built-in player only): choose a CSS file under **Settings → Appearance**.
- **General**: tray icon, start with your computer, start minimized, and **Resume your session** (with an option to stay paused on launch).
- **Shortcuts**: global shortcuts for play/pause, next, previous, like, volume, shuffle and repeat. They are empty by default.

## Small Display (Echo Show 5, spacedesk, small touch screens)

1. Connect the screen first. For an Echo Show 5, install spacedesk on Windows and open the spacedesk viewer in the Echo Show's browser so it becomes an extra Windows display.
2. Turn on **Small Display mode** with the tablet button in the title bar or **Settings → Appearance**.
3. In Now Playing, use the monitor button to pick the display. The layout adapts to landscape (for example 960 × 480) and portrait.

Screens:

- **Now Playing**: large previous / play / next, like, shuffle, repeat, seek and volume. In Connect mode a speaker button opens the device picker.
- **Up Next**: opens at the current track. Tap a row to play it; scroll or drag, and move between groups of 60 at the ends of the list.
- **Browse**: search at the top; Home, Search, Library, Now Playing and Play/Pause on the bottom bar. In web mode Browse shows the Spotify web player itself; in Connect mode it shows Spotlight's own lists, with Back.

The button with the desktop icon returns to the normal layout.

## Stream Deck and other companions

1. **Settings → Integrations**: turn on **Companion and plugin server**. It listens only on this computer, at `127.0.0.1:9873`.
2. Turn on **Pair a Stream Deck or companion**.
3. In your Stream Deck plugin, set the host to `127.0.0.1` and the port to `9873`, then start authorization. Plugins written for YTM Desktop work once their port is changed from 9863 to 9873.
4. Spotlight shows an approval window with the plugin name and a four-digit code. Check the code matches the plugin and choose **Allow**.

Paired companions are listed in the same section; the remove button next to one disconnects it immediately. Developers: see [COMPANION-API.md](COMPANION-API.md).

## Other integrations

All under **Settings → Integrations**. Details are in [INTEGRATIONS.md](INTEGRATIONS.md).

- **Discord Rich Presence** shows what you are listening to. It needs a Discord application id; until Spotlight ships one, create an application at <https://discord.com/developers/applications> and paste its id in **Discord application ID (optional)**.
- **ListenBrainz**: paste your user token from listenbrainz.org.
- **Last.fm**: create an API account at <https://www.last.fm/api/account/create>, paste the API key and shared secret, choose **Save**, then **Connect Last.fm** and approve in the browser. In Connect mode the official Spotify app may already scrobble to Last.fm; turn one of them off to avoid duplicates.
- **Now-playing export** writes `now-playing.txt`, `now-playing.json` and `now-playing-artwork.jpg` to `Documents/Spotlight Desktop` for OBS text and image sources.
- **Notifications** show a desktop notification when the track changes.

Tokens, secrets and sign-ins are stored with your operating system's secure storage and are never shown again in Settings.
