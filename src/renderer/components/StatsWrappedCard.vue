<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import type { HistoryBridge, HistoryStats } from "~shared/history";

// "Wrapped anytime" share card: drawn on a canvas (1080x1350) from the current stats and theme, then
// saved as PNG through history:saveWrapped (main shows the save dialog and validates the PNG).

const props = defineProps<{ stats: HistoryStats; rangeLabel: string }>();
const emit = defineEmits<{ close: [] }>();

const WIDTH = 1080;
const HEIGHT = 1350;
const PAD = 84;

const canvas = ref<HTMLCanvasElement | null>(null);
const dialog = ref<HTMLElement | null>(null);
const status = ref<"drawing" | "ready" | "saving" | "saved" | "error">("drawing");
const message = ref("");
let withArtwork = true;
let disposed = false;

const history = (window.spotlight as unknown as { history?: HistoryBridge }).history;

function themeColor(variable: string, fallback: string): string {
  const probe = document.createElement("span");
  probe.style.color = `var(${variable}, ${fallback})`;
  probe.style.display = "none";
  (dialog.value ?? document.body).appendChild(probe);
  const value = getComputedStyle(probe).color || fallback;
  probe.remove();
  return value;
}

function loadImage(url: string | undefined): Promise<HTMLImageElement | null> {
  if (!url || !withArtwork || !/^https:\/\//.test(url)) return Promise.resolve(null);
  return new Promise(resolve => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.referrerPolicy = "no-referrer";
    const timer = setTimeout(() => resolve(null), 4_000);
    image.onload = () => {
      clearTimeout(timer);
      resolve(image);
    };
    image.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    image.src = url;
  });
}

function fit(context: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (context.measureText(text).width <= maxWidth) return text;
  let value = text;
  while (value.length > 1 && context.measureText(`${value}…`).width > maxWidth) value = value.slice(0, -1);
  return `${value.trimEnd()}…`;
}

