# Companion API

Spotlight Desktop can run a small local server so tools such as a Stream Deck plugin, a macro pad or an OBS script can show what is playing and control playback. It works whichever Connect device is playing (the built-in player or another device). Commands go through the same `PlaybackManager` as the app's own buttons.

- Off by default. Turn it on in **Settings → Integrations → Companion and plugin server**.
- Listens only on `127.0.0.1`, port **9873** (`COMPANION_SERVER_DEFAULT_PORT` in `src/shared/integrations/companion-server/types.ts`). YouTube Music Desktop uses 9863, so both apps can run side by side.
- Every request needs a token from the pairing flow below, except `GET /metadata` and the two pairing endpoints.
- Needs the operating system's encrypted storage (`safeStorage`). Without it the server does not start.

Source: `src/main/integrations/companion-server/**`.

## Versions

| Version | Shape                                                                                | Use it for                                                                                  |
| ------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| `v1`    | The JSON shape of the YTMDesktop companion API (`player`, `video`, numeric states).  | Existing YTMDesktop Stream Deck plugins and scripts: change the port to 9873 and they work. |
| `v2`    | The app's own `PlayerSnapshot` and `PlayerCommand` types (`src/shared/playback.ts`). | New clients. Spotify URIs, milliseconds, device and Connect commands.                       |

`GET /metadata` returns `{ "apiVersions": ["v1", "v2"] }`.

A token from the pairing flow works with both versions.

## Security

- The server rejects any request whose `Host` header is not `localhost`, `127.0.0.1` or `[::1]` (this blocks DNS rebinding).
- Browser pages cannot use the API. Allowed `Origin` values are none (native clients), `null`, `file://`, or a loopback `http(s)` origin. Other origins get `403 FORBIDDEN`, and WebSocket upgrades from them are refused. **Allow browser communication** (CORS wildcard, under the companion server setting) lifts the origin check. Use it for development only.
- Tokens are 512 random hex characters. The app stores only their SHA-256 hashes, encrypted with `safeStorage`. Revoking a device in Settings disconnects its sockets in every namespace straight away.
- Every route is rate limited (details below). Pairing has its own budget.

## Pairing (authorization)

1. The user turns on **Pair a Stream Deck or companion** under the companion server setting. Pairing closes when a device is approved or the user turns it off.
2. `POST /api/v1/auth/requestcode`

   ```json
   { "appId": "my-deck", "appName": "My Stream Deck plugin", "appVersion": "1.0.0" }
   ```
   - `appId`: 2–32 characters `a-z 0-9 _ -`
   - `appName`: 2–48 characters
   - `appVersion`: semver

   Response `{ "code": "0421" }`. Show the code to the user. It expires after 60 seconds.

3. `POST /api/v1/auth/request` with `{ "appId": "my-deck", "code": "0421" }`. Spotlight shows an approval window with the app name and code. The request stays open until the user decides, for at most 30 seconds.
   - Approved: `{ "token": "<token>" }`. Pairing closes.
   - Denied or timed out: `403 AUTHORIZATION_DENIED`.
4. Send the token as the raw `Authorization` header value (no `Bearer` prefix), or as `auth.token` in the Socket.IO handshake.

Pairing again with the same `appId` replaces that app's previous token.

## v1 (YTMDesktop compatible)

### `GET /api/v1/state`

Rate limit: 1 request per 100 ms per token. Use the realtime socket for updates.

```jsonc
{
  "player": {
    "trackState": 1,            // -1 unknown, 0 paused, 1 playing, 2 buffering
    "videoProgress": 12.3,      // seconds
    "volume": 70,               // 0-100
    "muted": false,
    "adPlaying": false,         // always false
    "queue": {
      "autoplay": false,
      "items": [{ "thumbnails": [{ "url": "...", "width": 300, "height": 300 }], "title": "...", "author": "A, B",
                  "duration": "3:20", "selected": true, "videoId": "spotify:track:...", "counterparts": [] }],
      "automixItems": [],
      "isGenerating": false,
      "isInfinite": false,
      "repeatMode": 0,          // -1 unknown, 0 off, 1 all (context), 2 one (track)
      "selectedItemIndex": 0
    }                           // or null
  },
  "video": {
    "author": "A, B", "channelId": "", "title": "...", "album": "...", "albumId": "22-char id" ,
    "likeStatus": 2,            // 2 liked, 1 not liked, -1 unknown
    "thumbnails": [ ... ], "durationSeconds": 200, "id": "spotify:track:...",
    "isLive": false, "videoType": 0,   // 0 track, 3 podcast episode
    "metadataFilled": true
  },                            // or null
  "playlistId": "spotify:playlist:...",   // current context URI or null
  // Spotlight additions, ignored by YTMDesktop clients:
  "provider": "connect",        // always "connect" (earlier versions also reported "web")
  "shuffle": false,
  "device": { "id": "...", "name": "...", "type": "Computer" }   // Connect device or null
}
```

