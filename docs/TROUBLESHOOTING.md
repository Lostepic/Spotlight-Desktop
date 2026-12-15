# Troubleshooting and FAQ

Spotlight Desktop is an independent client and is not affiliated with or endorsed by Spotify. Most problems fall into one of the groups below. Before you dig in, two buttons help: **Settings → About → Open logs folder** and **Export diagnostics** (a redacted text report you can attach to a bug report; it never contains tokens, your Client ID or your name).

## Quick checks

1. Spotlight needs **Spotify Premium** and a Spotify developer app of your own (a Client ID). See the [first-run setup](USER-GUIDE.md#first-run-setup).
2. In **Settings → Spotify account** you should be signed in, and in **Settings → Playback** the built-in player should say it is ready.
3. Restart Spotlight. Most one-off glitches (a stuck device list, a sign-in that did not finish) go away.

## Symptoms

### Spotify refuses the sign-in

- The redirect URI in your Spotify developer app must be exactly `http://127.0.0.1:4381/callback`. Spotify does not accept `localhost`, and a trailing slash or `https` is a different address.
- Paste the **Client ID** (not the client secret) from your developer app's Settings page. A Client ID is 32 letters and numbers.
- New developer apps start in Spotify's development mode: the app owner needs Premium and only up to **5 Spotify accounts** can sign in. If you are not the owner, ask them to add your account under **User Management** in the dashboard.
- Tick both **Web API** and **Web Playback SDK** when you create the app. If the app is older, open its settings on the dashboard and add **Web Playback SDK**.
- If port 4381 is busy, Spotlight falls back to another local port. Then Spotify may reject the redirect; close whatever uses 4381 (another Spotlight window, a development server) and try again.
- **Cancel sign-in** in the setup or in Settings stops a sign-in you did not finish, and you can start again.

### "Premium required" or playback does not start

The Web Playback SDK and the Web API playback controls only work with Spotify Premium. A free account can sign in but cannot play or control playback. Premium that was bought very recently can take a few minutes to show up; sign out and in again after that. If you used Spotlight before 0.3.0, choose **Sign in again to enable the built-in player** (it needs extra permissions).

### The built-in player says protected playback (Widevine) is not ready

Spotlight plays through Widevine, which Electron downloads and updates on first start. It needs an internet connection and a few seconds to a minute.

- Wait and check **Settings → Playback**. A restart often finishes the component update.
- Builds you compile yourself use a development VMP signature. Spotify may refuse protected playback, or high quality, on such builds. Official builds are VMP-signed; see [DEVELOPMENT.md](DEVELOPMENT.md#widevine-castlabs-electron) to sign your own.
- Security software that blocks writing to the app's data folder can stop the Widevine download. Allow the app and restart.
- Meanwhile you can still **Play on** another device (the official Spotify app, a phone or a speaker).

### No sound, or sound from the wrong speaker

- The built-in player plays through the Windows default output device. To use another, open Windows Settings → System → Sound → Volume mixer and choose an output device for Spotlight Desktop. Spotlight has no in-app speaker picker.
- Check Spotlight's own volume and the Windows mixer. **Settings → Playback** shows whether the built-in player is active; if another device is playing, the sound comes from that device.
- If the built-in player does not appear in **Play on**, see the Widevine item above, then switch it off and on under **Settings → Playback → Built-in player**.

### Sound quality: 256 kbps, and where is lossless?

The built-in player streams what Spotify gives its web player: up to about 256 kbps AAC. Lossless is only available in the official Spotify app. Choose it under **Play on**, then set **Streaming quality** to **Lossless** in the official app (**Settings → Audio quality**; your plan must include lossless). Spotlight keeps controlling it. Spotlight has no equalizer of its own because the stream is DRM-protected; a system-wide EQ such as Equalizer APO still works.

### Stream Deck or companion cannot connect (port 9873)

- Turn on **Companion server** in **Settings → Stream Deck & OBS**, then use **Pair a Stream Deck or companion** and enter the code shown there. The server only listens on `127.0.0.1`, port **9873** (YTM Desktop used 9863; change the port in a plugin written for it).
- If Spotlight could not open the port, another program probably uses it. Check with `netstat -ano | findstr 9873` in a terminal, close that program, and restart Spotlight.
- A plugin that shows "Pair again" lost its pairing. Remove it in **Settings → Stream Deck & OBS** and pair again. Pairing requests are rate limited (about 20 per second); if a plugin retries in a tight loop, wait a few seconds.
- Match the four-digit code in the approval window with the one in the plugin before you choose **Allow**.
- More: [STREAM-DECK.md](STREAM-DECK.md), [COMPANION-API.md](COMPANION-API.md).

### Discord shows nothing

- The desktop Discord app has to be running on the same computer; Discord in a browser cannot show an activity.
- In Discord, **User Settings → Activity Privacy → Share your detected activities with others** must be on.
- Use **Test presence** in **Settings → Discord & scrobbling**. The status line says whether Discord is not running, connected, or rejected the application ID.
- Discord limits updates to 5 per 20 seconds, so skipping quickly makes the profile catch up a few seconds later.

### Lyrics do not appear

Lyrics are off until you turn them on (**Settings → Lyrics & stats**), because the song's title, artist, album and length are sent to lrclib.net. Not every song has lyrics there; synced lyrics are rarer than plain ones. Check your internet connection if nothing loads.

### Where are my logs and data?

- Logs: **Settings → About → Open logs folder**. On Windows this is usually `%APPDATA%\Spotlight Desktop\logs`.
- Settings, history and caches live in the app's data folder, usually `%APPDATA%\Spotlight Desktop` on Windows (`~/Library/Application Support/Spotlight Desktop` on macOS, `~/.config/Spotlight Desktop` on Linux). Your sign-in is kept encrypted with the operating system's secure storage.
- Before you share a log or a screenshot, look it over. **Export diagnostics** does the redaction for you; raw log files are not guaranteed to be free of personal details. Never post your Client ID, tokens or API keys.

### Start over (reset)

- **Settings → About → Reset all data** signs you out, restores every setting to its default and deletes the listening history, cached lyrics and local performance data on this computer, then restarts Spotlight. It asks for confirmation first and cannot be undone.
- To forget only the Spotify sign-in, use **Disconnect** in **Settings → Spotify account**. To remove Spotlight from your Spotify account entirely, remove access at <https://www.spotify.com/account/apps/>.
- Uninstalling: see [Updates, uninstalling and reset](USER-GUIDE.md#updates-uninstalling-and-reset).

### Windows SmartScreen warns about the installer

Builds that are not code-signed show "Windows protected your PC" (SmartScreen) or "unknown publisher", because Windows has not seen the file before. Only run installers you built yourself or downloaded from the project's own releases page, and compare the file with what the release notes list. Choosing **More info → Run anyway** is your decision; Spotlight does not ask you to disable antivirus or SmartScreen. See the code signing notes in [DEVELOPMENT.md](DEVELOPMENT.md#code-signing).

## FAQ

**Do I need Spotify Premium?** Yes. Spotify only allows playback through its Web Playback SDK and control through its Web API for Premium accounts.

**What is a Client ID, and why do I need my own?** Spotify only lets an app call its Web API through a developer app registered by someone. Instead of sharing one app (which Spotify would limit for everyone), you create a free one of your own once; Spotlight uses it with PKCE sign-in, so no client secret is ever needed or stored. The Client ID is not a password, but do not post it publicly.

**Why only 5 users?** Spotify's development mode for new developer apps allows up to 5 accounts besides the owner's. It is Spotify's limit, not Spotlight's. Add each account under **User Management** in the dashboard.

**Does Spotlight block or skip ads?** No, never. Spotlight does not block, mute or skip Spotify's ads, and it never will. Ads play as Spotify serves them (Premium plans do not get them). It also does not download, decrypt or record audio, and it does not use librespot.

**Can I use it with a free account?** No, see Premium above.

**Is it official?** No. Spotlight Desktop is an independent open-source project, not affiliated with, endorsed or sponsored by Spotify. Spotify is a trademark of Spotify AB.

**Is my listening data sent anywhere?** Play history stays on your computer. Lyrics lookups (opt-in) send title, artist, album and length to lrclib.net. Scrobbling, Discord and the companion server only run when you turn them on.

**I used YTM Desktop before.** See [Coming from YTM Desktop](USER-GUIDE.md#coming-from-ytm-desktop).

Still stuck? Open an issue and attach the output of **Export diagnostics**. See [CONTRIBUTING.md](../CONTRIBUTING.md) and [SECURITY.md](../SECURITY.md) (security problems go through the private route there, not a public issue).
