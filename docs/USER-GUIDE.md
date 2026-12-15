# Spotlight Desktop user guide

Spotlight Desktop is an independent client for Spotify. It is not affiliated with or endorsed by Spotify.

## Playback modes

Choose a mode in **Settings → Playback → Playback mode**.

- **Web player** (default): Spotify's web player runs inside the app. Sign in with your Spotify account. Audio quality is whatever Spotify serves its web player for your account; Premium accounts get the highest web quality. Choose your output device under **Settings → Playback**.
- **Spotify Connect**: the app controls playback on another Spotify device, such as the official Spotify desktop app (which plays Spotify's highest quality tiers, including lossless where your plan offers it). This mode needs a Spotify Premium account and a Spotify developer **Client ID** (create an app at developer.spotify.com, add the redirect URI shown in Settings, then paste the Client ID).

## Small displays

With the display already connected (for example an Echo Show 5 through spacedesk on Windows), turn on **Small Display mode** using the tablet button or **Settings → Appearance**. Use the monitor button in Now Playing to choose the display.

- **Browse:** search at the top; Home, Explore, Library, Now Playing and Play/Pause on the bottom bar.
- **Up Next:** opens at the current track. Tap a row to play it; move between groups of 60 at the ends of the list.

## Integrations

Enable the local companion server under **Settings → Integrations** to use a compatible Stream Deck connector. Open pairing, select **Authorize** in your connector and approve the matching code in Spotlight Desktop. The local endpoint is `127.0.0.1:9863`; the v1 API is compatible with connectors written for YTM Desktop.

Now-playing export writes local text and JSON files (Documents/Spotlight Desktop) for OBS or other tools. Discord Rich Presence, ListenBrainz and Last.fm scrobbling are optional. Saved tokens are kept in the operating system's secure storage and never shown again in Settings.
