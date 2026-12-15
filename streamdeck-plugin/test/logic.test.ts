import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  backoffDelay,
  currentProgressMs,
  formatTime,
  isAllowedArtworkUrl,
  marquee,
  normalizeHost,
  normalizePort,
  pickArtworkUrl,
  seekAfterTicks,
  truncate,
  volumeAfterTicks
} from "../src/logic.js";
import type { PlayerSnapshot, Track } from "../src/types.js";

const track: Track = { title: "T", artists: ["A"], durationMs: 180_000 };

describe("connection settings", () => {
  it("accepts loopback hosts only", () => {
    assert.equal(normalizeHost("127.0.0.1"), "127.0.0.1");
    assert.equal(normalizeHost(" LocalHost "), "localhost");
    assert.equal(normalizeHost("::1"), "[::1]");
    assert.equal(normalizeHost("[::1]"), "[::1]");
    for (const bad of ["192.168.1.2", "example.com", "127.0.0.1.evil.com", "", "localhost:80", 5, null]) {
      assert.equal(normalizeHost(bad), null, String(bad));
    }
  });

  it("validates ports", () => {
    assert.equal(normalizePort(9873), 9873);
    assert.equal(normalizePort("9873"), 9873);
    for (const bad of [0, 65536, 1.5, "abc", "", null, undefined]) assert.equal(normalizePort(bad), null, String(bad));
  });

  it("backs off exponentially with a cap and bounded jitter", () => {
    assert.equal(
      backoffDelay(0, () => 0),
      1_000
    );
    assert.equal(
      backoffDelay(1, () => 0),
      2_000
    );
    assert.equal(
      backoffDelay(3, () => 0),
      8_000
    );
    assert.equal(
      backoffDelay(10, () => 0),
      30_000
    );
    assert.equal(
      backoffDelay(100, () => 0),
      30_000
    );
    assert.equal(
      backoffDelay(0, () => 1),
      1_200
    );
    assert.equal(
      backoffDelay(10, () => 1),
      36_000
    );
  });
});

describe("progress and dial maths", () => {
  const base: PlayerSnapshot = {
    provider: "web",
    track,
    state: "playing",
    progressMs: 10_000,
    progressUpdatedAt: 1_000,
    volume: 50,
    muted: false,
    shuffle: false,
    repeat: "off"
  };

  it("interpolates while playing, honours the clock offset and clamps to the duration", () => {
    assert.equal(currentProgressMs(base, 4_000), 13_000);
    assert.equal(currentProgressMs(base, 4_000, 1_000), 12_000);
    assert.equal(currentProgressMs(base, 1_000_000), 180_000);
    assert.equal(currentProgressMs({ ...base, state: "paused" }, 4_000), 10_000);
    assert.equal(currentProgressMs({ ...base, track: null }, 4_000), 0);
    assert.equal(currentProgressMs(null, 4_000), 0);
  });

  it("formats times", () => {
    assert.equal(formatTime(0), "0:00");
    assert.equal(formatTime(65_400), "1:05");
    assert.equal(formatTime(3_723_000), "1:02:03");
    assert.equal(formatTime(-5), "0:00");
    assert.equal(formatTime(Number.NaN), "0:00");
  });

  it("applies dial ticks within bounds", () => {
    assert.equal(volumeAfterTicks(50, 3, 2), 56);
    assert.equal(volumeAfterTicks(99, 5, 2), 100);
    assert.equal(volumeAfterTicks(1, -5, 2), 0);
    assert.equal(seekAfterTicks(10_000, 2, 5_000, 180_000), 20_000);
    assert.equal(seekAfterTicks(3_000, -1, 5_000, 180_000), 0);
    assert.equal(seekAfterTicks(178_000, 1, 5_000, 180_000), 180_000);
  });
});

describe("artwork", () => {
  it("picks the smallest image that covers a key, else the largest, else artworkUrl", () => {
    const artwork = [
      { url: "https://i.scdn.co/640", width: 640, height: 640 },
      { url: "https://i.scdn.co/64", width: 64, height: 64 },
      { url: "https://i.scdn.co/300", width: 300, height: 300 }
    ];
    assert.equal(pickArtworkUrl({ ...track, artwork }), "https://i.scdn.co/300");
    assert.equal(pickArtworkUrl({ ...track, artwork: artwork.slice(1, 2) }), "https://i.scdn.co/64");
    assert.equal(pickArtworkUrl({ ...track, artworkUrl: "https://i.scdn.co/x" }), "https://i.scdn.co/x");
    assert.equal(pickArtworkUrl(null), null);
  });

  it("only fetches from Spotify image CDNs over https", () => {
    assert.ok(isAllowedArtworkUrl("https://i.scdn.co/image/ab67616d"));
    assert.ok(isAllowedArtworkUrl("https://image-cdn-ak.spotifycdn.com/image/x"));
    for (const bad of [
      "http://i.scdn.co/image/x",
      "https://scdn.co.evil.com/x",
      "https://evil.com/i.scdn.co",
      "https://user:pw@i.scdn.co/x",
      "https://i.scdn.co:8443/x",
      "file:///c:/x",
      "not a url"
    ]) {
      assert.equal(isAllowedArtworkUrl(bad), false, bad);
    }
  });
});

describe("text helpers", () => {
  it("marquee loops long text and leaves short text alone", () => {
    assert.equal(marquee("Short", 12, 5), "Short");
    assert.equal(marquee("abcdef", 4, 0, "-"), "abcd");
    assert.equal(marquee("abcdef", 4, 5, "-"), "f-ab");
    assert.equal(marquee("abcdef", 4, 7, "-"), "abcd");
    assert.equal(marquee("abcdef", 4, -1, "-"), "-abc");
  });

  it("marquee and truncate keep surrogate pairs together", () => {
    assert.equal(marquee("😀😀😀😀😀", 2, 1, ""), "😀😀");
    assert.equal(truncate("😀😀😀😀", 3), "😀😀\u2026");
    assert.equal(truncate("abc", 3), "abc");
  });
});
