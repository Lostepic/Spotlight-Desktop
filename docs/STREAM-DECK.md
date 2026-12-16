# Stream Deck plugin

Spotlight has its own Elgato Stream Deck plugin in `streamdeck-plugin/`, so you do not need a third-party YouTube Music Desktop plugin. It uses the [companion API](COMPANION-API.md) v2 on `127.0.0.1:9873`. It works whichever device is playing (the built-in engine or any other Spotify Connect device).

- Plugin UUID: `cloud.aaran.spotlight`
- Built with the official Stream Deck SDK (`@elgato/streamdeck` 3.x, manifest `SDKVersion` 3, Node.js 24 runtime)
- Needs Stream Deck 7.1 or later, on Windows 10+ or macOS 13+

## Actions

| Action | Key shows | Press |
| --- | --- | --- |
| Play / Pause | Album art with a round play or pause badge, circled by a thin gradient progress ring that moves in 1% steps | Play or pause |
| Next / Previous | Bold skip glyph on a soft disc; flashes the accent gradient while pressed | Next or previous track |
| Like | Gradient-filled heart when the track is in Liked Songs, white outline when not, dim when unknown | Save or remove |
| Shuffle | Glyph in a gradient disc with "Shuffle on" when on, muted glyph with "Shuffle off" when off | Toggle shuffle |
| Repeat | Off (muted, "Repeat off"), all (gradient disc, "Repeat all"), one track (gradient disc with a "1", "Repeat one") | Cycle off > all > one |
| Volume Up / Volume Down | Speaker with + or -, the volume as a large number and a 10-segment level bar (or "Muted") | Change volume. The step is set per key (1-25); empty uses the Volume step from Spotlight's Shortcuts settings |
| Mute | Speaker with sound waves ("Sound on"), or a gradient speaker with a slash ("Muted") | Mute or unmute |
| Now Playing | Album art with a dark gradient, a 21 px title that scrolls when it is too long, the artist and a thin progress bar; a pause badge while paused | Play or pause |
| Now Playing Dial (Stream Deck +) | Touch strip: blurred, darkened art background, rounded cover, title, artist, elapsed / total and a gradient progress bar. Turning the dial switches the strip to a volume view (speaker, big percentage, level bar) for 1.5 s | See below |

Dial:

- Rotate: volume (default 2 per tick, 1-10).
- Press and rotate: seek (default 5 s per tick, 1-30 s). The strip shows the target time; the seek is sent when you stop turning.
- Press, or tap the strip: play or pause.
- Long-touch the strip: next track.

While Spotlight is not connected, every key shows its glyph dimmed with a short caption and a status dot: "Not paired", "Connecting", "Offline", "Pairing" or "Pair again". Pressing a key then shows the Stream Deck alert and retries the connection straight away.

## Setup

1. In Spotlight, open **Settings > Integrations** and turn on **Companion and plugin server**.
2. Turn on **Pair a Stream Deck or companion** under it.
3. Install the plugin (see Building below), drag any Spotlight action onto a key, and press **Pair** in its property inspector.
4. The property inspector shows a four-digit code. Spotlight opens an approval window with "Stream Deck (Spotlight plugin)" and the same code. Approve it.