function cover(context: CanvasRenderingContext2D, image: HTMLImageElement, x: number, y: number, size: number, round: boolean): void {
  context.save();
  context.beginPath();
  if (round) context.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
  else context.roundRect(x, y, size, size, 18);
  context.clip();
  const scale = Math.max(size / image.width, size / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  context.drawImage(image, x + (size - width) / 2, y + (size - height) / 2, width, height);
  context.restore();
}

async function draw(): Promise<void> {
  const element = canvas.value;
  const context = element?.getContext("2d");
  if (!element || !context) return;
  status.value = "drawing";
  const accent = themeColor("--accent", "#1ed760");
  const ink = themeColor("--accent-ink", "#000000");
  const font = getComputedStyle(document.body).fontFamily || "system-ui, sans-serif";
  const stats = props.stats;
  const artists = stats.topArtists.slice(0, 5);
  const tracks = stats.topTracks.slice(0, 5);
  const [heroArt, ...trackArt] = await Promise.all([loadImage(artists[0]?.artworkUrl), ...tracks.slice(0, 1).map(track => loadImage(track.artworkUrl))]);
  if (disposed) return;

  // Background: deep base with the theme accent glowing from the top right.
  context.clearRect(0, 0, WIDTH, HEIGHT);
  context.fillStyle = "#0b0b0f";
  context.fillRect(0, 0, WIDTH, HEIGHT);
  const glow = context.createRadialGradient(WIDTH * 0.85, 80, 40, WIDTH * 0.85, 80, WIDTH * 1.1);
  glow.addColorStop(0, accent);
  glow.addColorStop(1, "rgba(11, 11, 15, 0)");
  context.globalAlpha = 0.55;
  context.fillStyle = glow;
  context.fillRect(0, 0, WIDTH, HEIGHT);
  context.globalAlpha = 1;
  const fade = context.createLinearGradient(0, HEIGHT * 0.45, 0, HEIGHT);
  fade.addColorStop(0, "rgba(11, 11, 15, 0)");
  fade.addColorStop(1, "rgba(11, 11, 15, 0.9)");
  context.fillStyle = fade;
  context.fillRect(0, 0, WIDTH, HEIGHT);

  context.textBaseline = "alphabetic";
  context.fillStyle = accent;
  context.font = `800 30px ${font}`;
  context.fillText("WRAPPED ANYTIME", PAD, PAD + 20);
  context.fillStyle = "rgba(255, 255, 255, 0.72)";
  context.font = `500 30px ${font}`;
  context.fillText(props.rangeLabel, PAD, PAD + 64);

  // Hero: minutes listened, top artist portrait.
  const minutes = Math.round(stats.totals.minutes).toLocaleString();
  context.fillStyle = "#ffffff";
  context.font = `800 150px ${font}`;
  context.fillText(fit(context, minutes, WIDTH - PAD * 2 - 280), PAD, 330);
  context.fillStyle = "rgba(255, 255, 255, 0.78)";
  context.font = `600 38px ${font}`;
  context.fillText("minutes listened", PAD, 386);

  const heroSize = 240;
  const heroX = WIDTH - PAD - heroSize;
  const heroY = 160;
  if (heroArt) cover(context, heroArt, heroX, heroY, heroSize, true);
  else if (trackArt[0]) cover(context, trackArt[0], heroX, heroY, heroSize, true);
  else {
    context.fillStyle = accent;
    context.beginPath();
    context.arc(heroX + heroSize / 2, heroY + heroSize / 2, heroSize / 2, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = ink;
    context.font = `800 110px ${font}`;
    context.textAlign = "center";
    context.fillText((artists[0]?.title ?? "♪").slice(0, 1).toUpperCase(), heroX + heroSize / 2, heroY + heroSize / 2 + 38);
    context.textAlign = "left";
  }
  if (artists[0]) {
    context.fillStyle = "rgba(255, 255, 255, 0.72)";
    context.font = `600 26px ${font}`;
    context.textAlign = "center";
    context.fillText(fit(context, `#1 ${artists[0].title}`, heroSize + 60), heroX + heroSize / 2, heroY + heroSize + 44);
    context.textAlign = "left";
  }

  // Two columns: top artists and top songs.
  const columnWidth = (WIDTH - PAD * 2 - 60) / 2;
  const listTop = 540;
  const column = (title: string, x: number, rows: { title: string; subtitle?: string }[]) => {
    context.fillStyle = accent;
    context.font = `800 28px ${font}`;
    context.fillText(title.toUpperCase(), x, listTop);
    rows.forEach((row, index) => {
      const y = listTop + 74 + index * 108;
      context.fillStyle = index === 0 ? accent : "rgba(255, 255, 255, 0.5)";
      context.font = `800 40px ${font}`;
      context.fillText(String(index + 1), x, y);
      context.fillStyle = "#ffffff";
      context.font = `700 36px ${font}`;
      context.fillText(fit(context, row.title, columnWidth - 56), x + 52, y);
      if (row.subtitle) {
        context.fillStyle = "rgba(255, 255, 255, 0.6)";
        context.font = `500 26px ${font}`;
        context.fillText(fit(context, row.subtitle, columnWidth - 56), x + 52, y + 36);
      }
    });
    if (!rows.length) {
      context.fillStyle = "rgba(255, 255, 255, 0.6)";
      context.font = `500 30px ${font}`;
      context.fillText("Keep listening…", x, listTop + 74);
    }
  };
  column(
    "Top artists",
    PAD,
    artists.map(artist => ({ title: artist.title, subtitle: `${artist.plays} plays` }))
  );
  column(
    "Top songs",
    PAD + columnWidth + 60,
    tracks.map(track => ({ title: track.title, subtitle: track.subtitle }))
  );

  // Footer facts.
  const facts = [
    `${stats.totals.plays.toLocaleString()} plays`,
    `${stats.totals.artists.toLocaleString()} artists`,
    stats.streaks.longest > 1 ? `${stats.streaks.longest}-day streak` : `${stats.totals.activeDays} active days`
  ];
  context.fillStyle = "rgba(255, 255, 255, 0.85)";
  context.font = `700 32px ${font}`;
  context.fillText(fit(context, facts.join("  ·  "), WIDTH - PAD * 2), PAD, HEIGHT - PAD - 56);
  context.fillStyle = "rgba(255, 255, 255, 0.5)";
  context.font = `500 24px ${font}`;
  context.fillText("Spotlight Desktop · listening stats recorded on my computer", PAD, HEIGHT - PAD);

  status.value = "ready";
}

async function save(): Promise<void> {
  const element = canvas.value;
  if (!element || !history) {
    status.value = "error";
    message.value = "Saving is not available in this window.";
    return;
  }
  let dataUrl: string;
  try {
    dataUrl = element.toDataURL("image/png");
  } catch {
    // Artwork without CORS headers taints the canvas: redraw without pictures.
    withArtwork = false;
    await draw();
    dataUrl = element.toDataURL("image/png");
  }
  status.value = "saving";
  try {
    const saved = await history.saveWrappedImage(dataUrl);
    status.value = saved ? "saved" : "ready";
    message.value = saved ? "Saved." : "";
  } catch {
    status.value = "error";
    message.value = "Could not save the image.";
  }
}

function keydown(event: KeyboardEvent): void {
  if (event.key === "Escape") emit("close");
}

onMounted(async () => {
  window.addEventListener("keydown", keydown);
  await nextTick();
  await draw();
  dialog.value?.querySelector<HTMLButtonElement>("button.primary")?.focus();
});
onBeforeUnmount(() => {
  disposed = true;
  window.removeEventListener("keydown", keydown);
});
</script>

<template>
  <div class="backdrop" @click.self="emit('close')">
    <section ref="dialog" class="wrapped" role="dialog" aria-modal="true" aria-labelledby="wrapped-title">
      <header>
        <h2 id="wrapped-title">Your Wrapped card</h2>
        <button class="icon" aria-label="Close" @click="emit('close')"><span class="material-symbols-outlined" aria-hidden="true">close</span></button>
      </header>
      <canvas ref="canvas" :width="WIDTH" :height="HEIGHT" :aria-label="`Wrapped card for ${rangeLabel}`" role="img" />
      <footer>
        <span class="status" role="status">{{ status === "drawing" ? "Drawing…" : status === "saving" ? "Saving…" : message }}</span>
        <button class="primary" :disabled="status === 'drawing' || status === 'saving'" @click="save">
          <span class="material-symbols-outlined" aria-hidden="true">download</span>Save as PNG
        </button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.backdrop {
  position: fixed;
  z-index: 50;
  display: grid;
  inset: 0;
  place-items: center;
  background: rgba(0, 0, 0, 0.6);
  backdrop-filter: blur(6px);
}

.wrapped {
  display: grid;
  gap: 12px;
  max-height: calc(100vh - 48px);
  padding: 16px;
  border: 1px solid var(--border-strong);
  border-radius: 16px;
  background: var(--bg-elevated);
  box-shadow: 0 24px 80px rgba(0, 0, 0, 0.5);
  color: var(--text);
}

header,
footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

h2 {
  margin: 0;
  font-size: 16px;
}

canvas {
  width: auto;
  height: min(70vh, 640px);
  aspect-ratio: 1080 / 1350;
  border-radius: 12px;
  background: #0b0b0f;
}

.status {
  color: var(--text-muted);
  font-size: 13px;
}

button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 0;
  cursor: pointer;
  font: inherit;
}

.icon {
  padding: 6px;
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
}

.icon:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.primary {
  padding: 8px 16px;
  border-radius: 999px;
  background: var(--accent);
  color: var(--accent-ink);
  font-weight: 700;
}

.primary:disabled {
  opacity: 0.5;
  cursor: default;
}
</style>
