// Renders every key state and the touch strip to a labelled contact sheet.
//   node scripts/preview.mjs <outDir> [art.jpg] [chrome.exe]
// Run `npm run images` style compile first (tsc -p test/tsconfig.json), then this script.
// The strip is drawn from layouts/*.json by a small stand-in, so fonts and spacing are close to,
// not identical to, the Stream Deck app. Writes sd-contact.html and, with Chrome, sd-contact.png.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import url from "node:url";
import { actionListIcon, dialFeedback, DIAL_LAYOUT_FILES, renderKey } from "../.test-build/src/render.js";

const here = path.dirname(url.fileURLToPath(import.meta.url));
const plugin = path.resolve(here, "..", "cloud.aaran.spotlight.sdPlugin");
const outDir = path.resolve(process.argv[2] ?? path.join(here, "..", "preview"));
const artFile = process.argv[3];
const chrome = process.argv[4] ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
mkdirSync(outDir, { recursive: true });

const art = artFile && existsSync(artFile) ? `data:image/jpeg;base64,${readFileSync(artFile).toString("base64")}` : null;
const NOW = 1_765_800_000_000;
const track = {
  title: "Midnight Drive",
  artists: ["Alex Rivers"],
  durationMs: 214_000,
  liked: true,
  kind: "track"
};
const longTrack = { ...track, title: "Midnight Drive (Extended Dusk Mix) [Remastered]", artists: ["Alex Rivers", "The Lanterns"] };
const snap = (o = {}) => ({
  provider: "connect",
  track,
  state: "playing",
  progressMs: 92_000,
  progressUpdatedAt: NOW,
  volume: 64,
  muted: false,
  shuffle: true,
  repeat: "context",
  ...o
});
const view = (o = {}) => ({ status: "connected", snapshot: snap(), art, now: NOW, tick: 0, clockOffsetMs: 0, ...o });
const dataUrl = svg => `data:image/svg+xml,${encodeURIComponent(svg)}`;

const keyCells = [
  ["Play (playing)", "playPause", view()],
  ["Play (paused)", "playPause", view({ snapshot: snap({ state: "paused", progressMs: 30_000 }) })],
  ["Play (no art)", "playPause", view({ art: null, snapshot: snap({ progressMs: 170_000 }) })],
  ["Play (idle)", "playPause", view({ snapshot: snap({ track: null, state: "paused" }) })],
  ["Play pressed", "playPause", view({ pressed: true })],
  ["Next", "next", view()],
  ["Next pressed", "next", view({ pressed: true })],
  ["Previous", "previous", view()],
  ["Previous pressed", "previous", view({ pressed: true })],
  ["Like (liked)", "like", view()],
  ["Like (not liked)", "like", view({ snapshot: snap({ track: { ...track, liked: false } }) })],
  ["Like (unknown)", "like", view({ snapshot: snap({ track: { ...track, liked: null } }) })],
  ["Shuffle on", "shuffle", view()],
  ["Shuffle off", "shuffle", view({ snapshot: snap({ shuffle: false }) })],
  ["Repeat all", "repeat", view()],
  ["Repeat one", "repeat", view({ snapshot: snap({ repeat: "track" }) })],
  ["Repeat off", "repeat", view({ snapshot: snap({ repeat: "off" }) })],
  ["Volume up 64%", "volumeUp", view()],
  ["Volume down 20%", "volumeDown", view({ snapshot: snap({ volume: 20 }) })],
  ["Volume up 100%", "volumeUp", view({ snapshot: snap({ volume: 100 }) })],
  ["Volume (muted)", "volumeDown", view({ snapshot: snap({ muted: true }) })],
  ["Mute (sound on)", "mute", view()],
  ["Mute (muted)", "mute", view({ snapshot: snap({ muted: true }) })],
  ["Now playing", "nowPlaying", view()],
  ["Now playing, long (t0)", "nowPlaying", view({ snapshot: snap({ track: longTrack }), tick: 0 })],
  ["Now playing, long (t14)", "nowPlaying", view({ snapshot: snap({ track: longTrack }), tick: 14 })],
  ["Now playing paused", "nowPlaying", view({ snapshot: snap({ state: "paused" }) })],
  ["Now playing no art", "nowPlaying", view({ art: null })],
  ["Nothing playing", "nowPlaying", view({ snapshot: snap({ track: null }) })],
  ["Offline: Play", "playPause", view({ status: "disconnected" })],
  ["Not paired: Next", "next", view({ status: "unpaired", snapshot: null })],
  ["Connecting: Like", "like", view({ status: "connecting" })],
  ["Pair again: Shuffle", "shuffle", view({ status: "unauthorized" })],
  ["Pairing: Repeat", "repeat", view({ status: "pairing" })],
  ["Offline: Volume", "volumeUp", view({ status: "disconnected" })],
  ["Offline: Mute", "mute", view({ status: "disconnected" })],
  ["Offline: Now playing", "nowPlaying", view({ status: "disconnected" })]
];

// The Stream Deck + as the user would see it: 8 keys, 4 strip segments.
const row = ["playPause", "previous", "next", "like", "shuffle", "repeat", "volumeDown", "volumeUp"];

