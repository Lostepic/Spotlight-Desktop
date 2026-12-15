// Listening history ("Listening recap"): recording rule, storage (JSON Lines, compaction, cap),
// aggregation over synthetic history, CSV export, "From Spotify" mapping. Node only, no build.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");

const quietLog = { info() {}, warn() {}, debug() {}, error() {} };
const electronMock = new Proxy(
  {
    app: { getPath: () => os.tmpdir(), getVersion: () => "test" },
    safeStorage: { isEncryptionAvailable: () => false, encryptString: text => Buffer.from(text), decryptString: bytes => bytes.toString() }
  },
  { get: (target, key) => (key in target ? target[key] : new Proxy(function () {}, { get: () => () => undefined })) }
);

async function load(file) {
  const { outputFiles } = await require("esbuild").build({
    entryPoints: [path.join(__dirname, "..", file)],
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false,
    logLevel: "silent",
    external: ["electron", "electron-log", "conf"]
  });
  const module = { exports: {} };
  vm.runInNewContext(outputFiles[0].text, {
    module,
    exports: module.exports,
    Buffer,
    process,
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    URL,
    URLSearchParams,
    AbortSignal,
    AbortController,
    require: name => (name === "electron-log" ? quietLog : name === "electron" ? electronMock : require(name))
  });
  return module.exports;
}

// Values from the vm realm have other prototypes: compare plain JSON copies.
const plain = value => (value === undefined ? value : JSON.parse(JSON.stringify(value)));
const deepEqual = (actual, expected, message) => assert.deepStrictEqual(plain(actual), plain(expected), message);

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

const DAY = 86_400_000;
const id = n => String(n).padStart(22, "A").slice(-22);
function track(n, extra = {}) {
  return {
    id: id(n),
    uri: `spotify:track:${id(n)}`,
    title: `Song ${n}`,
    artists: [`Artist ${n % 3}`],
    album: `Album ${n % 2}`,
    albumId: id(100 + (n % 2)),
    artwork: [{ url: `https://i.scdn.co/image/${n}`, width: 300, height: 300 }],
    durationMs: 200_000,
    kind: "track",
    ...extra
  };
}
function entry(n, playedAt, listenedMs = 180_000, extra = {}) {
  const t = track(n);
  return {
    playedAt,
    listenedMs,
    durationMs: t.durationMs,
    uri: t.uri,
    title: t.title,
    artists: t.artists,
    album: t.album,
    albumId: t.albumId,
    artworkUrl: t.artwork[0].url,
    provider: "connect",
    kind: "track",
    ...extra
  };
}
function snapshot(t, state, progressMs, progressUpdatedAt, provider = "connect") {
  return { provider, track: t, state, progressMs, progressUpdatedAt, volume: 50, muted: false, shuffle: false, repeat: "off", queue: null };
}

test("play counting rule and ranges", async () => {
  const h = await load("src/shared/history.ts");
  assert.equal(h.playCounts(200_000, 29_000), false);
  assert.equal(h.playCounts(200_000, 30_000), true, "30 seconds");
  assert.equal(h.playCounts(40_000, 20_000), true, "half of a short track");
  assert.equal(h.playCounts(40_000, 19_000), false);
  assert.equal(h.playCounts(6_000, 3_000), false, "never under 5 seconds");
  assert.equal(h.playCounts(0, 30_000), true, "unknown duration needs 30 s");
  assert.equal(h.playCounts(0, 29_999), false);
  for (const range of ["week", "month", "halfYear", "all", "year-2026"]) assert.ok(h.isHistoryRange(range), range);
  for (const range of ["year-1999", "year-20", "day", 5, null, "year-2026x"]) assert.equal(h.isHistoryRange(range), false, String(range));
  const now = new Date(2026, 11, 15, 13, 0).getTime();
  const week = h.rangeBounds("week", now);
  assert.equal(week.from, new Date(2026, 11, 9).getTime());
  assert.equal(week.to, new Date(2026, 11, 16).getTime());
  assert.equal(h.rangeBounds("month", now).from, new Date(2026, 10, 18).getTime());
  assert.equal(h.rangeBounds("halfYear", now).from, new Date(2026, 5, 15).getTime());
  deepEqual(h.rangeBounds("year-2025", now), { from: new Date(2025, 0, 1).getTime(), to: new Date(2026, 0, 1).getTime() });
  assert.equal(h.trackKey({ uri: "", title: " Hello  World ", artists: ["A"] }), "t:hello world|a");
  assert.equal(h.formatMinutes(59.6), "1 h");
  assert.equal(h.formatMinutes(125), "2 h 5 min");
});

