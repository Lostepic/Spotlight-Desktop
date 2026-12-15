// Unit tests for the Connect-mode Spotify Web API layer (src/main/spotify-api/**, src/main/playback/connect-provider.ts).
// Sources are bundled with esbuild and run in a VM context with Electron mocked, like tests/discord.cjs.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const http = require("node:http");
const path = require("node:path");
const vm = require("node:vm");

const quietLog = { info() {}, warn() {}, debug() {}, error() {} };

async function load(file, mocks = {}) {
  const { outputFiles } = await require("esbuild").build({
    entryPoints: [path.join(__dirname, "../src/main", file)],
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false,
    external: ["electron", "electron-log", ...Object.keys(mocks)]
  });
  const module = { exports: {} };
  vm.runInNewContext(outputFiles[0].text, {
    module,
    exports: module.exports,
    Buffer,
    process,
    console,
    URL,
    URLSearchParams,
    AbortSignal,
    setTimeout,
    clearTimeout,
    require: name => mocks[name] ?? (name === "electron-log" ? quietLog : require(name))
  });
  return module.exports;
}

function jsonResponse(status, body, headers = {}) {
  const text = body === undefined ? "" : JSON.stringify(body);
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: name => headers[name.toLowerCase()] ?? null },
    json: async () => (text ? JSON.parse(text) : null),
    text: async () => text
  };
}

const ID = "4uLU6hMCjMI75M1A2tKUQC";
const ID2 = "7ouMYWpwJ422jRcDASZB7P";
const apiTrack = (id = ID, name = "Song") => ({
  type: "track",
  id,
  uri: `spotify:track:${id}`,
  name,
  duration_ms: 200_000,
  explicit: false,
  artists: [{ name: "Artist A" }, { name: "Artist B" }],
  album: {
    id: "1DFixLWuPkv3KT3TnV35m3",
    uri: "spotify:album:1DFixLWuPkv3KT3TnV35m3",
    name: "Album",
    images: [
      { url: "https://i.scdn.co/image/small", width: 64, height: 64 },
      { url: "https://i.scdn.co/image/large", width: 640, height: 640 },
      { url: "http://insecure.example/image", width: 300, height: 300 }
    ]
  }
});