function stripHtml(label, frame) {
  const layout = JSON.parse(readFileSync(path.join(plugin, DIAL_LAYOUT_FILES[frame.layout]), "utf8"));
  const items = layout.items
    .map(item => {
      const [x, y, w, h] = item.rect;
      const value = frame.values[item.key];
      const box = `left:${x}px;top:${y}px;width:${w}px;height:${h}px;z-index:${item.zOrder ?? 0}`;
      if (item.type === "pixmap") return `<img style="position:absolute;${box}" src="${value}">`;
      if (item.type === "bar") {
        const stops = String(value.bar_fill_c).split(",").map(s => s.split(":")).map(([o, c]) => `${c} ${Number(o) * 100}%`).join(",");
        const bh = h;
        const pct = Math.min(100, Math.max(0, value.value));
        return `<div style="position:absolute;${box};"><div style="position:absolute;left:0;right:0;top:${(h - bh) / 2}px;height:${bh}px;background:${item.bar_bg_c}"><div style="width:${pct}%;height:100%;background:linear-gradient(90deg,${stops})"></div></div></div>`;
      }
      const align = item.alignment ?? "center";
      const mask = item["text-overflow"] === "fade" ? "-webkit-mask-image:linear-gradient(90deg,#000 85%,transparent);" : "";
      return `<div style="position:absolute;${box};font:${item.font.weight} ${item.font.size}px 'Segoe UI',sans-serif;color:${item.color ?? "#fff"};text-align:${align};white-space:nowrap;overflow:hidden;line-height:${h}px;${mask}">${String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;")}</div>`;
    })
    .join("");
  return `<figure><div class="strip" style="position:relative;width:200px;height:100px;overflow:hidden">${items}</div><figcaption>${label}</figcaption></figure>`;
}

const stripCells = [
  ["Strip: playing", dialFeedback(view())],
  ["Strip: paused", dialFeedback(view({ snapshot: snap({ state: "paused" }) }))],
  ["Strip: long title", dialFeedback(view({ snapshot: snap({ track: longTrack }) }))],
  ["Strip: seek", dialFeedback(view(), { kind: "seek", positionMs: 150_000 })],
  ["Strip: volume 64%", dialFeedback(view(), { kind: "volume", volume: 64 })],
  ["Strip: volume 0%", dialFeedback(view(), { kind: "volume", volume: 0 })],
  ["Strip: no art", dialFeedback(view({ art: null }))],
  ["Strip: nothing playing", dialFeedback(view({ snapshot: snap({ track: null }) }))],
  ["Strip: offline", dialFeedback(view({ status: "disconnected" }))]
];

const fig = (label, svg, scale = 1) =>
  `<figure><img src="${dataUrl(svg)}" width="${144 * scale}" height="${144 * scale}"><figcaption>${label}</figcaption></figure>`;
const iconKinds = ["playPause", "next", "previous", "like", "shuffle", "repeat", "volumeUp", "volumeDown", "mute", "nowPlaying", "dial", "category"];
const icons = iconKinds
  .map(kind => `<figure><div class="icon"><img src="${dataUrl(actionListIcon(kind))}" width="40" height="40"><img src="${dataUrl(actionListIcon(kind))}" width="20" height="20"></div><figcaption>${kind}</figcaption></figure>`)
  .join("");
const deckRow = row.map(kind => fig("", renderKey(kind, view()))).join("");

const html = `<!doctype html><meta charset="utf-8"><style>
body{margin:0;padding:20px;background:#000;color:#cfcfda;font:13px 'Segoe UI',sans-serif;width:1420px}
h2{margin:18px 0 8px;font-weight:600;font-size:15px;color:#ffb347}
.grid{display:flex;flex-wrap:wrap;gap:14px}figure{margin:0}figcaption{margin-top:4px;font-size:12px;color:#9a9aab;text-align:left;width:144px}
.strip{border-radius:6px}.icon{background:#2b2b2b;padding:8px;display:flex;gap:10px;align-items:center;border-radius:6px}
.deck{display:flex;gap:10px}
</style>
<h2>Stream Deck + preview: 8 keys and the strip segments (art is a local placeholder)</h2>
<div class="deck">${deckRow}</div>
<div class="grid" style="margin-top:10px">${[0, 1, 2, 3].map(i => stripHtml(`dial ${i + 1}`, dialFeedback(view(), i === 3 ? { kind: "volume", volume: 64 } : null)).replace("<figcaption>", '<figcaption style="width:200px">')).join("")}</div>
<h2>Key states</h2>
<div class="grid">${keyCells.map(([label, kind, v]) => fig(label, renderKey(kind, v))).join("")}</div>
<h2>Touch strip segment (200 x 100)</h2>
<div class="grid">${stripCells.map(([label, frame]) => stripHtml(label, frame).replace("<figcaption>", '<figcaption style="width:200px">')).join("")}</div>
<h2>Action list icons (40 px and 20 px)</h2>
<div class="grid">${icons}</div>`;

const htmlFile = path.join(outDir, "sd-contact.html");
writeFileSync(htmlFile, html);
console.log(`Wrote ${htmlFile}`);
if (existsSync(chrome)) {
  const png = path.join(outDir, "sd-contact.png");
  const height = process.argv[5] ?? "1900";
  execFileSync(chrome, ["--headless=new", "--disable-gpu", "--hide-scrollbars", `--screenshot=${png}`, "--window-size=1460," + height, url.pathToFileURL(htmlFile).href], { stdio: "ignore" });
  console.log(`Wrote ${png}`);
}