`id`/`videoId` fields hold Spotify URIs, not YouTube ids.

### `POST /api/v1/command`

Rate limit: 1 per 100 ms per token. The response is `204`, or an error (see below). Body: `{ "command": "...", "data": ... }`.

| command                      | data                                            | Effect                                                                                                                                 |
| ---------------------------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `playPause`, `play`, `pause` |                                                 |                                                                                                                                        |
| `next`, `previous`           |                                                 |                                                                                                                                        |
| `volumeUp`, `volumeDown`     |                                                 | Uses the volume step from the Shortcuts settings                                                                                       |
| `setVolume`                  | number 0–100                                    |                                                                                                                                        |
| `mute`, `unmute`             |                                                 |                                                                                                                                        |
| `seekTo`                     | seconds, 0 to duration                          |                                                                                                                                        |
| `shuffle`                    |                                                 | Toggles shuffle                                                                                                                        |
| `repeatMode`                 | 0 off, 1 all, 2 one                             |                                                                                                                                        |
| `playQueueIndex`             | integer index into `player.queue.items`         |                                                                                                                                        |
| `changeVideo`                | `{ "videoId"?: string, "playlistId"?: string }` | `videoId` is a Spotify URI or a 22-character track id. `playlistId` is a Spotify context URI. Both: play the track within the context. |
| `toggleLike`                 |                                                 | Save to / remove from Liked Songs                                                                                                      |
| `toggleDislike`              |                                                 | Accepted for compatibility. Does nothing: Spotify has no dislike.                                                                      |

### `GET /api/v1/playlists`

Rate limit: 1 per 30 s per token. Returns the user's playlists from the active provider:
`[{ "id": "spotify:playlist:...", "title": "...", "thumbnails": [...], "thumbnailUrl": "..." }]`.

### Realtime: Socket.IO namespace `/api/v1/realtime`

WebSocket transport only. Connect with `io("http://127.0.0.1:9873/api/v1/realtime", { transports: ["websocket"], auth: { token } })`.
Event `state-update` carries the same object as `GET /api/v1/state` on every player change. v1 sockets receive only.

## v2

### `GET /api/v2/state`

Rate limit: 10 per second per token. Returns `PlayerSnapshot` plus `serverTime`:

```jsonc
{
  "provider": "connect",
  "track": {
    "id": "4uLU6hMCjMI75M1A2tKUQC",
    "uri": "spotify:track:4uLU6hMCjMI75M1A2tKUQC",
    "title": "...",
    "artists": ["..."],
    "album": "...",
    "albumId": "...",
    "artworkUrl": "https://i.scdn.co/image/...",
    "artwork": [{ "url": "...", "width": 640, "height": 640 }],
    "durationMs": 200000,
    "explicit": false,
    "liked": true,
    "kind": "track" // or "episode"
  },
  "state": "playing", // "unknown" | "paused" | "playing" | "buffering"
  "progressMs": 12345,
  "progressUpdatedAt": 1765800000000,
  "volume": 70,
  "muted": false,
  "shuffle": false,
  "repeat": "off", // "off" | "context" | "track"
  "queue": { "items": [/* QueueItem */], "currentIndex": 0 }, // or null
  "context": { "uri": "spotify:playlist:...", "title": "..." }, // optional
  "device": { "id": "...", "name": "Living room", "type": "Speaker", "active": true, "volume": 40 }, // optional
  "audioQuality": "Lossless (official app)", // optional
  "serverTime": 1765800000500
}
```

While `state` is `playing`, the current position is `progressMs + (serverTime - progressUpdatedAt)` at the moment of the response. Later, add your own elapsed time.

### `POST /api/v2/command`

