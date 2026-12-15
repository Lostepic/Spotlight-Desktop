import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { dialFeedback, escapeXml, type KeyKind, type KeyView, renderKey, svgToDataUrl } from "../src/render.js";
import type { PlayerSnapshot } from "../src/types.js";

const NOW = 1_765_800_000_000;
const ART = "data:image/jpeg;base64,AAAA";

function snapshot(overrides: Partial<PlayerSnapshot> = {}): PlayerSnapshot {
  return {
    provider: "connect",
    track: {
      id: "4uLU6hMCjMI75M1A2tKUQC",
      title: "A Very Long Song Title That Scrolls",
      artists: ["First Artist", "Second"],
      album: "Album",
      artworkUrl: "https://i.scdn.co/image/abc",
      durationMs: 200_000,
      liked: false,
      kind: "track"
    },
    state: "playing",
    progressMs: 60_000,
    progressUpdatedAt: NOW - 5_000,
    volume: 40,
    muted: false,
    shuffle: false,
    repeat: "off",
    ...overrides
  };
}

function view(overrides: Partial<KeyView> = {}): KeyView {
  return { status: "connected", snapshot: snapshot(), art: null, now: NOW, tick: 0, clockOffsetMs: 0, ...overrides };
}

const ALL_KINDS: KeyKind[] = ["playPause", "next", "previous", "like", "shuffle", "repeat", "volumeUp", "volumeDown", "mute", "nowPlaying"];

describe("renderKey", () => {
  it("returns a well-formed 144 px SVG for every key and status", () => {
    for (const kind of ALL_KINDS) {
      for (const status of ["connected", "connecting", "disconnected", "unpaired", "unauthorized", "pairing"] as const) {
        const svg = renderKey(kind, view({ status }));
        assert.match(svg, /^<svg [^>]*width="144" height="144"/, `${kind}/${status}`);
        assert.ok(svg.endsWith("</svg>"), `${kind}/${status}`);
        assert.equal((svg.match(/<svg/g) ?? []).length, 1);
      }
    }
  });

  it("shows a status caption on every key while not connected", () => {
    for (const kind of ALL_KINDS) {
      assert.match(renderKey(kind, view({ status: "disconnected" })), />Offline</, kind);
      assert.match(renderKey(kind, view({ status: "unpaired", snapshot: null })), />Not paired</, kind);
      assert.match(renderKey(kind, view({ status: "unauthorized" })), />Pair again</, kind);
    }
  });

  it("play/pause shows the pause glyph while playing and the play glyph while paused", () => {
    const playing = renderKey("playPause", view());
    const paused = renderKey("playPause", view({ snapshot: snapshot({ state: "paused" }) }));
    assert.match(playing, /<rect x="50" y="44"/);
    assert.doesNotMatch(playing, /M58 44 L104 72/);
    assert.match(paused, /M58 44 L104 72/);
    assert.doesNotMatch(paused, /<rect x="50" y="44"/);
  });

  it("play/pause embeds the album art when it is available", () => {
    assert.match(renderKey("playPause", view({ art: ART })), new RegExp(`xlink:href="${ART}"`));
    assert.doesNotMatch(renderKey("playPause", view({ art: null })), /<image /);
  });

  it("like reflects liked, not liked and unknown", () => {
    const liked = renderKey("like", view({ snapshot: snapshot({ track: { ...snapshot().track!, liked: true } }) }));
    const notLiked = renderKey("like", view());
    const unknown = renderKey("like", view({ snapshot: snapshot({ track: { ...snapshot().track!, liked: null } }) }));
    assert.match(liked, /fill="#ff4f8b" stroke="#ff4f8b"/);
    assert.match(notLiked, /fill="none" stroke="#f4f4f8"/);
    assert.match(unknown, /opacity="0.45"/);
  });

  it("shuffle and repeat use the accent colour only when active", () => {
    assert.match(renderKey("shuffle", view({ snapshot: snapshot({ shuffle: true }) })), /stroke="#ff4f8b"/);
    assert.match(renderKey("shuffle", view()), /stroke="#8a8a99"/);
    assert.match(renderKey("repeat", view()), /stroke="#8a8a99"/);
    const context = renderKey("repeat", view({ snapshot: snapshot({ repeat: "context" }) }));
    const track = renderKey("repeat", view({ snapshot: snapshot({ repeat: "track" }) }));
    assert.match(context, /stroke="#ff4f8b"/);
    assert.doesNotMatch(context, />1</);
    assert.match(track, />1</);
  });

  it("volume keys show the volume, or Muted", () => {
    assert.match(renderKey("volumeUp", view()), />40%</);
    assert.match(renderKey("volumeDown", view({ snapshot: snapshot({ volume: 72.6 }) })), />73%</);
    assert.match(renderKey("volumeUp", view({ snapshot: snapshot({ muted: true }) })), />Muted</);
  });

  it("mute shows a cross when muted", () => {
    assert.match(renderKey("mute", view({ snapshot: snapshot({ muted: true }) })), /M86 58 L112 84/);
    assert.doesNotMatch(renderKey("mute", view()), /M86 58 L112 84/);
  });

  it("now playing scrolls long titles with the tick and escapes text", () => {
    const first = renderKey("nowPlaying", view({ tick: 0 }));
    const second = renderKey("nowPlaying", view({ tick: 3 }));
    assert.match(first, />A Very Long </);
    assert.match(second, />ery Long Son</);
    const tricky = renderKey("nowPlaying", view({ snapshot: snapshot({ track: { ...snapshot().track!, title: "<b>&", artists: ['"Q"'] } }) }));
    assert.match(tricky, />&lt;b&gt;&amp;</);
    assert.match(tricky, />&quot;Q&quot;</);
    assert.doesNotMatch(tricky, /<b>/);
  });

  it("now playing says when nothing is playing and marks a paused track", () => {
    assert.match(renderKey("nowPlaying", view({ snapshot: snapshot({ track: null }) })), />Nothing playing</);
    assert.match(renderKey("nowPlaying", view({ snapshot: snapshot({ state: "paused" }) })), /circle cx="122"/);
    assert.doesNotMatch(renderKey("nowPlaying", view()), /circle cx="122"/);
  });
});