test("aggregation over synthetic history", async () => {
  const { computeStats, computeStreaks } = await load("src/main/history/aggregate.ts");
  const { dayKey } = await load("src/shared/history.ts");
  const now = new Date(2026, 11, 15, 20, 0).getTime();
  const at = (daysAgo, hour) => {
    const d = new Date(now);
    d.setDate(d.getDate() - daysAgo);
    d.setHours(hour, 0, 0, 0);
    return d.getTime();
  };
  const entries = [
    // Last year: song 9 by Artist 0 (first listen of Artist 0 long ago).
    entry(9, new Date(2025, 2, 1, 9).getTime()),
    // Older than 4 weeks.
    entry(4, at(40, 10)),
    // This week: song 1 x3 (one long), song 2 x2, song 3 x1, plus a podcast.
    entry(1, at(0, 8)),
    entry(1, at(1, 8)),
    entry(1, at(2, 8), 600_000),
    entry(2, at(1, 22)),
    entry(2, at(3, 22)),
    entry(3, at(5, 23), 60_000),
    entry(7, at(2, 12), 1_200_000, { kind: "episode", uri: `spotify:episode:${id(7)}`, artists: ["Show"], album: "" })
  ].sort((a, b) => a.playedAt - b.playedAt);
  const stats = computeStats(entries, "week", now);
  assert.equal(stats.totals.plays, 7);
  assert.equal(stats.totals.tracks, 3);
  assert.equal(stats.totals.podcastMinutes, 20);
  assert.equal(stats.totals.minutes, Math.round((180 * 4 + 600 + 60 + 1200) / 6) / 10);
  deepEqual(
    stats.topTracks.map(item => item.title),
    ["Song 1", "Song 2", "Song 3"]
  );
  assert.equal(stats.topTracks[0].plays, 3);
  assert.equal(stats.topTracks[0].minutes, 16);
  assert.equal(stats.topTracks[0].uri, `spotify:track:${id(1)}`);
  deepEqual(
    stats.topArtists.map(item => [item.title, item.plays]),
    [
      ["Artist 1", 3],
      ["Artist 2", 2],
      ["Artist 0", 1]
    ]
  );
  assert.ok(stats.topArtists[0].artworkUrl.endsWith("/1"), "artist artwork from their top track");
  assert.equal(stats.topArtistsByMinutes[0].title, "Artist 1");
  assert.equal(stats.topAlbums[0].title, "Album 1", "songs 1 and 3 are on album 1");
  assert.equal(stats.topAlbums[0].plays, 4);
  // Artist 0 was first heard last year and Artist 1 40 days ago, so only Artist 2 is a discovery.
  const artist0 = stats.topArtists.find(item => item.title === "Artist 0");
  assert.equal(artist0.firstPlayedAt, new Date(2025, 2, 1, 9).getTime(), "first listen comes from the whole history");
  deepEqual(
    stats.discoveries.map(item => item.title),
    ["Artist 2"]
  );
  assert.equal(stats.totals.newArtists, 1);
  assert.equal(stats.totals.newTracks, 3);
  assert.equal(stats.totals.activeDays, 5);
  assert.equal(stats.hours.length, 24);
  assert.equal(stats.hours[8], 16);
  assert.equal(
    stats.weekdays.reduce((a, b) => a + b, 0),
    stats.totals.minutes
  );
  deepEqual(stats.years, [2026, 2025]);
  assert.equal(stats.onRepeat.length, 2, "only tracks played at least twice in 14 days");
  assert.equal(stats.onRepeat[0].title, "Song 1");
  assert.equal(stats.streaks.current, 4, "today, yesterday, 2 and 3 days ago");
  assert.equal(stats.streaks.longest, 4);
  assert.equal(stats.totals.topDay.date, dayKey(at(2, 8)));
  // Heatmap: 53 weeks ending today for non-year ranges.
  assert.equal(stats.heatmap.minutes.length, 371);
  assert.equal(stats.heatmap.minutes.at(-1), 3);
  assert.equal(stats.heatmap.start, dayKey(at(370, 0)));
  // Year range.
  const year = computeStats(entries, "year-2025", now);
  assert.equal(year.totals.plays, 1);
  assert.equal(year.heatmap.minutes.length, 365);
  assert.equal(year.heatmap.start, "2025-01-01");
  assert.equal(year.heatmap.startWeekday, new Date(2025, 0, 1).getDay());
  // All time.
  const all = computeStats(entries, "all", now);
  assert.equal(all.totals.plays, 9);
  assert.equal(all.from, entries[0].playedAt);
  // Empty history.
  const empty = computeStats([], "month", now);
  assert.equal(empty.totals.plays, 0);
  deepEqual(empty.topTracks, []);
  assert.equal(empty.streaks.current, 0);
  // Streaks across a gap: yesterday counts as current when nothing played today yet.
  const streaks = computeStreaks(new Set(["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-13", "2026-12-14"]), now);
  assert.equal(streaks.current, 2);
  assert.equal(streaks.longest, 3);
  assert.equal(streaks.longestStart, "2026-12-01");
  assert.equal(streaks.longestEnd, "2026-12-03");
  // Web-mode plays without a URI aggregate by title and artists.
  const web = computeStats([entry(5, at(0, 1), 60_000, { uri: "" }), entry(5, at(0, 2), 60_000, { uri: "", title: "song 5 " })], "week", now);
  assert.equal(web.topTracks.length, 1);
  assert.equal(web.topTracks[0].plays, 2);
  assert.equal(web.topTracks[0].uri, undefined);
});