(async () => {
  // ---------------------------------------------------------------- PKCE
  const pkce = await load("spotify-api/pkce.ts");
  const verifier = pkce.createCodeVerifier();
  assert.ok(pkce.isValidCodeVerifier(verifier), "verifier uses the RFC 7636 alphabet and length");
  assert.equal(verifier.length, 64);
  assert.notEqual(pkce.createCodeVerifier(), verifier, "verifiers are random");
  // RFC 7636 appendix B test vector.
  assert.equal(pkce.createCodeChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  assert.equal(
    pkce.createCodeChallenge(verifier),
    crypto.createHash("sha256").update(verifier).digest("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
  );
  assert.throws(() => pkce.createCodeChallenge("short"));
  assert.equal(pkce.DEFAULT_REDIRECT_URI, "http://127.0.0.1:4381/callback", "Spotify requires an explicit loopback IP, not localhost");
  assert.equal(pkce.isValidClientId("0123456789abcdef0123456789abcdef"), true);
  assert.equal(pkce.isValidClientId("not valid!"), false);

  const authorize = new URL(
    pkce.buildAuthorizeUrl({ clientId: "abc123abc123abc123", redirectUri: pkce.DEFAULT_REDIRECT_URI, codeChallenge: "challenge", state: "state-1" })
  );
  assert.equal(authorize.origin + authorize.pathname, "https://accounts.spotify.com/authorize");
  assert.equal(authorize.searchParams.get("response_type"), "code");
  assert.equal(authorize.searchParams.get("code_challenge_method"), "S256");
  assert.equal(authorize.searchParams.get("redirect_uri"), "http://127.0.0.1:4381/callback");
  const scopes = authorize.searchParams.get("scope").split(" ");
  for (const scope of ["user-read-playback-state", "user-modify-playback-state", "user-library-modify", "user-top-read"]) assert.ok(scopes.includes(scope));
  for (const scope of ["streaming", "user-read-email", "user-read-private"]) assert.ok(scopes.includes(scope), `engine scope ${scope}`);
  assert.deepEqual([...pkce.missingScopes("user-read-playback-state streaming")], ["user-read-email", "user-read-private"]);
  assert.deepEqual([...pkce.missingScopes("streaming user-read-email user-read-private user-top-read")], []);
  assert.deepEqual([...pkce.missingScopes("")], [], "an absent scope field is not treated as missing scopes");

  assert.deepEqual({ ...pkce.parseCallback("/callback?code=abc&state=s1", "s1") }, { ok: true, code: "abc" });
  assert.equal(pkce.parseCallback("/callback?code=abc&state=other", "s1").error, "state_mismatch");
  assert.equal(pkce.parseCallback("/callback?code=abc", "s1").error, "state_mismatch");
  assert.equal(pkce.parseCallback("/favicon.ico", "s1").error, "not_found");
  assert.equal(pkce.parseCallback("/callback?error=access_denied&state=s1", "s1").error, "access_denied");
  assert.equal(pkce.parseCallback("/callback?error=%3Cscript%3E&state=s1", "s1").error, "authorization_failed");
  assert.equal(pkce.parseCallback("/callback?state=s1", "s1").error, "missing_code");
  assert.equal(pkce.parseCallback("/callback?code=abc&state=", "").ok, false, "an empty expected state never matches");

  // ---------------------------------------------------------------- tokens
  const tokens = await load("spotify-api/tokens.ts");
  const now = 1_700_000_000_000;
  const parsed = tokens.parseTokenResponse({ access_token: "a", refresh_token: "r", expires_in: 3600, scope: "x y" }, now);
  assert.deepEqual({ ...parsed }, { accessToken: "a", refreshToken: "r", expiresAt: now + 3_600_000, scope: "x y" });
  assert.equal(tokens.parseTokenResponse({ access_token: "a2", expires_in: 3600 }, now, "old").refreshToken, "old", "keeps the refresh token when not rotated");
  assert.throws(() => tokens.parseTokenResponse({ expires_in: 3600 }, now, "old"));
  assert.throws(() => tokens.parseTokenResponse({ access_token: "a" }, now));
  assert.equal(tokens.needsRefresh(null, now), true);
  assert.equal(tokens.needsRefresh({ expiresAt: now + 30_000 }, now), true, "inside the 60s margin");
  assert.equal(tokens.needsRefresh({ expiresAt: now + 120_000 }, now), false);
  assert.equal(tokens.refreshDelay(now + 3_600_000, now), 3_540_000, "refresh one minute before expiry");
  assert.equal(tokens.refreshDelay(now + 10_000, now), 5_000, "never schedule a refresh in the past");
  assert.equal(tokens.refreshRetryDelay(0), 5_000);
  assert.equal(tokens.refreshRetryDelay(2), 20_000);
  assert.equal(tokens.refreshRetryDelay(3), 40_000);
  assert.equal(tokens.refreshRetryDelay(4), 60_000, "a PC that comes back online is retried at least every minute");
  assert.equal(tokens.refreshRetryDelay(50), 60_000);
  assert.equal(tokens.refreshRetryDelay(0, 120_000), 120_000, "Retry-After from a 429 wins when it is longer");
  assert.equal(tokens.refreshRetryDelay(0, 2_000), 5_000, "a short Retry-After does not shorten the backoff");
  assert.equal(tokens.refreshRetryDelay(0, 9_999_999), 300_000);

  const tokenRequests = [];
  const tokenFetch = async (url, init) => {
    tokenRequests.push([url, init]);
    return jsonResponse(200, { access_token: "new-access", expires_in: 3600, refresh_token: "rotated" });
  };
  const refreshed = await tokens.refreshAccessToken(tokenFetch, { clientId: "client", refreshToken: "old" }, () => now);
  assert.equal(refreshed.refreshToken, "rotated");
  assert.equal(tokenRequests[0][0], "https://accounts.spotify.com/api/token");
  const form = new URLSearchParams(tokenRequests[0][1].body);
  assert.equal(form.get("grant_type"), "refresh_token");
  assert.equal(form.get("client_id"), "client");
  assert.equal(form.get("client_secret"), null, "PKCE never sends a client secret");
  await tokens.exchangeCode(tokenFetch, { clientId: "client", code: "c", redirectUri: "http://127.0.0.1:4381/callback", codeVerifier: verifier }, () => now);
  const exchangeForm = new URLSearchParams(tokenRequests[1][1].body);
  assert.equal(exchangeForm.get("grant_type"), "authorization_code");
  assert.equal(exchangeForm.get("code_verifier"), verifier);
  await assert.rejects(
    tokens.refreshAccessToken(async () => jsonResponse(400, { error: "invalid_grant", error_description: "Refresh token revoked" }), {
      clientId: "client",
      refreshToken: "old"
    }),
    error => error.code === "UNAUTHORIZED" && error.reason === "invalid_grant"
  );
  await assert.rejects(
    tokens.refreshAccessToken(
      async () => {
        throw new Error("offline");
      },
      { clientId: "client", refreshToken: "old" }
    ),
    error => error.code === "NETWORK"
  );

  // ---------------------------------------------------------------- errors
  const errors = await load("spotify-api/errors.ts");
  assert.equal(
    errors.mapApiError(404, { error: { status: 404, message: "Player command failed: No active device found", reason: "NO_ACTIVE_DEVICE" } }).code,
    "NO_ACTIVE_DEVICE"
  );
  assert.equal(errors.mapApiError(404, { error: { status: 404, message: "No active device found" } }).code, "NO_ACTIVE_DEVICE");
  assert.equal(
    errors.mapApiError(403, { error: { status: 403, message: "Player command failed: Premium required", reason: "PREMIUM_REQUIRED" } }).code,
    "PREMIUM_REQUIRED"
  );
  assert.equal(errors.mapApiError(403, { error: { status: 403, message: "Restriction violated", reason: "UNKNOWN" } }).code, "RESTRICTED");
  assert.equal(errors.mapApiError(403, { error: { status: 403, message: "x", reason: "NO_PREV_TRACK" } }).code, "RESTRICTED");
  assert.equal(errors.mapApiError(403, { error: { status: 403, message: "User not registered in the Developer Dashboard" } }).code, "FORBIDDEN");
  assert.equal(errors.mapApiError(401, null).code, "UNAUTHORIZED");
  assert.equal(errors.mapApiError(503, null).code, "SERVER_ERROR");
  const quota = errors.mapApiError(429, { error: { status: 429, message: "Too many requests", reason: "QUOTA_EXCEEDED" } }, 60_000);
  assert.equal(quota.code, "QUOTA_EXCEEDED");
  assert.equal(quota.retryAfterMs, 60_000);
  assert.equal(errors.mapApiError(429, null, 2000).code, "RATE_LIMITED");
  assert.equal(errors.parseRetryAfter("3"), 3000);
  assert.equal(errors.parseRetryAfter("0.5"), 500);
  assert.equal(errors.parseRetryAfter(new Date(now + 4000).toUTCString(), now), 4000);
  assert.equal(errors.parseRetryAfter("soon"), undefined);
  assert.match(errors.describeError(errors.mapApiError(404, { error: { reason: "NO_ACTIVE_DEVICE", message: "m" } })), /No active Spotify device/);

  // ---------------------------------------------------------------- client
  const { SpotifyApiClient } = await load("spotify-api/client.ts");
  assert.equal(
    SpotifyApiClient.buildUrl("/me/player", { device_id: "d1", empty: "", missing: undefined }),
    "https://api.spotify.com/v1/me/player?device_id=d1"
  );
  assert.throws(() => SpotifyApiClient.buildUrl("https://evil.example/"));
  assert.throws(() => SpotifyApiClient.buildUrl("/me/../../evil"));

  {
    const calls = [];
    const slept = [];
    const forced = [];
    const queue = [
      jsonResponse(401, { error: { status: 401, message: "The access token expired" } }),
      jsonResponse(429, { error: { status: 429, message: "API rate limit exceeded" } }, { "retry-after": "2" }),
      jsonResponse(200, { is_playing: true })
    ];
    const rateLimited = [];
    const client = new SpotifyApiClient({
      fetch: async (url, init) => {
        calls.push([url, init]);
        return queue.shift();
      },
      getAccessToken: async force => {
        forced.push(force);
        return force ? "fresh" : "stale";
      },
      sleep: async ms => slept.push(ms),
      onRateLimited: ms => rateLimited.push(ms)
    });
    const state = await client.getPlaybackState();
    assert.equal(state.is_playing, true);
    assert.deepEqual(forced, [false, true, true], "401 forces exactly one token refresh");
    assert.equal(calls[1][1].headers.Authorization, "Bearer fresh");
    assert.deepEqual(slept, [2000], "429 waits for Retry-After");
    assert.deepEqual(rateLimited, [2000]);
    assert.match(calls[0][0], /additional_types=track%2Cepisode/);
  }
  {
    const client = new SpotifyApiClient({
      fetch: async () => jsonResponse(429, null, { "retry-after": "120" }),
      getAccessToken: async () => "t",
      sleep: async () => assert.fail("must not wait two minutes")
    });
    await assert.rejects(client.getQueue(), error => error.code === "RATE_LIMITED" && error.retryAfterMs === 120_000);
  }
  {
    const client = new SpotifyApiClient({
      fetch: async () => jsonResponse(404, { error: { status: 404, message: "Player command failed: No active device found", reason: "NO_ACTIVE_DEVICE" } }),
      getAccessToken: async () => "t"
    });
    await assert.rejects(client.next(), error => error.code === "NO_ACTIVE_DEVICE");
  }
  {
    const calls = [];
    const client = new SpotifyApiClient({
      fetch: async (url, init) => {
        calls.push([url, init]);
        return url.includes("contains") ? jsonResponse(200, [true]) : jsonResponse(204);
      },
      getAccessToken: async () => "t"
    });
    assert.equal(await client.getPlaybackState(), null, "204 = nothing playing");
    assert.deepEqual([...(await client.libraryContains([`spotify:track:${ID}`]))], [true]);
    assert.match(calls[1][0], /\/v1\/me\/library\/contains\?uris=spotify%3Atrack%3A/, "uses the February 2026 /me/library endpoint");
    await client.saveToLibrary([`spotify:track:${ID}`]);
    assert.equal(calls[2][1].method, "PUT");
    assert.match(calls[2][0], /\/v1\/me\/library\?uris=/);
    await client.transferPlayback("device-1", true);
    assert.deepEqual(JSON.parse(calls[3][1].body), { device_ids: ["device-1"], play: true });
    await client.search("query", ["track"], 50);
    assert.match(calls[4][0], /limit=10/, "search limit is capped at 10 (February 2026)");
    await client.setVolume(140);
    assert.match(calls[5][0], /volume_percent=100/);
  }

  // ---------------------------------------------------------------- mapping
  const mapping = await load("spotify-api/mapping.ts");
  const playback = {
    device: { id: "dev", is_active: true, name: "Desk PC", type: "Computer", volume_percent: 70, supports_volume: true },
    repeat_state: "context",
    shuffle_state: true,
    context: { uri: "spotify:playlist:37i9dQZF1DXcBWIGoYBM5M", type: "playlist" },
    progress_ms: 10_000,
    is_playing: true,
    item: apiTrack()
  };
  const fields = mapping.mapPlaybackState(playback, now, 200);
  assert.equal(fields.state, "playing");
  assert.equal(fields.progressMs, 10_100, "half the round trip is added while playing");
  assert.equal(fields.progressUpdatedAt, now);
  assert.equal(fields.repeat, "context");
  assert.equal(fields.shuffle, true);
  assert.equal(fields.volume, 70);
  assert.equal(fields.context.uri, "spotify:playlist:37i9dQZF1DXcBWIGoYBM5M");
  assert.deepEqual({ ...fields.device }, { id: "dev", name: "Desk PC", type: "Computer", active: true, volume: 70, restricted: false });
  assert.equal(fields.track.title, "Song");
  assert.deepEqual([...fields.track.artists], ["Artist A", "Artist B"]);
  assert.equal(fields.track.artworkUrl, "https://i.scdn.co/image/large");
  assert.equal(fields.track.artwork.length, 2, "non-https artwork is dropped");
  assert.equal(fields.track.liked, null);
  assert.equal(mapping.mapPlaybackState({ ...playback, is_playing: false }, now, 200).progressMs, 10_000, "no latency compensation while paused");
  assert.equal(mapping.mapPlaybackState(null, now).state, "unknown");
  assert.equal(mapping.mapPlaybackState({ ...playback, item: null }, now).state, "unknown", "ads / private sessions have no item");
  assert.equal(mapping.mapPlaybackState({ ...playback, device: { ...playback.device, supports_volume: false } }, now).volume, undefined);
  const episode = mapping.mapTrack({
    type: "episode",
    id: ID,
    uri: `spotify:episode:${ID}`,
    name: "Ep",
    duration_ms: 1,
    show: { name: "Show", publisher: "Pub", images: [] }
  });
  assert.equal(episode.kind, "episode");
  assert.deepEqual([...episode.artists], ["Pub"]);
  assert.equal(mapping.toApiRepeat("track"), "track");
  assert.equal(mapping.mapRepeat("bogus"), "off");

  assert.equal(mapping.estimateProgress({ progressMs: 1000, progressUpdatedAt: now, state: "playing", durationMs: 5000 }, now + 2500), 3500);
  assert.equal(mapping.estimateProgress({ progressMs: 1000, progressUpdatedAt: now, state: "playing", durationMs: 5000 }, now + 60_000), 5000);
  assert.equal(mapping.estimateProgress({ progressMs: 1000, progressUpdatedAt: now, state: "paused" }, now + 2500), 1000);
  assert.equal(mapping.progressDrifted(10_000, 10_900), false);
  assert.equal(mapping.progressDrifted(10_000, 12_000), true);

  const queue = mapping.mapQueue({ currently_playing: apiTrack(), queue: [apiTrack(ID2, "Next"), null, { type: "track", name: "no uri" }] });
  assert.equal(queue.currentIndex, 0);
  assert.deepEqual([...queue.items.map(item => item.title)], ["Song", "Next"]);
  assert.equal(queue.items[0].artworkUrl, "https://i.scdn.co/image/large", "list artwork prefers >= 160px");
  assert.equal(mapping.mapQueue({ currently_playing: null, queue: [] }), null);
  assert.equal(mapping.queuesEqual(queue, mapping.mapQueue({ currently_playing: apiTrack(), queue: [apiTrack(ID2, "Next")] })), true);
  assert.equal(mapping.queuesEqual(queue, null), false);

  const search = mapping.mapSearch("song", {
    tracks: { items: [apiTrack(), apiTrack()] },
    artists: { items: [{ id: ID, uri: `spotify:artist:${ID}`, name: "Artist A", images: [] }] },
    playlists: { items: [null, { uri: `spotify:playlist:${ID}`, name: "Mix", owner: { display_name: "me" }, items: { total: 12 } }] },
    albums: { items: [] }
  });
  assert.equal(search.title, 'Results for "song"');
  assert.deepEqual(
    [...search.sections.map(s => [s.title, s.items.length])],
    [
      ["Songs", 1],
      ["Artists", 1],
      ["Playlists", 1]
    ],
    "deduplicated, nulls and empty sections removed"
  );
  assert.equal(search.sections[2].items[0].subtitle, "By me • 12 songs");
  assert.equal(mapping.likedSongsItem("user.name").uri, "spotify:user:user.name:collection");
  assert.equal(mapping.isContextUri("spotify:user:abc:collection"), true);
  assert.equal(mapping.isContextUri(`spotify:track:${ID}`), false);
  assert.equal(mapping.recentlyPlayedItems([{ track: apiTrack() }, { track: apiTrack() }, { track: apiTrack(ID2) }]).length, 2);

  // ---------------------------------------------------------------- loopback receiver
  const { startLoopbackReceiver } = await load("spotify-api/loopback.ts");
  {
    const receiver = await startLoopbackReceiver("expected-state", 10_000, 0);
    assert.match(receiver.redirectUri, /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    const get = pathname =>
      new Promise((resolve, reject) => {
        http
          .get(new URL(pathname, receiver.redirectUri), response => {
            response.resume();
            response.on("end", () => resolve(response.statusCode));
          })
          .on("error", reject);
      });
    assert.equal(await get("/favicon.ico"), 404);
    assert.equal(await get("/callback?code=x&state=forged"), 400, "a forged state does not end the sign-in");
    assert.equal(await get("/callback?code=the-code&state=expected-state"), 200);
    const result = await receiver.result;
    assert.equal(result.ok, true);
    assert.equal(result.code, "the-code");
    receiver.close();
  }
  {
    const receiver = await startLoopbackReceiver("s", 10_000, 0);
    receiver.close();
    await assert.rejects(receiver.result, /cancelled/);
  }

  // ---------------------------------------------------------------- ConnectProvider
  const shellCalls = [];
  const electron = { shell: { openExternal: async url => shellCalls.push(url) }, net: {}, safeStorage: {} };
  const { default: ConnectProvider, idleDelay, pickDevice, playBody } = await load("playback/connect-provider.ts", { electron });

  assert.equal(idleDelay(1), 5000);
  assert.equal(idleDelay(2), 10_000);
  assert.equal(idleDelay(3), 20_000);
  assert.equal(idleDelay(9), 30_000);
  const devices = [
    { id: "phone", name: "Phone", type: "Smartphone" },
    { id: "pc", name: "PC", type: "Computer" },
    { id: "tv", name: "TV", type: "TV", restricted: true }
  ];
  assert.equal(pickDevice(devices, null).id, "pc", "prefers a computer");
  assert.equal(pickDevice(devices, "phone").id, "phone", "preferred device wins");
  assert.equal(pickDevice(devices, "tv").id, "pc", "restricted devices are skipped");
  assert.equal(pickDevice([], null), null);
  assert.deepEqual({ ...playBody("spotify:album:1DFixLWuPkv3KT3TnV35m3") }, { context_uri: "spotify:album:1DFixLWuPkv3KT3TnV35m3" });
  assert.deepEqual(JSON.parse(JSON.stringify(playBody(`spotify:track:${ID}`, `spotify:playlist:${ID2}`))), {
    context_uri: `spotify:playlist:${ID2}`,
    offset: { uri: `spotify:track:${ID}` }
  });
  assert.deepEqual(JSON.parse(JSON.stringify(playBody(`spotify:track:${ID}`))), { uris: [`spotify:track:${ID}`] });

  {
    const EventEmitter = require("node:events");
    const apiCalls = [];
    let state = { ...playback, item: apiTrack() };
    let noDevice = false;
    const api = {
      getPlaybackState: async () => {
        apiCalls.push("state");
        return state;
      },
      getQueue: async () => {
        apiCalls.push("queue");
        return { currently_playing: state?.item, queue: [apiTrack(ID2, "Next")] };
      },
      libraryContains: async uris => {
        apiCalls.push(`contains:${uris.join(",")}`);
        return [true];
      },
      saveToLibrary: async () => apiCalls.push("save"),
      removeFromLibrary: async () => apiCalls.push("remove"),
      getDevices: async () => [{ id: "pc", name: "PC", type: "Computer", is_active: false }],
      transferPlayback: async (id, play) => apiCalls.push(`transfer:${id}:${play}`),
      pause: async () => apiCalls.push("pause"),
      play: async (body, deviceId) => {
        if (noDevice && !deviceId) {
          throw Object.assign(new Error("No active device"), { name: "SpotifyApiError", code: "NO_ACTIVE_DEVICE", status: 404 });
        }
        apiCalls.push(`play:${JSON.stringify(body ?? null)}:${deviceId ?? ""}`);
      },
      setVolume: async volume => apiCalls.push(`volume:${volume}`),
      setRepeat: async repeat => apiCalls.push(`repeat:${repeat}`),
      setShuffle: async shuffle => apiCalls.push(`shuffle:${shuffle}`),
      next: async () => apiCalls.push("next"),
      getMyPlaylists: async () => ({ items: [{ uri: `spotify:playlist:${ID2}`, name: "Mine", owner: { display_name: "me" } }] }),
      getSavedAlbums: async () => {
        throw new Error("offline");
      }
    };
    const account = Object.assign(new EventEmitter(), {
      api,
      issues: [],
      userProfile: { id: "me" },
      isSignedIn: () => true,
      hasSession: () => true,
      restore: async () => {},
      setIssue(issue) {
        this.issues.push(issue ?? null);
      }
    });
    const settings = { "connect.autoTransfer": true, "connect.launchOfficialApp": false, "connect.preferredDeviceId": null };
    const store = { get: key => settings[key], set: (key, value) => (settings[key] = value) };
    const provider = new ConnectProvider({ store, memoryStore: { get() {}, set() {} } }, account);
    provider.schedulePoll = () => {}; // drive polls by hand
    const snapshots = [];
    provider.on("snapshot", snapshot => snapshots.push(snapshot));
    await provider.start();
    assert.equal(snapshots[0].audioQuality, "Set by the Spotify app (up to lossless)");
    await provider.poll();
    const first = Object.assign({}, ...snapshots);
    assert.equal(first.track.uri, `spotify:track:${ID}`);
    assert.equal(first.track.liked, true, "liked status from /me/library/contains");
    assert.equal(first.state, "playing");
    assert.equal(first.volume, 70);
    assert.equal(first.queue.items.length, 2);
    assert.ok(apiCalls.includes(`contains:spotify:track:${ID}`));

    // A second poll with the same state and on-estimate progress publishes nothing.
    snapshots.length = 0;
    await provider.poll();
    assert.deepEqual(snapshots, [], "unchanged polls do not spam snapshots");

    // Seeking on the device elsewhere (drift) republishes progress only.
    state = { ...state, progress_ms: 90_000 };
    await provider.poll();
    assert.deepEqual(Object.keys(snapshots[0]).sort(), ["progressMs", "progressUpdatedAt"]);

    snapshots.length = 0;
    await provider.execute({ type: "toggleLike" });
    assert.ok(apiCalls.includes("remove"));
    assert.equal(snapshots.at(-1).track.liked, false);

    await provider.execute({ type: "mute" });
    assert.ok(apiCalls.includes("volume:0"));
    assert.equal(snapshots.at(-1).muted, true);
    await provider.execute({ type: "unmute" });
    assert.ok(apiCalls.includes("volume:70"), "unmute restores the previous volume");

    await provider.execute({ type: "playPause" });
    assert.ok(apiCalls.includes("pause"), "playPause pauses while playing");
    assert.equal(snapshots.at(-1).state, "paused");

    // A poll that was in flight when a command ran is discarded, so it cannot undo the optimistic state.
    const getPlaybackState = api.getPlaybackState;
    let release;
    api.getPlaybackState = () => new Promise(resolve => (release = () => resolve(state)));
    const inFlight = provider.poll();
    await provider.execute({ type: "pause" });
    snapshots.length = 0;
    release(); // still reports is_playing: true
    await inFlight;
    assert.ok(!snapshots.some(snapshot => snapshot.state === "playing"), "a stale poll does not revert a pause");
    api.getPlaybackState = getPlaybackState;

    await provider.execute({ type: "cycleRepeat" });
    assert.ok(apiCalls.includes("repeat:track"), "context -> track");

    await provider.execute({ type: "playUri", uri: `spotify:track:${ID2}`, contextUri: "spotify:album:1DFixLWuPkv3KT3TnV35m3" });
    assert.ok(apiCalls.includes(`play:${JSON.stringify({ context_uri: "spotify:album:1DFixLWuPkv3KT3TnV35m3", offset: { uri: `spotify:track:${ID2}` } })}:`));

    await provider.execute({ type: "playQueueIndex", index: 1, uri: `spotify:track:${ID2}` });
    assert.ok(
      apiCalls.includes(`play:${JSON.stringify({ context_uri: playback.context.uri, offset: { uri: `spotify:track:${ID2}` } })}:`),
      "queue items in the current context play with an offset"
    );

    // No active device: play targets the preferred/available device directly.
    noDevice = true;
    await provider.execute({ type: "play" });
    assert.ok(apiCalls.includes("play:null:pc"), "play is retried on the picked device");

    await provider.execute({ type: "transferToDevice", deviceId: "pc", play: true });
    assert.ok(apiCalls.includes("transfer:pc:true"));
    assert.equal(settings["connect.preferredDeviceId"], "pc", "the chosen device becomes the preferred device");

    // Nothing playing anywhere.
    state = null;
    snapshots.length = 0;
    await provider.poll();
    const idle = Object.assign({}, ...snapshots);
    assert.equal(idle.track, null);
    assert.equal(idle.queue, null);
    assert.ok(account.issues.includes("noActiveDevice"));

    const library = await provider.browse("library");
    assert.equal(library.sections[0].items[0].uri, "spotify:user:me:collection", "Liked Songs first");
    assert.equal(library.sections[0].items[1].title, "Mine");
    assert.equal(library.sections.length, 1, "a failed section is left out instead of failing the page");

    await provider.stop();
    assert.deepEqual(shellCalls, [], "the official app is not launched unless needed and allowed");
  }

  // ---------------------------------------------------------------- timeouts, retries and the shared rate limit
  {
    const { SpotifyApiClient: Client, collectPages } = await load("spotify-api/client.ts");

    // E1: every request is aborted after a while; a hung connection ends in a NETWORK error.
    const hung = calls => (url, init) => {
      calls.push(url);
      return new Promise((resolve, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason)));
    };
    const hungCalls = [];
    const keepAlive = setInterval(() => {}, 20); // AbortSignal.timeout timers do not keep Node alive
    const hungClient = new Client({ fetch: hung(hungCalls), getAccessToken: async () => "t", sleep: async () => {}, timeoutMs: 20 });
    await assert.rejects(hungClient.getQueue(), error => error.code === "NETWORK" && /timed out/.test(error.message));
    assert.equal(hungCalls.length, 3, "GETs are retried twice");
    hungCalls.length = 0;
    await assert.rejects(hungClient.next(), error => error.code === "NETWORK");
    assert.equal(hungCalls.length, 1, "next is never sent twice");
    hungCalls.length = 0;
    await assert.rejects(hungClient.pause(), error => error.code === "NETWORK");
    assert.equal(hungCalls.length, 2, "an idempotent write is retried once");
    clearInterval(keepAlive);

    // The token endpoint requests carry an abort signal too, and a timeout becomes NETWORK.
    let tokenSignal = null;
    await assert.rejects(
      tokens.refreshAccessToken(
        async (url, init) => {
          tokenSignal = init.signal;
          throw Object.assign(new Error("The operation timed out"), { name: "TimeoutError" });
        },
        { clientId: "c", refreshToken: "r" }
      ),
      error => error.code === "NETWORK" && /timed out/.test(error.message)
    );
    assert.ok(tokenSignal && typeof tokenSignal.aborted === "boolean", "token requests have an abort signal");

    // E12: idempotent writes are retried once on 502/503/504; next/previous/queue never.
    const calls = [];
    const slept = [];
    const responses = {
      pause: [jsonResponse(503, null), jsonResponse(204)],
      next: [jsonResponse(503, null), jsonResponse(204)],
      queue: [jsonResponse(502, null), jsonResponse(204)]
    };
    const retrying = new Client({
      fetch: async url => {
        calls.push(url);
        return responses[url.includes("pause") ? "pause" : url.includes("next") ? "next" : "queue"].shift();
      },
      getAccessToken: async () => "t",
      sleep: async ms => slept.push(ms)
    });
    await retrying.pause();
    assert.equal(calls.length, 2, "pause is retried once on 503");
    assert.deepEqual(slept, [500]);
    await assert.rejects(retrying.next(), error => error.code === "SERVER_ERROR");
    assert.equal(calls.length, 3, "next is not retried");
    await assert.rejects(retrying.addToQueue(`spotify:track:${ID}`), error => error.code === "SERVER_ERROR");
    assert.equal(calls.length, 4, "adding to the queue is not retried");

    // E12: one shared backoff. After a 429, background requests fail fast without touching the network and user
    // commands wait once; a newer volume change replaces an older one that is still waiting.
    let time = 1_000_000;
    const requests = [];
    const waits = [];
    const limitedMs = [];
    let first = true;
    const shared = new Client({
      fetch: async (url, init) => {
        requests.push(`${init.method} ${url}`);
        if (first) {
          first = false;
          return jsonResponse(429, null, { "retry-after": "3" });
        }
        return jsonResponse(204);
      },
      getAccessToken: async () => "t",
      sleep: async ms => {
        waits.push(ms);
        await null; // commands started in the same tick all see the window before it passes
        time += ms;
      },
      now: () => time,
      onRateLimited: ms => limitedMs.push(ms)
    });
    await shared.setShuffle(true); // 429 -> waits the 3 s Retry-After and retries once
    assert.deepEqual(limitedMs, [3000]);
    assert.equal(requests.length, 2);
    // Make the window active again by hand.
    first = true;
    time += 10;
    await shared.getDevices().catch(() => {}); // 429 on a GET: window opens (retry-after 3 s), the retry succeeds
    requests.length = 0;
    waits.length = 0;
    shared.rateLimitedUntil = time + 2000;
    await assert.rejects(shared.getDevices(), error => error.code === "RATE_LIMITED" && error.retryAfterMs === 2000);
    await assert.rejects(shared.getQueue(), error => error.code === "RATE_LIMITED");
    assert.deepEqual(requests, [], "background requests fail fast while rate limited");
    const results = await Promise.all([shared.setVolume(10), shared.setVolume(20), shared.pause()]);
    assert.deepEqual(waits.length, 3, "each user command waits for the window once");
    assert.equal(requests.filter(request => request.includes("volume")).length, 1, "the older volume change was replaced by the newer one");
    assert.match(
      requests.find(request => request.includes("volume")),
      /volume_percent=20/
    );
    assert.equal(results.length, 3);
    shared.rateLimitedUntil = time + 60_000;
    await assert.rejects(shared.pause(), error => error.code === "RATE_LIMITED", "a long window is reported instead of waited for");

    // Paging.
    const offsets = [];
    const pages = await collectPages(
      async offset => {
        offsets.push(offset);
        return { items: Array.from({ length: 50 }, (_, i) => offset + i + 1), next: "more", total: 130 };
      },
      50,
      3
    );
    assert.deepEqual(offsets, [0, 50, 100]);
    assert.equal(pages.items.length, 150);
    assert.equal(pages.truncated, true, "capped at maxPages");
    const short = await collectPages(async offset => (offset === 0 ? { items: [1, 2, null], next: null, total: 2 } : null));
    assert.deepEqual([...short.items], [1, 2]);
    assert.equal(short.truncated, false);
    const partial = await collectPages(async offset => {
      if (offset > 0) throw new Error("rate limited");
      return { items: Array.from({ length: 50 }, (_, i) => i + 1), next: "more" };
    });
    assert.equal(partial.items.length, 50, "a later page failing keeps what was loaded");
    await assert.rejects(
      collectPages(async () => {
        throw new Error("down");
      })
    );

    // Album / playlist / artist endpoints.
    const urls = [];
    const ctx = new Client({
      fetch: async url => {
        urls.push(url);
        return jsonResponse(200, { items: [] });
      },
      getAccessToken: async () => "t"
    });
    await ctx.getAlbumTracks(ID, 50, 100);
    assert.match(urls[0], /\/v1\/albums\/4uLU6hMCjMI75M1A2tKUQC\/tracks\?limit=50&offset=100$/);
    await ctx.getPlaylistItems(ID2);
    assert.match(urls[1], /\/v1\/playlists\/7ouMYWpwJ422jRcDASZB7P\/items\?limit=50&offset=0&additional_types=track%2Cepisode$/);
    await ctx.getArtistAlbums(ID);
    assert.match(urls[2], /\/v1\/artists\/4uLU6hMCjMI75M1A2tKUQC\/albums\?include_groups=album%2Csingle/);
    await assert.rejects(ctx.getAlbumTracks("../me"), error => error.code === "NOT_FOUND", "ids are validated before they reach a URL");
    await ctx.search("x");
    assert.match(urls.at(-1), /type=track%2Cartist%2Calbum%2Cplaylist%2Cshow%2Cepisode&limit=10/, "podcasts and episodes are searched too");
  }

  // ---------------------------------------------------------------- shared playback model
  {
    const playbackModel = await load("../shared/playback.ts");
    assert.deepEqual(
      { ...playbackModel.parsePlayerCommand({ type: "addToQueue", uri: `spotify:track:${ID}`, extra: 1 }) },
      { type: "addToQueue", uri: `spotify:track:${ID}` }
    );
    assert.ok(playbackModel.parsePlayerCommand({ type: "addToQueue", uri: `spotify:episode:${ID}` }));
    assert.equal(
      playbackModel.parsePlayerCommand({ type: "addToQueue", uri: "spotify:album:1DFixLWuPkv3KT3TnV35m3" }),
      null,
      "only songs and episodes can be queued"
    );
    assert.equal(playbackModel.parsePlayerCommand({ type: "addToQueue", uri: "javascript:alert(1)" }), null);
    assert.equal(playbackModel.parsePlayerCommand({ type: "addToQueue" }), null);
  }

  // ---------------------------------------------------------------- context pages mapping
  {
    const albumTrack = { ...apiTrack(ID, "Intro"), track_number: 3, album: undefined };
    assert.equal(mapping.albumTrackItem(albumTrack, "https://i.scdn.co/image/x").trackNumber, 3);
    assert.equal(mapping.albumTrackItem({ ...albumTrack, is_local: true }), null);
    const entry = mapping.playlistEntryItem({ item: apiTrack(ID2, "New shape") });
    assert.equal(entry.title, "New shape", "February 2026 playlist entries use `item`");
    assert.equal(mapping.playlistEntryItem({ track: apiTrack(ID, "Old shape") }).title, "Old shape");
    assert.equal(mapping.playlistEntryItem({ item: null }), null);
    assert.equal(mapping.playlistEntryItem({ item: apiTrack(), is_local: true }), null);
    assert.equal(
      mapping.playlistEntryItem({ item: { type: "episode", id: ID, uri: `spotify:episode:${ID}`, name: "Ep", duration_ms: 5, show: { name: "Show" } } }).kind,
      "episode"
    );
    const found = mapping.mapSearch("pod", {
      shows: { items: [{ uri: `spotify:show:${ID}`, name: "A Show", publisher: "Pub" }] },
      episodes: { items: [{ type: "episode", uri: `spotify:episode:${ID2}`, name: "Ep", duration_ms: 60_000, show: { name: "A Show" } }] }
    });
    assert.deepEqual([...found.sections.map(s => s.title)], ["Podcasts", "Episodes"]);
  }

  // ---------------------------------------------------------------- SpotifyAccount: faster retry, best-effort profile (E2/E4)
  {
    const EventEmitter = require("node:events");
    const powerMonitor = new EventEmitter();
    const electronAccount = {
      net: {},
      shell: {},
      powerMonitor,
      safeStorage: {
        isEncryptionAvailable: () => true,
        encryptString: value => Buffer.from(value),
        decryptString: buffer => buffer.toString()
      }
    };
    const { SpotifyAccount } = await load("spotify-api/account.ts", { electron: electronAccount });
    const makeAccount = fetchImpl => {
      const values = { "connect.clientId": "0123456789abcdef0123456789abcdef", "connect.refreshToken": Buffer.from("stored-refresh").toString("hex") };
      const store = { get: key => values[key], set: (key, value) => (values[key] = value), onDidChange: () => () => {} };
      const memory = { set() {}, get() {} };
      return new SpotifyAccount({ store, memoryStore: memory, fetch: fetchImpl, openExternal: async () => {} });
    };
    const until = async (condition, label) => {
      for (let i = 0; i < 200; i++) {
        if (condition()) return;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.fail(`timed out waiting for ${label}`);
    };

    // A start-up that fails because the network is down is retried right away when the PC wakes up / is online again.
    let online = false;
    let profileOk = false;
    const requests = [];
    const account = makeAccount(async url => {
      requests.push(url);
      if (!online) throw new Error("net::ERR_INTERNET_DISCONNECTED");
      if (url.includes("/api/token"))
        return jsonResponse(200, { access_token: "access", expires_in: 3600, scope: "streaming user-read-email user-read-private" });
      if (url.endsWith("/v1/me"))
        return profileOk ? jsonResponse(200, { id: "me", display_name: "Alex", product: "premium" }) : jsonResponse(400, { error: { message: "bad" } });
      return jsonResponse(204);
    });
    const statuses = [];
    account.on("status", status => statuses.push(status.state));
    const signedIn = [];
    account.on("signedIn", () => signedIn.push(true));
    await account.restore();
    assert.equal(account.status.state, "error", "an offline start-up is an error, not a sign-out");
    assert.ok(account.hasSession(), "the stored session is kept");
    assert.equal(account.hasUsableSession(), false);
    online = true;
    powerMonitor.emit("resume");
    await until(() => account.status.state === "signedIn", "signedIn after resume");
    assert.equal(signedIn.length, 1);
    assert.equal(account.userProfile, null, "the profile failed to load (400) but the session is usable");
    assert.equal(account.hasUsableSession(), true);
    assert.equal(account.api.rateLimitRemainingMs(), 0);

    // signingIn on top of a working token still counts as usable.
    account.currentStatus = { state: "signingIn" };
    assert.equal(account.hasUsableSession(), true);
    account.token = null;
    assert.equal(account.hasUsableSession(), false, "a first-time sign-in has no token yet");
    account.dispose();

    // The profile load is retried in the background and never blocks the session.
    const second = makeAccount(async url => {
      if (url.includes("/api/token")) return jsonResponse(200, { access_token: "a", expires_in: 3600, scope: "streaming user-read-email user-read-private" });
      return jsonResponse(400, { error: { message: "bad" } });
    });
    await second.restore();
    assert.equal(second.status.state, "signedIn", "restore does not wait for (or fail on) the profile");
    second.dispose();
  }

  console.log("spotify-api tests passed");
})().catch(error => {
  console.error(error);
  process.exit(1);
});