describe("svgToDataUrl", () => {
  it("percent-encodes the SVG", () => {
    const url = svgToDataUrl('<svg a="1"># %</svg>');
    assert.ok(url.startsWith("data:image/svg+xml,"));
    assert.equal(decodeURIComponent(url.slice("data:image/svg+xml,".length)), '<svg a="1"># %</svg>');
    assert.doesNotMatch(url, /[<>"# ]/);
  });

  it("escapeXml covers all five entities", () => {
    assert.equal(escapeXml(`<>&"'`), "&lt;&gt;&amp;&quot;&apos;");
  });
});

describe("dialFeedback", () => {
  it("interpolates progress while playing", () => {
    const feedback = dialFeedback(view());
    assert.equal(feedback.track, "A Very Long Song Title That Scrolls");
    assert.equal(feedback.artist, "First Artist, Second");
    assert.equal(feedback.time, "1:05 / 3:20");
    assert.equal(feedback.progress.value, 32.5);
  });

  it("does not advance a paused track", () => {
    const feedback = dialFeedback(view({ snapshot: snapshot({ state: "paused" }) }));
    assert.equal(feedback.time, "Paused  1:00 / 3:20");
    assert.equal(feedback.progress.value, 30);
  });

  it("shows the volume and seek overlays", () => {
    const volume = dialFeedback(view(), { kind: "volume", volume: 55 });
    assert.equal(volume.time, "Volume 55%");
    assert.equal(volume.progress.value, 55);
    const seek = dialFeedback(view(), { kind: "seek", positionMs: 100_000 });
    assert.equal(seek.time, "Seek 1:40 / 3:20");
    assert.equal(seek.progress.value, 50);
  });

  it("uses the art when present and the logo otherwise", () => {
    assert.equal(dialFeedback(view({ art: ART })).art, ART);
    assert.ok(dialFeedback(view()).art.startsWith("data:image/svg+xml,"));
  });

  it("shows the connection status while offline", () => {
    const feedback = dialFeedback(view({ status: "disconnected" }));
    assert.equal(feedback.track, "Spotlight");
    assert.equal(feedback.artist, "Offline");
    assert.equal(feedback.progress.value, 0);
  });
});