Rate limit: 10 per second per token. Body limit: 4 KB. The body is one `PlayerCommand`. The response is `204`, or `400 INVALID_COMMAND` if the command does not validate (`parsePlayerCommand`).

```jsonc
{ "type": "play" } | { "type": "pause" } | { "type": "playPause" } | { "type": "next" } | { "type": "previous" }
{ "type": "seekTo", "positionMs": 60000 }
{ "type": "setVolume", "volume": 50 }
{ "type": "volumeUp", "step": 5 } | { "type": "volumeDown" }
{ "type": "mute" } | { "type": "unmute" }
{ "type": "toggleShuffle" } | { "type": "setShuffle", "shuffle": true }
{ "type": "setRepeat", "repeat": "context" } | { "type": "cycleRepeat" }
{ "type": "toggleLike" }
{ "type": "playQueueIndex", "index": 3, "uri": "spotify:track:..." }   // uri optional, guards against a changed queue
{ "type": "playUri", "uri": "spotify:track:...", "contextUri": "spotify:album:..." }   // contextUri optional
{ "type": "transferToDevice", "deviceId": "...", "play": true }   // Play on
```

### `GET /api/v2/devices`

Rate limit: 1 per 5 s per token. Returns `PlaybackDevice[]`: your Spotify Connect devices, with the built-in engine marked `isEngine: true` (an empty list while signed out).

### `GET /api/v2/playlists`

Rate limit: 1 per 30 s per token. Returns the library as `MediaItem[]` (`{ uri, kind, title, subtitle?, artworkUrl? }`) with every kind the provider reports. Filter `kind === "playlist"` yourself.

### Realtime: Socket.IO namespace `/api/v2/realtime`

```js
const socket = io("http://127.0.0.1:9873/api/v2/realtime", { transports: ["websocket"], auth: { token } });
socket.on("state", snapshot => render(snapshot)); // sent on connect and on every change
socket.emit("command", { type: "next" }, result => {}); // result: { ok: true } or { ok: false, error }
```

Errors in the `command` acknowledgement are `INVALID_COMMAND`, `PLAYER_UNAVAILABLE`, `COMMAND_FAILED` and `RATE_LIMITED` (more than 20 commands in 2 seconds).

## Errors

HTTP errors are JSON with `statusCode`, `code`, `error` and `message`.

| code                                                                                                              | status | When                                                                        |
| ----------------------------------------------------------------------------------------------------------------- | ------ | --------------------------------------------------------------------------- |
| `UNAUTHORIZED`                                                                                                    | 401    | Missing or unknown token (body `{ "error": "UNAUTHORIZED" }`)               |
| `UNAUTHENTICATED`                                                                                                 | socket | Socket handshake without a valid token                                      |
| `FORBIDDEN`                                                                                                       | 403    | Non-loopback `Host` or a website `Origin`                                   |
| `AUTHORIZATION_DISABLED`                                                                                          | 403    | Pairing is not open                                                         |
| `AUTHORIZATION_INVALID`                                                                                           | 400    | Unknown, expired or used code                                               |
| `AUTHORIZATION_TIME_OUT`                                                                                          | 504    | No pairing code available                                                   |
| `AUTHORIZATION_DENIED`                                                                                            | 403    | The user declined, or the dialog timed out                                  |
| `AUTHORIZATION_TOO_MANY`                                                                                          | 503    | Too many approval windows are open                                          |
| `INVALID_VOLUME`, `INVALID_SEEK_POSITION`, `INVALID_REPEAT_MODE`, `INVALID_QUEUE_INDEX`, `INVALID_CHANGE_REQUEST` | 400    | v1 argument errors                                                          |
| `INVALID_COMMAND`                                                                                                 | 400    | v2 command did not validate                                                 |
| `PLAYER_UNAVAILABLE`                                                                                              | 503    | No playback provider is active (for example, while signed out) |
| `PLAYER_TIME_OUT`                                                                                                 | 504    | The provider did not answer within 30 s                                     |
| (rate limit)                                                                                                      | 429    | Too many requests                                                           |

## Porting a YTMDesktop Stream Deck plugin

1. Change the port from 9863 to 9873 and give the plugin its own `appId`.
2. Treat `video.id` / `videoId` as opaque strings. They are Spotify URIs.
3. `toggleDislike` does nothing, and `adPlaying` is always `false`.
4. Optionally read `provider`, `shuffle` and `device`, or move to v2.