The property inspector shows the connection status, what is playing and on which device, and has **Retry**, **Forget**, and **Host**/**Port** fields. Pairing is shared by all actions; you pair once.

## How it works

- One Socket.IO connection to `/api/v2/realtime` is shared by every action. State arrives as `state` events; commands go out as `command` events with acknowledgements.
- Reconnects with exponential backoff (1 s, 2 s, 4 s ... up to 30 s, plus up to 20% jitter). A refused token stops the retries and asks you to pair again.
- Key images are SVG data URLs built in `src/render.ts`: dark rounded tiles (#1a1a2a to #0d0d16), the brand gradient (#ffb347, #ff4f8b, #7b5cff) for active states, and a shared 144 px glyph grid. No native canvas or image library is used.
- A pressed key flashes the accent gradient for about 0.2 s. The Play / Pause ring and the Now Playing bar are redrawn on the 450 ms ticker, but the image only changes (and is only sent) once per 1% of progress.
- Album art is downloaded once per track from Spotify's image CDN (`*.scdn.co`, `*.spotifycdn.com` over HTTPS only, at most 2 MB, 24 images cached) and embedded in the SVG, because Stream Deck does not load remote images.
- The touch strip uses two layouts, `layouts/now-playing.json` and `layouts/volume.json`. The dial switches between them with `setFeedbackLayout`, and only the items that changed since the last frame are sent, so the art is sent once per track. Progress on the touch strip is interpolated locally from `progressMs`, `progressUpdatedAt` and `serverTime`, so it does not need a state update every second.
- Dial turns are coalesced (one command per 120 ms at most) to stay well inside the socket limit of 20 commands per 2 seconds.

## Security

- Host must be `127.0.0.1`, `localhost` or `[::1]`. The plugin refuses anything else, so the token is never sent off the computer.
- The token is kept in the plugin's Stream Deck global settings, which only this plugin can read. The property inspector never receives it.
- **Forget** removes the token from the Stream Deck. Revoke the device in Spotlight's companion settings too if you no longer use it. Revoking it in Spotlight disconnects the plugin immediately, and the keys show "Pair again".
- The property inspector loads no remote scripts and has a Content Security Policy that only allows the Stream Deck WebSocket.

## Building

The plugin is a separate npm package. It is not part of the app's Yarn workspace, and the app's ESLint and TypeScript configs ignore the folder.

```bash
cd streamdeck-plugin
npm install
npm run typecheck   # tsc for the plugin and the tests
npm test            # unit tests (render, logic) and a client test against a local Socket.IO stand-in
npm run build       # rollup -> cloud.aaran.spotlight.sdPlugin/bin/plugin.js
npm run validate    # streamdeck validate
npm run preview -- <outDir> [art.jpg]   # contact sheet of every key state and the strip (needs Chrome)
npm run pack        # build, then streamdeck pack -> dist/cloud.aaran.spotlight.streamDeckPlugin
```

Double-click `dist/cloud.aaran.spotlight.streamDeckPlugin` to install it. For development, `npm run link` links the folder into Stream Deck and `npm run watch` rebuilds and restarts the plugin on every change (`streamdeck dev` enables the property inspector debugger at `http://localhost:23654/`).

`npm run images` regenerates the action-list icons and default key images in `cloud.aaran.spotlight.sdPlugin/imgs/actions` from `src/render.ts`. The plugin icons `imgs/plugin/marketplace.png` (256 px) and `marketplace@2x.png` (512 px) are downscaled from `config/icons/spotlight-1024.png`; `imgs/plugin/category.svg` is the white "S" from `config/icons/spotlight-mono.svg`.

## Files

| Path | Purpose |
| --- | --- |
| `src/plugin.ts` | Entry point: registers the actions and handles property inspector messages |
| `src/client.ts` | Companion connection, backoff and pairing |
| `src/hub.ts` | Shared state, artwork and the redraw ticker |
| `src/render.ts` | State to key image (SVG) and touch strip values |
| `src/logic.ts` | Pure helpers: host validation, backoff, progress, dial maths, marquee |
| `src/artwork.ts` | Artwork download and cache |
| `src/actions/keys.ts`, `src/actions/dial.ts` | Actions |
| `cloud.aaran.spotlight.sdPlugin/manifest.json` | Plugin manifest |
| `cloud.aaran.spotlight.sdPlugin/layouts/now-playing.json`, `volume.json` | Touch strip layouts (now playing, and the volume view shown while turning the dial) |
| `scripts/preview.mjs` | Renders every key state and the strip into a labelled contact sheet (HTML, plus PNG with Chrome) |
| `cloud.aaran.spotlight.sdPlugin/ui/spotlight.*` | Property inspector |

## Testing status

The plugin was validated with `streamdeck validate`, packed with `streamdeck pack`, and its logic is unit tested, including a client test against a stand-in companion server. It has not been tested on Stream Deck hardware or in the Stream Deck app yet. Things to check on a real device: SVG art rendering on keys, the touch strip layout, and dial press-and-rotate seeking.

## Existing YTM Desktop plugins

YTM Desktop Stream Deck plugins still work through the v1 API: change their port to 9873. See [Porting a YTM Desktop Stream Deck plugin](COMPANION-API.md#porting-a-ytm-desktop-stream-deck-plugin).