test("recorder counts plays from snapshots (connect interpolation, skips, web URIs, disabled)", async () => {
  const { HistoryRecorder } = await load("src/main/history/recorder.ts");
  const recorded = [];
  let enabled = true;
  const recorder = new HistoryRecorder(
    e => recorded.push(e),
    () => enabled
  );
  let now = 1_800_000_000_000;
  const a = track(1);
  const b = track(2);
  const c = track(3, { durationMs: 40_000 });
  // Connect: one snapshot at the start, then only timer ticks (progress interpolated).
  recorder.update(snapshot(a, "playing", 0, now), now);
  for (let i = 0; i < 8; i++) {
    now += 5_000;
    recorder.update(snapshot(a, "playing", 0, now - 5_000 * (i + 1)), now);
  }
  now += 2_000;
  recorder.update(snapshot(b, "playing", 0, now), now); // A listened ~42 s
  assert.equal(recorded.length, 1);
  assert.equal(recorded[0].uri, a.uri);
  assert.ok(recorded[0].listenedMs >= 41_000 && recorded[0].listenedMs <= 43_000, String(recorded[0].listenedMs));
  assert.equal(recorded[0].playedAt, 1_800_000_000_000);
  assert.equal(recorded[0].artworkUrl, "https://i.scdn.co/image/1");
  // B skipped after 10 s: not a play.
  now += 10_000;
  recorder.update(snapshot(c, "playing", 0, now), now);
  assert.equal(recorded.length, 1, "skipped track not recorded");
  // C (40 s track) listened 21 s, then paused for an hour, then the app quits: counts (half the track).
  const cStarted = now;
  for (let i = 0; i < 4; i++) {
    now += 5_000;
    recorder.update(snapshot(c, "playing", 0, cStarted), now); // timer ticks
  }
  now += 1_000;
  recorder.update(snapshot(c, "paused", 21_000, now), now);
  now += 3_600_000;
  recorder.flush(now);
  assert.equal(recorded.length, 2);
  assert.equal(recorded[1].title, "Song 3");
  assert.ok(recorded[1].listenedMs >= 20_000 && recorded[1].listenedMs <= 22_000, String(recorded[1].listenedMs));

  // Web mode: URI appears a moment after the title; seeking forward does not add listening time.
  const web = [];
  const webRecorder = new HistoryRecorder(
    e => web.push(e),
    () => true
  );
  now += 1_000;
  const noUri = { ...track(4), uri: "", id: "" };
  webRecorder.update(snapshot(noUri, "playing", 0, now, "web"), now);
  now += 1_000;
  webRecorder.update(snapshot(track(4), "playing", 1_000, now, "web"), now);
  now += 1_000;
  webRecorder.update(snapshot(track(4), "playing", 150_000, now, "web"), now); // seek
  for (let i = 0; i < 10; i++) {
    now += 1_000;
    webRecorder.update(snapshot(track(4), "playing", 150_000 + (i + 1) * 1_000, now, "web"), now);
  }
  webRecorder.flush(now);
  assert.equal(web.length, 0, "12 s of real listening is not a play, even after seeking near the end");
  now += 1_000;
  webRecorder.update(snapshot(track(5), "playing", 0, now, "web"), now);
  for (let i = 0; i < 35; i++) {
    now += 1_000;
    webRecorder.update(snapshot(track(5), "playing", (i + 1) * 1_000, now, "web"), now);
  }
  // Repeat-one restart starts a new play.
  now += 1_000;
  webRecorder.update(snapshot(track(5), "playing", 200_000 - 1_000, now - 1, "web"), now);
  now += 1_000;
  webRecorder.update(snapshot(track(5), "playing", 0, now, "web"), now);
  assert.equal(web.length, 1);
  assert.equal(web[0].uri, track(5).uri);
  assert.equal(web[0].provider, "web");

  // Disabled: nothing is recorded, and a play in progress is dropped.
  enabled = false;
  recorder.update(snapshot(a, "playing", 0, now), now);
  now += 60_000;
  recorder.update(snapshot(b, "playing", 0, now), now);
  recorder.flush(now);
  assert.equal(recorded.length, 2);
});

