import { watch, type WatchSource } from "vue";
import { themeById } from "~shared/themes";

// Album artwork tint: finds the dominant colour of the current artwork in the renderer and derives
// readable accent colours from it. Only the artwork image is read; nothing is sent anywhere.

export type Rgb = [number, number, number];
export type TintPalette = { accent: string; accentInk: string; wash: string };

const SAMPLE_SIZE = 32;
const cache = new Map<string, Rgb | null>();

function saturationOf(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  return max === 0 ? 0 : (max - min) / max;
}

/** Picks the most prominent colourful bucket from RGBA pixel data. Returns null for empty input. */
export function dominantColor(data: ArrayLike<number>): Rgb | null {
  const buckets = new Map<number, { weight: number; r: number; g: number; b: number; count: number }>();
  let fallback: { r: number; g: number; b: number; count: number } = { r: 0, g: 0, b: 0, count: 0 };
  for (let index = 0; index + 3 < data.length; index += 4) {
    const r = data[index];
    const g = data[index + 1];
    const b = data[index + 2];
    if (data[index + 3] < 128) continue;
    fallback = { r: fallback.r + r, g: fallback.g + g, b: fallback.b + b, count: fallback.count + 1 };
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    // Near-black and near-white pixels say little about the artwork's colour.
    if (max < 28 || min > 230) continue;
    const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
    const bucket = buckets.get(key) ?? { weight: 0, r: 0, g: 0, b: 0, count: 0 };
    bucket.weight += 1 + saturationOf(r, g, b) * 3;
    bucket.r += r;
    bucket.g += g;
    bucket.b += b;
    bucket.count++;
    buckets.set(key, bucket);
  }
  let best: { weight: number; r: number; g: number; b: number; count: number } | undefined;
  for (const bucket of buckets.values()) if (!best || bucket.weight > best.weight) best = bucket;
  const chosen = best ?? (fallback.count ? fallback : undefined);
  if (!chosen) return null;
  return [Math.round(chosen.r / chosen.count), Math.round(chosen.g / chosen.count), Math.round(chosen.b / chosen.count)];
}

function toHsl([r, g, b]: Rgb): [number, number, number] {
  const red = r / 255;
  const green = g / 255;
  const blue = b / 255;
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const lightness = (max + min) / 2;
  if (max === min) return [0, 0, lightness];
  const delta = max - min;
  const saturation = lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min);
  let hue: number;
  if (max === red) hue = (green - blue) / delta + (green < blue ? 6 : 0);
  else if (max === green) hue = (blue - red) / delta + 2;
  else hue = (red - green) / delta + 4;
  return [hue * 60, saturation, lightness];
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const hsl = (h: number, s: number, l: number) => `hsl(${Math.round(h)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%)`;

/** Accent colours with enough contrast on dark (or light) themes. Greyscale artwork stays neutral. */
export function tintPalette(color: Rgb, light: boolean): TintPalette {
  const [h, rawS] = toHsl(color);
  const s = rawS < 0.12 ? 0 : clamp(rawS, 0.45, 0.85);
  if (light) return { accent: hsl(h, s, 0.36), accentInk: "#ffffff", wash: hsl(h, Math.min(s, 0.6), 0.88) };
  return { accent: hsl(h, s, 0.68), accentInk: hsl(h, Math.min(s, 0.6), 0.1), wash: hsl(h, Math.min(s, 0.5), 0.17) };
}

/** Loads the artwork with CORS (Spotify's image CDN allows it) and samples it. null when unreadable. */
export function sampleArtwork(url: string): Promise<Rgb | null> {
  if (!/^https:\/\//.test(url)) return Promise.resolve(null);
  if (cache.has(url)) return Promise.resolve(cache.get(url) ?? null);
  return new Promise(resolve => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.referrerPolicy = "no-referrer";
    image.decoding = "async";
    const finish = (value: Rgb | null) => {
      if (cache.size > 64) cache.delete(cache.keys().next().value);
      cache.set(url, value);
      resolve(value);
    };
    image.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = SAMPLE_SIZE;
        canvas.height = SAMPLE_SIZE;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) return finish(null);
        context.drawImage(image, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
        finish(dominantColor(context.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data));
      } catch {
        // A tainted canvas (no CORS) throws here. Keep the theme colours.
        finish(null);
      }
    };
    image.onerror = () => finish(null);
    image.src = url;
  });
}

const TINT_PROPERTIES = ["--accent", "--accent-ink", "--wash"] as const;

function applyPalette(palette: TintPalette | null): void {
  const style = document.documentElement.style;
  if (!palette) {
    for (const property of TINT_PROPERTIES) style.removeProperty(property);
    delete document.documentElement.dataset.tinted;
    return;
  }
  style.setProperty("--accent", palette.accent);
  style.setProperty("--accent-ink", palette.accentInk);
  style.setProperty("--wash", palette.wash);
  document.documentElement.dataset.tinted = "true";
}

/** Applies the theme to <html data-theme> and, when enabled, tints it from the artwork. */
export function useThemeAndTint(source: WatchSource<{ theme: number; tint: boolean; artwork: string }>): void {
  let generation = 0;
  watch(
    source,
    async ({ theme, tint, artwork }) => {
      const definition = themeById(theme);
      document.documentElement.dataset.theme = String(definition.id);
      const current = ++generation;
      if (!tint || !artwork) return applyPalette(null);
      const color = await sampleArtwork(artwork);
      if (current !== generation) return;
      applyPalette(color ? tintPalette(color, definition.light) : null);
    },
    { immediate: true, deep: true }
  );
}
