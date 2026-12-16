import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BRAND_BAR, dialFeedback, escapeXml, type KeyKind, type KeyView, renderKey, svgToDataUrl } from "../src/render.js";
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
    assert.match(playing, /<rect x="48" y="42"/);
    assert.doesNotMatch(playing, /M58 42 L58 102/);
    assert.match(paused, /M58 42 L58 102/);
    assert.doesNotMatch(paused, /<rect x="48" y="42"/);
  });

  it("play/pause embeds the album art and draws a progress ring", () => {
    assert.match(renderKey("playPause", view({ art: ART })), new RegExp(`xlink:href="${ART}"`));
    assert.doesNotMatch(renderKey("playPause", view({ art: null })), /<image /);
    // 65 s of 200 s is 33 %: one arc over the top, not the long way round.
    assert.match(renderKey("playPause", view()), /<path d="M72 31 A41 41 0 0 1 /);
    // 150 s of 200 s is 75 %: large arc.
    assert.match(renderKey("playPause", view({ snapshot: snapshot({ progressMs: 145_000 }) })), /A41 41 0 1 1 /);
    // The ring moves in 1 % steps, so the image stays the same between them.
    assert.equal(renderKey("playPause", view({ now: NOW + 100 })), renderKey("playPause", view()));
  });

  it("keys take the accent gradient while pressed", () => {
    assert.match(renderKey("next", view({ pressed: true })), /fill="url\(#g\)" stroke="url\(#g\)"/);
    assert.doesNotMatch(renderKey("next", view()), /fill="url\(#g\)" stroke="url\(#g\)"/);
  });

  it("like reflects liked, not liked and unknown", () => {
    const liked = renderKey("like", view({ snapshot: snapshot({ track: { ...snapshot().track!, liked: true } }) }));
    const notLiked = renderKey("like", view());
    const unknown = renderKey("like", view({ snapshot: snapshot({ track: { ...snapshot().track!, liked: null } }) }));
    assert.match(liked, /fill="url\(#g\)" stroke="url\(#g\)"/);
    assert.match(notLiked, /fill="none" stroke="#f4f4f8"/);
    assert.match(unknown, /opacity="0.45"/);
  });

  it("shuffle and repeat fill a gradient disc only when active", () => {
    assert.match(renderKey("shuffle", view({ snapshot: snapshot({ shuffle: true }) })), /<circle [^>]*fill="url\(#g\)"/);
    assert.match(renderKey("shuffle", view({ snapshot: snapshot({ shuffle: true }) })), />Shuffle on</);
    assert.doesNotMatch(renderKey("shuffle", view()), /<circle [^>]*fill="url\(#g\)"/);
    assert.match(renderKey("shuffle", view()), />Shuffle off</);
    assert.doesNotMatch(renderKey("repeat", view()), /<circle [^>]*fill="url\(#g\)"/);
    const context = renderKey("repeat", view({ snapshot: snapshot({ repeat: "context" }) }));
    const track = renderKey("repeat", view({ snapshot: snapshot({ repeat: "track" }) }));
    assert.match(context, /<circle [^>]*fill="url\(#g\)"/);
    assert.match(context, />Repeat all</);
    assert.doesNotMatch(context, />1</);
    assert.match(track, />1</);
    assert.match(track, />Repeat one</);
  });

  it("volume keys show the volume with a segmented level bar, or Muted", () => {
    assert.match(renderKey("volumeUp", view()), />40%</);
    assert.match(renderKey("volumeDown", view({ snapshot: snapshot({ volume: 72.6 }) })), />73%</);
    const bar = (svg: string) => (svg.match(/fill="url\(#gx\)"/g) ?? []).length;
    assert.equal(bar(renderKey("volumeUp", view())), 4);
    assert.equal(bar(renderKey("volumeUp", view({ snapshot: snapshot({ volume: 100 }) }))), 10);
    const muted = renderKey("volumeUp", view({ snapshot: snapshot({ muted: true }) }));
    assert.match(muted, />Muted</);
    assert.equal(bar(muted), 0);
  });

  it("mute shows a slash when muted", () => {
    assert.match(renderKey("mute", view({ snapshot: snapshot({ muted: true }) })), /M30 34 L116 110/);
    assert.match(renderKey("mute", view({ snapshot: snapshot({ muted: true }) })), />Muted</);
    assert.doesNotMatch(renderKey("mute", view()), /M30 34 L116 110/);
    assert.match(renderKey("mute", view()), />Sound on</);
  });

  it("now playing scrolls long titles with the tick and escapes text", () => {
    const first = renderKey("nowPlaying", view({ tick: 0 }));
    const later = renderKey("nowPlaying", view({ tick: 12 }));
    assert.match(first, /<clipPath id="t">/);
    assert.match(first, />A Very Long Song Title That Scrolls</);
    assert.match(first, /<text x="10" y="108"/);
    assert.doesNotMatch(later, /<text x="10" y="108"/);
    assert.notEqual(first, later);
    const tricky = renderKey("nowPlaying", view({ snapshot: snapshot({ track: { ...snapshot().track!, title: "<b>&", artists: ['"Q"'] } }) }));
    assert.match(tricky, />&lt;b&gt;&amp;</);
    assert.match(tricky, />&quot;Q&quot;</);
    assert.doesNotMatch(tricky, /<b>/);
  });

  it("now playing does not scroll a title that fits, and keeps the text at 15 px or more", () => {
    const short = renderKey("nowPlaying", view({ snapshot: snapshot({ track: { ...snapshot().track!, title: "Short" } }) }));
    assert.doesNotMatch(short, /<clipPath id="t">/);
    for (const size of short.match(/font-size="(\d+)"/g) ?? []) assert.ok(Number(size.replace(/\D/g, "")) >= 15, size);
  });

  it("now playing says when nothing is playing and marks a paused track", () => {
    assert.match(renderKey("nowPlaying", view({ snapshot: snapshot({ track: null }) })), />Nothing playing</);
    assert.match(renderKey("nowPlaying", view({ snapshot: snapshot({ state: "paused" }) })), /circle cx="120" cy="24"/);
    assert.doesNotMatch(renderKey("nowPlaying", view()), /circle cx="120" cy="24"/);
  });

  it("never draws text smaller than 15 px on a key", () => {
    for (const kind of ALL_KINDS) {
      for (const status of ["connected", "disconnected"] as const) {
        for (const size of renderKey(kind, view({ status, art: ART })).match(/font-size="(\d+)"/g) ?? []) {
          assert.ok(Number(size.replace(/\D/g, "")) >= 15, `${kind} ${size}`);
        }
      }
    }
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
    const { layout, values } = dialFeedback(view());
    assert.equal(layout, "now-playing");
    assert.equal(values.track, "A Very Long Song Title That Scrolls");
    assert.equal(values.artist, "First Artist, Second");
    assert.equal(values.time, "1:05 / 3:20");
    assert.deepEqual(values.progress, { value: 32.5, bar_fill_c: BRAND_BAR });
  });

  it("does not advance a paused track and greys the bar", () => {
    const { values } = dialFeedback(view({ snapshot: snapshot({ state: "paused" }) }));
    assert.equal(values.time, "1:00 / 3:20");
    assert.equal((values.progress as { value: number; bar_fill_c: string }).value, 30);
    assert.notEqual((values.progress as { bar_fill_c: string }).bar_fill_c, BRAND_BAR);
    assert.notEqual(values.art, dialFeedback(view({ snapshot: snapshot({ state: "paused" }) })).values.bg);
  });

  it("switches to the volume layout while the dial is turned", () => {
    const { layout, values } = dialFeedback(view(), { kind: "volume", volume: 55 });
    assert.equal(layout, "volume");
    assert.equal(values.value, "55%");
    assert.deepEqual(values.bar, { value: 55, bar_fill_c: BRAND_BAR });
    assert.ok(String(values.icon).startsWith("data:image/svg+xml,"));
  });

  it("shows the seek target on the now playing layout", () => {
    const { layout, values } = dialFeedback(view(), { kind: "seek", positionMs: 100_000 });
    assert.equal(layout, "now-playing");
    assert.equal(values.time, "Seek 1:40 / 3:20");
    assert.equal((values.progress as { value: number }).value, 50);
  });

  it("builds the blurred background and the cover tile from the art, or the logo without it", () => {
    const withArt = dialFeedback(view({ art: ART })).values;
    assert.match(decodeURIComponent(String(withArt.bg)), /feGaussianBlur/);
    assert.match(decodeURIComponent(String(withArt.bg)), new RegExp(ART));
    assert.match(decodeURIComponent(String(withArt.art)), new RegExp(ART));
    const without = dialFeedback(view()).values;
    assert.doesNotMatch(decodeURIComponent(String(without.bg)), /<image /);
    assert.ok(String(without.art).startsWith("data:image/svg+xml,"));
  });

  it("shows the connection status while offline", () => {
    const { values } = dialFeedback(view({ status: "disconnected" }));
    assert.equal(values.track, "Spotlight");
    assert.equal(values.artist, "Offline");
    assert.equal((values.progress as { value: number }).value, 0);
  });
});
