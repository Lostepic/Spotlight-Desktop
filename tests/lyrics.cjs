const assert = require("node:assert/strict");
const path = require("node:path");
const vm = require("node:vm");

async function load(file) {
  const { outputFiles } = await require("esbuild").build({
    entryPoints: [path.join(__dirname, "../src", file)],
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false,
    external: ["electron", "electron-log"]
  });
  const module = { exports: {} };
  // Same realm as the test so deepStrictEqual compares arrays/objects by structure.
  vm.runInThisContext(`(function (module, exports, require) {${outputFiles[0].text}\n})`)(module, module.exports, require);
  return module.exports;
}

function response(status, body) {
  return { ok: status >= 200 && status < 300, status, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) };
}

function mockFetch(routes) {
  const calls = [];
  const fetch = async (url, init) => {
    const parsed = new URL(url);
    calls.push({ path: parsed.pathname, params: Object.fromEntries(parsed.searchParams), headers: init?.headers ?? {} });
    const handler = routes[parsed.pathname];
    if (!handler) return response(404, { code: 404 });
    return handler(Object.fromEntries(parsed.searchParams), calls.length);
  };
  return { fetch, calls };
}

function memoryFs() {
  const files = new Map();
  return {
    files,
    fs: {
      readFile: async file => {
        if (!files.has(file)) throw Object.assign(new Error("missing"), { code: "ENOENT" });
        return files.get(file);
      },
      writeFile: async (file, data) => void files.set(file, data),
      rename: async (from, to) => {
        files.set(to, files.get(from));
        files.delete(from);
      },
      mkdir: async () => undefined,
      stat: async file => {
        if (!files.has(file)) throw Object.assign(new Error("missing"), { code: "ENOENT" });
        return { size: Buffer.byteLength(files.get(file)) };
      },
      rm: async file => void files.delete(file)
    }
  };
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

(async () => {
  const shared = await load("shared/lyrics.ts");
  const { parseLrc, activeLineIndex, activeWordCount, normalizeForMatch, cleanTitleForSearch, lyricsTrackKey, plainLyricsLines } = shared;

  // --- LRC parsing ---------------------------------------------------------------------------
  {
    const lines = parseLrc("[ar:Someone]\n[ti:Song]\n[00:12.00]First\r\n[00:05.50]Zero\n[01:02.345]Third\n[00:20]Second\nnot a lyric\n[00:30.00]\n");
    assert.deepEqual(
      lines.map(line => [line.timeMs, line.text]),
      [
        [5500, "Zero"],
        [12000, "First"],
        [20000, "Second"],
        [30000, ""],
        [62345, "Third"]
      ]
    );
  }
  {
    // Several timestamps on one line; stable order for equal times.
    const lines = parseLrc("[00:10.00][00:50.00]Chorus\n[00:30.00]Verse\n[00:50.00]After");
    assert.deepEqual(
      lines.map(line => [line.timeMs, line.text]),
      [
        [10000, "Chorus"],
        [30000, "Verse"],
        [50000, "Chorus"],
        [50000, "After"]
      ]
    );
  }
  {
    // Positive offset shows lyrics sooner; negative later; clamped at 0.
    assert.deepEqual(
      parseLrc("[offset:+500]\n[00:10.00]A\n[00:00.20]B").map(line => line.timeMs),
      [0, 9500]
    );
    assert.deepEqual(
      parseLrc("[offset:-250]\n[00:10.00]A").map(line => line.timeMs),
      [10250]
    );
    // [mm:ss:xx] and 1-digit fractions.
    assert.deepEqual(
      parseLrc("[01:02:50]A\n[00:01.5]B").map(line => line.timeMs),
      [1500, 62500]
    );
    // Invalid seconds are ignored.
    assert.deepEqual(parseLrc("[00:75.00]Bad\n[00:05.00]Good"), [{ timeMs: 5000, text: "Good" }]);
    assert.deepEqual(parseLrc("Just plain\nlyrics"), []);
    assert.deepEqual(parseLrc(undefined), []);
  }
  {
    // Enhanced LRC word timing.
    const [line] = parseLrc("[00:10.00]<00:10.00> Hello <00:10.50> bright <00:11.20>world<00:11.40>s");
    assert.equal(line.text, "Hello bright worlds");
    assert.deepEqual(
      line.words.map(word => [word.timeMs, word.text]),
      [
        [10000, "Hello "],
        [10500, "bright "],
        [11200, "world"],
        [11400, "s"]
      ]
    );
    assert.equal(activeWordCount(line, 9999), 0);
    assert.equal(activeWordCount(line, 10600), 2);
    assert.equal(activeWordCount(line, 20000), 4);
    const [single] = parseLrc("[00:01.00]<00:01.00>Solo");
    assert.equal(single.text, "Solo");
    assert.equal(single.words, undefined);
  }
  {
    const lines = parseLrc("[00:01.00]a\n[00:02.00]b\n[00:03.00]c");
    assert.equal(activeLineIndex(lines, 0), -1);
    assert.equal(activeLineIndex(lines, 1000), 0);
    assert.equal(activeLineIndex(lines, 2999), 1);
    assert.equal(activeLineIndex(lines, 999999), 2);
    assert.equal(activeLineIndex([], 5), -1);
  }
  {
    assert.equal(normalizeForMatch("Héllo (feat. X) - Remastered 2011"), "hello");
    assert.equal(normalizeForMatch("Rock & Roll!"), "rock and roll");
    assert.equal(normalizeForMatch("Song ft. Someone"), "song");
    assert.equal(cleanTitleForSearch("Song (Remastered 2009)"), "Song");
    assert.equal(cleanTitleForSearch("Song - Live at Wembley"), "Song");
    assert.equal(cleanTitleForSearch("(Untitled)"), "(Untitled)");
    assert.equal(lyricsTrackKey({ uri: "spotify:track:4uLU6hMCjMI75M1A2tKUQC", title: "x", artists: [] }), "spotify:track:4uLU6hMCjMI75M1A2tKUQC");
    assert.equal(lyricsTrackKey({ uri: "", title: "Héllo!", artists: ["The Band"] }), "meta:hello|the band");
    assert.deepEqual(plainLyricsLines("a\n\n\n\nb\n\n"), ["a", "", "b"]);
  }

  // --- LRCLIB lookup --------------------------------------------------------------------------
  const { LrclibClient, scoreRecord, sanitizeRecord, readCappedText, MAX_RESPONSE_BYTES } = await load("main/lyrics/lrclib.ts");
  {
    // Response size is capped by Content-Length, and by counting bytes when the stream has no length.
    const stream = chunks => {
      let index = 0;
      let cancelled = false;
      return {
        cancelled: () => cancelled,
        body: {
          getReader: () => ({
            read: async () => (index < chunks.length ? { done: false, value: chunks[index++] } : { done: true }),
            cancel: async () => void (cancelled = true)
          })
        }
      };
    };
    const encoder = new TextEncoder();
    const declared = { ok: true, status: 200, text: async () => assert.fail("must not read"), headers: { get: () => String(MAX_RESPONSE_BYTES + 1) } };
    await assert.rejects(readCappedText(declared), /too large/);
    const small = stream([encoder.encode("[1,"), encoder.encode("2]")]);
    assert.equal(await readCappedText({ ok: true, status: 200, text: async () => assert.fail("streamed"), headers: { get: () => null }, body: small.body }), "[1,2]");
    const unbounded = stream([new Uint8Array(600), new Uint8Array(600), new Uint8Array(600)]);
    await assert.rejects(readCappedText({ ok: true, status: 200, text: async () => "", headers: { get: () => null }, body: unbounded.body }, 1000), /too large/);
    assert.equal(unbounded.cancelled(), true, "the stream is cancelled once the cap is passed");
    await assert.rejects(readCappedText({ ok: true, status: 200, text: async () => "x".repeat(20) }, 10), /too large/);
    const oversized = { ok: true, status: 200, text: async () => "[]", headers: { get: () => String(MAX_RESPONSE_BYTES * 2) } };
    await assert.rejects(new LrclibClient({ fetch: async () => oversized, userAgent: "t" }).lookup({ title: "A", artists: ["B"], durationMs: 1000 }), /too large/);
  }
  const track = {
    uri: "spotify:track:4uLU6hMCjMI75M1A2tKUQC",
    title: "Never Gonna Give You Up",
    artists: ["Rick Astley"],
    album: "Whenever You Need Somebody",
    durationMs: 213_000
  };
  const synced = "[00:18.50]We're no strangers to love\n[00:22.80]You know the rules";
  const UA = "SpotlightDesktop/0.1.0 (+https://example.invalid)";
  {
    // /api/get hit with synced lyrics: one request, proper parameters and User-Agent.
    const { fetch, calls } = mockFetch({
      "/api/get": () => response(200, { id: 1, trackName: track.title, artistName: "Rick Astley", duration: 213, syncedLyrics: synced, plainLyrics: "plain" })
    });
    const result = await new LrclibClient({ fetch, userAgent: UA }).lookup(track);
    assert.equal(result.kind, "synced");
    assert.equal(result.synced, synced);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].params, { track_name: track.title, artist_name: "Rick Astley", duration: "213", album_name: track.album });
    assert.equal(calls[0].headers["User-Agent"], UA);
  }
  {
    // 404 from /api/get falls back to search, which ignores mismatched artists/durations.
    const { fetch, calls } = mockFetch({
      "/api/get": () => response(404, { code: 404, name: "TrackNotFound" }),
      "/api/search": () =>
        response(200, [
          { id: 2, trackName: track.title, artistName: "Cover Band", duration: 213, syncedLyrics: "[00:01.00]wrong" },
          { id: 3, trackName: track.title, artistName: "Rick Astley", duration: 260, syncedLyrics: "[00:01.00]too long" },
          { id: 4, trackName: `${track.title} (Remastered)`, artistName: "Rick Astley", duration: 212.4, plainLyrics: "plain only" },
          { id: 5, trackName: track.title, artistName: "Rick Astley", duration: 214, syncedLyrics: synced }
        ])
    });
    const result = await new LrclibClient({ fetch, userAgent: UA }).lookup(track);
    assert.equal(result.kind, "synced");
    assert.equal(result.id, 5);
    assert.deepEqual(
      calls.map(call => call.path),
      ["/api/get", "/api/search"]
    );
    assert.deepEqual(calls[1].params, { track_name: track.title, artist_name: "Rick Astley" });
  }
  {
    // get has plain only; searches find no synced version -> plain from get is kept.
    const { fetch, calls } = mockFetch({
      "/api/get": () => response(200, { id: 6, trackName: track.title, artistName: "Rick Astley", duration: 213, plainLyrics: "Only plain" }),
      "/api/search": () => response(200, [])
    });
    const result = await new LrclibClient({ fetch, userAgent: UA }).lookup(track);
    assert.deepEqual(result, { kind: "plain", plain: "Only plain", id: 6 });
    assert.equal(calls.length, 3);
    assert.equal(calls[2].params.q, "Never Gonna Give You Up Rick Astley");
  }
  {
    // No duration (web player before metadata): skips /api/get, uses the loose q= search last.
    const { fetch, calls } = mockFetch({
      "/api/search": params => response(200, params.q ? [{ trackName: "Song", artistName: "Band", syncedLyrics: "[00:01.00]hi" }] : [])
    });
    const result = await new LrclibClient({ fetch, userAgent: UA }).lookup({ title: "Song (Remastered 2009)", artists: ["Band"] });
    assert.equal(result.kind, "synced");
    assert.deepEqual(
      calls.map(call => call.path),
      ["/api/search", "/api/search"]
    );
    assert.equal(calls[1].params.q, "Song Band");
  }
  {
    // Instrumental and not found.
    const instrumental = mockFetch({ "/api/get": () => response(200, { trackName: "x", instrumental: true }) });
    assert.equal((await new LrclibClient({ fetch: instrumental.fetch, userAgent: UA }).lookup(track)).kind, "instrumental");
    const none = mockFetch({ "/api/search": () => response(200, []) });
    assert.deepEqual(await new LrclibClient({ fetch: none.fetch, userAgent: UA }).lookup(track), { kind: "notFound" });
    assert.deepEqual(await new LrclibClient({ fetch: none.fetch, userAgent: UA }).lookup({ title: " ", artists: [] }), { kind: "notFound" });
  }
  {
    // Server errors and invalid JSON throw (not cached as "not found").
    const broken = mockFetch({ "/api/get": () => response(500, "oops") });
    await assert.rejects(new LrclibClient({ fetch: broken.fetch, userAgent: UA }).lookup(track), /HTTP 500/);
    const invalid = mockFetch({ "/api/get": () => response(200, "<html>") });
    await assert.rejects(new LrclibClient({ fetch: invalid.fetch, userAgent: UA }).lookup(track), /invalid JSON/);
    const offline = async () => {
      throw new TypeError("fetch failed");
    };
    await assert.rejects(new LrclibClient({ fetch: offline, userAgent: UA }).lookup(track), /request failed/);
    const hanging = (_url, init) => new Promise((_resolve, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted"))));
    await assert.rejects(new LrclibClient({ fetch: hanging, userAgent: UA, timeoutMs: 10 }).lookup(track), /timed out/);
  }
  {
    assert.equal(sanitizeRecord("x"), null);
    assert.equal(sanitizeRecord({ trackName: 5, syncedLyrics: 7 }).syncedLyrics, null);
    assert.equal(scoreRecord({ trackName: "Other", artistName: "Rick Astley", syncedLyrics: "x" }, track), null);
  }

  // --- Cache ----------------------------------------------------------------------------------
  const { LyricsCache, NOT_FOUND_TTL_MS } = await load("main/lyrics/cache.ts");
  {
    const memory = memoryFs();
    let now = 1_000_000;
    const make = () =>
      new LyricsCache({ file: "/data/lyrics-cache.json", fs: memory.fs, dirname: () => "/data", now: () => now, maxEntries: 3, saveDelayMs: 1 });
    const cache = make();
    await cache.set("a", { kind: "synced", synced: "[00:01.00]a", plain: "a" });
    await cache.set("b", { kind: "notFound" });
    await cache.set("c", { kind: "plain", plain: "c" });
    assert.equal((await cache.get("a")).kind, "synced"); // a becomes most recent
    await cache.set("d", { kind: "plain", plain: "d" }); // evicts b (least recent)
    assert.equal(await cache.get("b"), null);
    assert.equal(cache.size, 3);
    await cache.flush();
    const reloaded = make();
    assert.equal((await reloaded.get("d")).plain, "d");
    assert.equal(await reloaded.get("b"), null);
    // A cache that was never read or changed does not overwrite the file on quit.
    const before = memory.files.get("/data/lyrics-cache.json");
    await make().flush();
    assert.equal(memory.files.get("/data/lyrics-cache.json"), before, "untouched cache keeps the file");
    // Negative entries expire.
    await reloaded.set("missing", { kind: "notFound" });
    assert.deepEqual(await reloaded.get("missing"), { kind: "notFound" });
    now += NOT_FOUND_TTL_MS + 1;
    assert.equal(await reloaded.get("missing"), null);
    // Size cap.
    const small = new LyricsCache({ file: "/x/c.json", fs: memoryFs().fs, dirname: () => "/x", maxBytes: 400 });
    for (let i = 0; i < 10; i++) await small.set(`k${i}`, { kind: "plain", plain: "x".repeat(100) });
    assert.ok(small.bytes <= 400 && small.size >= 1 && small.size < 10);
    assert.equal((await small.get("k9")).kind, "plain");
    // Corrupt file starts empty.
    const corrupt = memoryFs();
    corrupt.files.set("/c.json", "{not json");
    let logged = 0;
    const tolerant = new LyricsCache({ file: "/c.json", fs: corrupt.fs, dirname: () => "/", log: () => logged++ });
    assert.equal(await tolerant.get("a"), null);
    assert.ok(logged >= 1);
    assert.equal(corrupt.files.get("/c.json.bad"), "{not json", "an unreadable cache file is kept aside as .bad");
    assert.ok(!corrupt.files.has("/c.json"));
    // A cache file over the cap is not read at all; it is quarantined.
    const huge = memoryFs();
    huge.files.set("/big.json", JSON.stringify({ version: 1, entries: [] }) + " ".repeat(2000));
    const capped = new LyricsCache({ file: "/big.json", fs: huge.fs, dirname: () => "/", maxFileBytes: 1000, saveDelayMs: 1, log: () => {} });
    assert.equal(await capped.get("a"), null);
    assert.ok(huge.files.has("/big.json.bad") && !huge.files.has("/big.json"));
    // Writes use a temp name that is unique per write and is cleaned up; the final file is replaced atomically.
    const temps = [];
    const writes = memoryFs();
    const realWrite = writes.fs.writeFile;
    writes.fs.writeFile = async (file, data, enc) => {
      temps.push(file);
      return realWrite(file, data, enc);
    };
    const atomic = new LyricsCache({ file: "/a.json", fs: writes.fs, dirname: () => "/", saveDelayMs: 1 });
    await atomic.set("one", { kind: "plain", plain: "x" });
    await atomic.flush();
    await atomic.set("two", { kind: "plain", plain: "y" });
    await atomic.flush();
    assert.equal(temps.length, 2);
    assert.notEqual(temps[0], temps[1]);
    assert.ok(temps.every(name => /^\/a\.json\.\d+-\d+\.tmp$/.test(name)), temps.join());
    assert.deepEqual([...writes.files.keys()], ["/a.json"], "no temp file is left behind");
    // A failed rename removes its temp file and keeps the changes for the next flush.
    const failing = memoryFs();
    let failRename = true;
    const okRename = failing.fs.rename;
    failing.fs.rename = async (from, to) => {
      if (failRename) throw new Error("locked");
      return okRename(from, to);
    };
    const retry = new LyricsCache({ file: "/f.json", fs: failing.fs, dirname: () => "/", saveDelayMs: 1, log: () => {} });
    await retry.set("k", { kind: "plain", plain: "z" });
    await retry.flush();
    assert.deepEqual([...failing.files.keys()], [], "a failed write leaves no temp file");
    failRename = false;
    await retry.flush();
    assert.deepEqual([...failing.files.keys()], ["/f.json"]);
  }

  // --- Service --------------------------------------------------------------------------------
  const { LyricsService } = await load("main/lyrics/service.ts");
  {
    const memory = memoryFs();
    const cache = new LyricsCache({ file: "/s.json", fs: memory.fs, dirname: () => "/", saveDelayMs: 1 });
    let lookups = 0;
    let fail = false;
    const client = {
      lookup: async t => {
        lookups++;
        if (fail) throw new Error("offline");
        return t.title === "Missing" ? { kind: "notFound" } : { kind: "synced", synced: "[00:01.00]one\n[00:02.00]two", plain: "" };
      }
    };
    let enabled = true;
    const service = new LyricsService({ client, cache, isEnabled: () => enabled, debounceMs: 0 });
    const updates = [];
    service.on("update", state => updates.push(state));
    const listeners = new Set();
    let snapshot = { track: null };
    const store = {
      getState: () => snapshot,
      addEventListener: fn => listeners.add(fn),
      removeEventListener: fn => listeners.delete(fn)
    };
    const play = track => {
      snapshot = { track };
      listeners.forEach(fn => fn(snapshot));
    };
    service.attach(store);
    const song = {
      id: "4uLU6hMCjMI75M1A2tKUQC",
      uri: "spotify:track:4uLU6hMCjMI75M1A2tKUQC",
      title: "Song",
      artists: ["Band"],
      album: "LP",
      durationMs: 100_000,
      artwork: []
    };
    play(song);
    await tick();
    await tick();
    assert.deepEqual(
      updates.map(state => state.status),
      ["loading", "synced"]
    );
    assert.equal(service.getState().lines.length, 2);
    assert.equal(service.getState().plain, "one\ntwo");
    // Same track again (progress update) does nothing.
    play({ ...song });
    await tick();
    assert.equal(updates.length, 2);
    // Cached: no new lookup when the track comes back.
    play({ ...song, uri: "spotify:track:0000000000000000000000", title: "Missing" });
    await tick();
    await tick();
    assert.equal(service.getState().status, "notFound");
    play(song);
    await tick();
    await tick();
    assert.equal(service.getState().status, "synced");
    assert.equal(lookups, 2);
    // Errors are reported, then remembered briefly; refresh retries.
    fail = true;
    play({ ...song, uri: "spotify:track:1111111111111111111111", title: "Other" });
    await tick();
    await tick();
    assert.equal(service.getState().status, "error");
    fail = false;
    await service.refresh();
    await tick();
    await tick();
    assert.equal(service.getState().status, "synced");
    // Episodes never hit LRCLIB; disabled never hits LRCLIB.
    const before = lookups;
    play({ ...song, uri: "spotify:episode:2222222222222222222222", title: "Pod", kind: "episode" });
    await tick();
    await tick();
    assert.equal(service.getState().status, "notFound");
    enabled = false;
    play({ ...song, uri: "spotify:track:3333333333333333333333", title: "Off" });
    await tick();
    assert.equal(service.getState().status, "disabled");
    assert.equal(lookups, before);
    enabled = true;
    service.settingsChanged();
    await tick();
    await tick();
    assert.equal(service.getState().status, "synced");
    // Stopping playback clears the state.
    play(null);
    assert.equal(service.getState().status, "idle");
    service.dispose();
    assert.equal(listeners.size, 0);
  }
  {
    // A slow lookup for a skipped track never overwrites the newer track.
    const resolvers = [];
    const client = { lookup: t => new Promise(resolve => resolvers.push(() => resolve({ kind: "plain", plain: t.title }))) };
    const cache = new LyricsCache({ file: "/r.json", fs: memoryFs().fs, dirname: () => "/" });
    const service = new LyricsService({ client, cache, isEnabled: () => true, debounceMs: 0 });
    const listeners = new Set();
    let snapshot = { track: null };
    service.attach({ getState: () => snapshot, addEventListener: fn => listeners.add(fn), removeEventListener: fn => listeners.delete(fn) });
    const play = track => {
      snapshot = { track };
      listeners.forEach(fn => fn(snapshot));
    };
    play({ uri: "spotify:track:aaaaaaaaaaaaaaaaaaaaaa", title: "First", artists: ["A"], album: "", durationMs: 1000, artwork: [] });
    await tick();
    play({ uri: "spotify:track:bbbbbbbbbbbbbbbbbbbbbb", title: "Second", artists: ["A"], album: "", durationMs: 1000, artwork: [] });
    await tick();
    resolvers[1]();
    await tick();
    await tick();
    resolvers[0]();
    await tick();
    await tick();
    assert.equal(service.getState().plain, "Second");
    service.dispose();
  }

  console.log("lyrics tests passed");
})().catch(error => {
  console.error(error);
  process.exit(1);
});