test("store: append, reload, compaction, cap, clear, CSV", async () => {
  const { HistoryStore, historyToCsv, parseHistoryEntry, monthFileName } = await load("src/main/history/store.ts");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "spotlight-history-"));
  try {
    const store = new HistoryStore(dir, quietLog);
    await store.ready();
    const base = new Date(2026, 10, 30, 23, 0).getTime();
    await store.append(entry(1, base));
    await store.append(entry(1, base)); // duplicate ignored
    await store.append(entry(2, base + 2 * 3_600_000)); // December
    await store.append({ ...entry(3, base), title: "" }); // invalid ignored
    assert.equal(store.all().length, 2);
    const files = (await fs.readdir(dir)).sort();
    deepEqual(files, [monthFileName(base), monthFileName(base + 2 * 3_600_000)]);

    // Corrupt a file: garbage, a duplicate, a misplaced entry and an out-of-order line.
    const november = path.join(dir, monthFileName(base));
    await fs.appendFile(
      november,
      [
        "not json",
        JSON.stringify(entry(1, base)),
        JSON.stringify(entry(5, base + 3 * DAY)),
        JSON.stringify(entry(6, base - DAY)),
        JSON.stringify({ playedAt: "x" })
      ].join("\n") + "\n"
    );
    const reloaded = new HistoryStore(dir, quietLog);
    await reloaded.ready();
    deepEqual(
      reloaded.all().map(e => e.title),
      ["Song 6", "Song 1", "Song 2", "Song 5"]
    );
    const novemberLines = (await fs.readFile(november, "utf8")).trim().split("\n");
    deepEqual(
      novemberLines.map(line => JSON.parse(line).title),
      ["Song 6", "Song 1"],
      "compacted, sorted, misplaced entry moved"
    );
    const decemberLines = (await fs.readFile(path.join(dir, monthFileName(base + 3 * DAY)), "utf8")).trim().split("\n");
    deepEqual(
      decemberLines.map(line => JSON.parse(line).title),
      ["Song 2", "Song 5"]
    );
    assert.ok((await reloaded.sizeBytes()) > 0);

    // Cap: keep the newest 3.
    const capped = new HistoryStore(dir, quietLog, 3);
    await capped.ready();
    deepEqual(
      capped.all().map(e => e.title),
      ["Song 1", "Song 2", "Song 5"]
    );
    await capped.append(entry(8, base + 4 * DAY));
    deepEqual(
      capped.all().map(e => e.title),
      ["Song 2", "Song 5", "Song 8"]
    );
    deepEqual(await fs.readdir(dir), [monthFileName(base + DAY * 3)], "empty month file removed");

    // Sync append (app quit) is read back next start.
    capped.appendSync(entry(9, base + 5 * DAY));
    const afterQuit = new HistoryStore(dir, quietLog);
    await afterQuit.ready();
    assert.equal(afterQuit.all().at(-1).title, "Song 9");

    // A write cut off by a crash leaves a partial line: the next plays start on a new line.
    const latest = path.join(dir, monthFileName(base + 5 * DAY));
    const afterCrash = new HistoryStore(dir, quietLog);
    await afterCrash.ready();
    await fs.appendFile(latest, '{"playedAt":17');
    await afterCrash.append(entry(10, base + 5 * DAY + 60_000));
    await fs.appendFile(latest, '{"playedAt":18');
    const torn = new HistoryStore(dir, quietLog);
    torn.appendSync(entry(11, base + 5 * DAY + 120_000));
    await torn.ready();
    const reread = new HistoryStore(dir, quietLog);
    await reread.ready();
    deepEqual(
      reread
        .all()
        .slice(-3)
        .map(e => e.title),
      ["Song 9", "Song 10", "Song 11"],
      "plays after a torn line survive"
    );

    let changes = 0;
    afterQuit.onChange(() => changes++);
    await afterQuit.clear();
    assert.equal(afterQuit.all().length, 0);
    assert.equal(changes, 1);
    deepEqual(await fs.readdir(dir), []);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }

  // Validation.
  assert.equal(parseHistoryEntry({ ...entry(1, Date.now()), artworkUrl: "http://insecure" }).artworkUrl, undefined);
  assert.equal(parseHistoryEntry({ ...entry(1, Date.now()), playedAt: Date.now() + 10 * DAY }), null, "future plays rejected");
  assert.equal(parseHistoryEntry({ ...entry(1, Date.now()), artists: "x" }), null);
  assert.equal(parseHistoryEntry({ ...entry(1, Date.now()), title: "x".repeat(1000) }).title.length, 300);

  // CSV: quoting and spreadsheet formula injection.
  const csv = historyToCsv([entry(1, Date.UTC(2026, 0, 2, 3, 4, 5), 31_000, { title: '=HYPERLINK("x")', artists: ["A, B", "C"], album: 'Say "hi"' })]);
  const [header, row] = csv.trim().split("\r\n");
  assert.equal(header, "played_at,title,artists,album,uri,listened_ms,duration_ms,kind,provider,context_uri");
  assert.equal(row, `2026-01-02T03:04:05.000Z,"'=HYPERLINK(""x"")","A, B; C","Say ""hi""",spotify:track:${id(1)},31000,200000,track,connect,`);
});

