import https from "https";

// Album art comes from the player (web view or Web API). Only fetch it from the hosts Spotify serves
// images from, over https, with a size and time limit.

const ARTWORK_TIMEOUT_MS = 5_000;
const ARTWORK_MAX_BYTES = 2 * 1024 * 1024;
const ARTWORK_HOST_SUFFIXES = [".scdn.co", ".spotifycdn.com"];

export function isArtworkUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && ARTWORK_HOST_SUFFIXES.some(suffix => url.hostname.endsWith(suffix));
  } catch {
    return false;
  }
}

/** Downloads artwork from a known Spotify image host. Rejects anything else. */
export function fetchArtwork(url: string, maxBytes = ARTWORK_MAX_BYTES): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    if (!isArtworkUrl(url)) {
      reject(new Error("Artwork is not hosted on a known artwork host"));
      return;
    }

    const request = https.get(url, { timeout: ARTWORK_TIMEOUT_MS }, res => {
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`Artwork request failed with status ${res.statusCode}`));
        return;
      }

      const data: Buffer[] = [];
      let received = 0;
      res.on("data", (chunk: Buffer) => {
        received += chunk.length;
        if (received > maxBytes) {
          request.destroy(new Error("Artwork exceeds the size limit"));
          return;
        }
        data.push(chunk);
      });
      res.on("end", () => resolve(Buffer.concat(data)));
      res.on("error", reject);
    });

    request.on("timeout", () => request.destroy(new Error("Artwork request timed out")));
    request.on("error", reject);
  });
}

/** Guesses the image type from its first bytes. Spotify serves JPEG, sometimes PNG or WebP. */
export function artworkExtension(data: Buffer): "jpg" | "png" | "webp" | null {
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return "jpg";
  if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (data.length >= 12 && data.toString("ascii", 0, 4) === "RIFF" && data.toString("ascii", 8, 12) === "WEBP") return "webp";
  return null;
}
