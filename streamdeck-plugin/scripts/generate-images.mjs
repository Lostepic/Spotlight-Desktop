// Regenerates the static images in cloud.aaran.spotlight.sdPlugin/imgs from src/render.ts.
// Run with: npm run images (compiles the pure modules to .test-build first).
// The plugin icon PNGs (imgs/plugin/marketplace*.png) are downscaled from config/icons/spotlight-1024.png
// in the app repository; see docs/STREAM-DECK.md.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import url from "node:url";
import { actionListIcon, renderKey } from "../.test-build/src/render.js";

const root = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..", "cloud.aaran.spotlight.sdPlugin", "imgs");
mkdirSync(path.join(root, "actions"), { recursive: true });
mkdirSync(path.join(root, "plugin"), { recursive: true });

const sample = {
  provider: "connect",
  track: null,
  state: "paused",
  progressMs: 0,
  progressUpdatedAt: 0,
  volume: 50,
  muted: false,
  shuffle: true,
  repeat: "context"
};
const view = { status: "connected", snapshot: sample, art: null, now: 0, tick: 0 };

const kinds = ["playPause", "next", "previous", "like", "shuffle", "repeat", "volumeUp", "volumeDown", "mute", "nowPlaying"];
for (const kind of kinds) {
  writeFileSync(path.join(root, "actions", `${kind}.svg`), actionListIcon(kind));
  // Default key image until the plugin draws the live state.
  let key = renderKey(kind, view);
  if (kind === "volumeUp" || kind === "volumeDown") key = key.replace(/<text[^>]*>50%<\/text>/, "");
  if (kind === "mute") key = key.replace(/<text[^>]*>On<\/text>/, "");
  writeFileSync(path.join(root, "actions", `${kind}-key.svg`), key);
}
writeFileSync(path.join(root, "actions", "dial.svg"), actionListIcon("dial"));
writeFileSync(
  path.join(root, "actions", "dial-key.svg"),
  renderKey("nowPlaying", { ...view, status: "disconnected" }).replace(/<text[^>]*>Offline<\/text>/, "")
);
writeFileSync(path.join(root, "plugin", "category.svg"), actionListIcon("category").replace('width="40" height="40"', 'width="56" height="56"'));
console.log(`Wrote images to ${root}`);