test("From Spotify mapping and PNG validation", async () => {
  const { fetchSpotifyTop, spotifyTimeRange } = await load("src/main/history/spotify-top.ts");
  assert.equal(spotifyTimeRange("week").timeRange, "short_term");
  assert.equal(spotifyTimeRange("halfYear").timeRange, "medium_term");
  assert.equal(spotifyTimeRange("year-2025").timeRange, "long_term");
  const signedOut = await fetchSpotifyTop({ isSignedIn: () => false, api: {} }, "month");
  assert.equal(signedOut.state, "signedOut");
  const calls = [];
  const api = {
    getTopTracks: async (range, limit) => {
      calls.push(["tracks", range, limit]);
      return {
        items: [
          {
            type: "track",
            uri: `spotify:track:${id(1)}`,
            name: "One",
            artists: [{ name: "X" }, { name: "Y" }],
            album: {
              images: [
                { url: "https://img/640", width: 640 },
                { url: "https://img/64", width: 64 },
                { url: "https://img/300", width: 300 }
              ]
            }
          },
          null,
          { type: "track", uri: "spotify:local:abc", name: "Local" }
        ]
      };
    },
    getTopArtists: async range => {
      calls.push(["artists", range]);
      return { items: [{ uri: `spotify:artist:${id(2)}`, name: "Band", genres: ["indie", "rock", "pop"], images: [] }] };
    },
    getRecentlyPlayed: async () => ({
      items: [{ track: { type: "track", uri: `spotify:track:${id(3)}`, name: "Recent" }, played_at: "2026-12-14T10:00:00Z" }, { track: null }]
    })
  };
  const summary = await fetchSpotifyTop({ isSignedIn: () => true, api }, "month");
  assert.equal(summary.state, "available");
  assert.equal(summary.rangeLabel, "Last 4 weeks");
  deepEqual(summary.topTracks, [{ uri: `spotify:track:${id(1)}`, title: "One", subtitle: "X, Y", artworkUrl: "https://img/300" }]);
  deepEqual(summary.topArtists, [{ uri: `spotify:artist:${id(2)}`, title: "Band", subtitle: "indie, rock", artworkUrl: undefined }]);
  assert.equal(summary.recent.length, 1);
  assert.equal(summary.recent[0].playedAt, Date.UTC(2026, 11, 14, 10));
  deepEqual(calls[0], ["tracks", "short_term", 10]);
  const failing = await fetchSpotifyTop(
    {
      isSignedIn: () => true,
      api: {
        ...api,
        getTopTracks: async () => {
          throw new Error("boom");
        }
      }
    },
    "all"
  );
  assert.equal(failing.state, "error");
  assert.ok(failing.message);

  const { decodePngDataUrl } = await load("src/main/history/index.ts");
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("rest")]);
  assert.ok(decodePngDataUrl(`data:image/png;base64,${png.toString("base64")}`));
  assert.equal(decodePngDataUrl(`data:image/png;base64,${Buffer.from("GIF89a....").toString("base64")}`), null);
  assert.equal(decodePngDataUrl("data:image/svg+xml;base64,AAAA"), null);
  assert.equal(decodePngDataUrl(42), null);
});

(async () => {
  let failed = 0;
  for (const { name, fn } of tests) {
    try {
      await fn();
      console.log(`ok - ${name}`);
    } catch (error) {
      failed++;
      console.error(`not ok - ${name}\n`, error);
    }
  }
  if (failed) {
    console.error(`${failed} history test(s) failed`);
    process.exit(1);
  }
  console.log(`${tests.length} history tests passed`);
})();
