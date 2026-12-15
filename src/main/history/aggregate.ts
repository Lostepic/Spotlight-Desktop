import {
  addDays,
  albumKey,
  artistKey,
  dayKey,
  ON_REPEAT_DAYS,
  rangeBounds,
  startOfDay,
  trackKey,
  type HistoryEntry,
  type HistoryHeatmap,
  type HistoryRange,
  type HistoryStats,
  type HistoryStreaks,
  type HistoryTopItem
} from "../../shared/history";

// Pure aggregation over the in-memory history (oldest first). Runs in the main process; results are
// cached by HistoryService per (range, store version, local day).

const TOP_LIMIT = 50;
const ON_REPEAT_LIMIT = 25;
const HEATMAP_DAYS = 53 * 7;

type Bucket = HistoryTopItem & { listenedMs: number };

function minutes(ms: number): number {
  return Math.round(ms / 6_000) / 10;
}

function bump(
  map: Map<string, Bucket>,
  key: string,
  entry: HistoryEntry,
  make: () => Omit<HistoryTopItem, "key" | "plays" | "minutes" | "firstPlayedAt" | "lastPlayedAt">
): void {
  let bucket = map.get(key);
  if (!bucket) {
    bucket = { ...make(), key, plays: 0, minutes: 0, listenedMs: 0, firstPlayedAt: entry.playedAt, lastPlayedAt: entry.playedAt };
    map.set(key, bucket);
  }
  bucket.plays++;
  bucket.listenedMs += entry.listenedMs;
  if (entry.playedAt >= bucket.lastPlayedAt) {
    bucket.lastPlayedAt = entry.playedAt;
    // Prefer the newest metadata (artwork URLs change, the web player may only expose URIs later).
    if (entry.artworkUrl) bucket.artworkUrl = entry.artworkUrl;
  }
  if (!bucket.artworkUrl && entry.artworkUrl) bucket.artworkUrl = entry.artworkUrl;
}

function finish(map: Map<string, Bucket>, firsts: Map<string, number>, by: "plays" | "minutes", limit = TOP_LIMIT): HistoryTopItem[] {
  const items = [...map.values()];
  items.sort((a, b) =>
    by === "plays" ? b.plays - a.plays || b.listenedMs - a.listenedMs || b.lastPlayedAt - a.lastPlayedAt : b.listenedMs - a.listenedMs || b.plays - a.plays
  );
  return items.slice(0, limit).map(({ listenedMs, ...item }) => ({
    ...item,
    minutes: minutes(listenedMs),
    firstPlayedAt: firsts.get(item.key) ?? item.firstPlayedAt
  }));
}

function trackItem(entry: HistoryEntry) {
  return {
    title: entry.title,
    subtitle: entry.artists.join(", "),
    uri: /^spotify:(track|episode):/.test(entry.uri) ? entry.uri : undefined,
    artworkUrl: entry.artworkUrl
  };
}

function albumItem(entry: HistoryEntry) {
  return {
    title: entry.album || "Unknown album",
    subtitle: entry.artists[0] ?? "",
    uri: entry.albumId && /^[A-Za-z0-9]{22}$/.test(entry.albumId) ? `spotify:album:${entry.albumId}` : undefined,
    artworkUrl: entry.artworkUrl
  };
}

/** First play of every track, artist and album over the whole history. */
export type FirstPlays = { tracks: Map<string, number>; artists: Map<string, number>; albums: Map<string, number> };

export function firstPlays(entries: readonly HistoryEntry[]): FirstPlays {
  const result: FirstPlays = { tracks: new Map(), artists: new Map(), albums: new Map() };
  const keep = (map: Map<string, number>, key: string, at: number) => {
    const existing = map.get(key);
    if (existing === undefined || at < existing) map.set(key, at);
  };
  for (const entry of entries) {
    keep(result.tracks, trackKey(entry), entry.playedAt);
    if (entry.kind !== "episode") {
      for (const artist of entry.artists) keep(result.artists, artistKey(artist), entry.playedAt);
      if (entry.album) keep(result.albums, albumKey(entry), entry.playedAt);
    }
  }
  return result;
}

/** Consecutive local days with at least one play. */
export function computeStreaks(days: ReadonlySet<string>, now: number): HistoryStreaks {
  const sorted = [...days].sort();
  let longest = 0;
  let longestStart: string | undefined;
  let longestEnd: string | undefined;
  let run = 0;
  let runStart = "";
  let previous: string | null = null;
  for (const day of sorted) {
    const [year, month, date] = day.split("-").map(Number);
    const ms = new Date(year, month - 1, date).getTime();
    run = previous !== null && dayKey(addDays(ms, -1)) === previous ? run + 1 : 1;
    if (run === 1) runStart = day;
    if (run > longest) {
      longest = run;
      longestStart = runStart;
      longestEnd = day;
    }
    previous = day;
  }
  let current = 0;
  let cursor = startOfDay(now);
  if (!days.has(dayKey(cursor))) cursor = addDays(cursor, -1);
  while (days.has(dayKey(cursor))) {
    current++;
    cursor = addDays(cursor, -1);
  }
  return { current, longest, longestStart, longestEnd };
}

function heatmapWindow(range: HistoryRange, now: number): { from: number; to: number } {
  if (range.startsWith("year-")) return rangeBounds(range, now);
  const today = startOfDay(now);
  return { from: addDays(today, -(HEATMAP_DAYS - 1)), to: addDays(today, 1) };
}

export function computeStats(entries: readonly HistoryEntry[], range: HistoryRange, now = Date.now(), firsts: FirstPlays = firstPlays(entries)): HistoryStats {
  const { from, to } = rangeBounds(range, now);
  const tracks = new Map<string, Bucket>();
  const artists = new Map<string, Bucket>();
  const albums = new Map<string, Bucket>();
  const dayMinutes = new Map<string, number>();
  const hours = new Array<number>(24).fill(0);
  const weekdays = new Array<number>(7).fill(0);
  let plays = 0;
  let listenedMs = 0;
  let podcastMs = 0;

  const heat = heatmapWindow(range, now);
  const heatDays: string[] = [];
  for (let day = heat.from; day < heat.to && heatDays.length < 400; day = addDays(day, 1)) heatDays.push(dayKey(day));
  const heatIndex = new Map(heatDays.map((day, index) => [day, index]));
  const heatMs = new Array<number>(heatDays.length).fill(0);

  const allDays = new Set<string>();
  const years = new Set<number>();
  const repeatFrom = addDays(startOfDay(now), -(ON_REPEAT_DAYS - 1));
  const repeat = new Map<string, Bucket>();
  const trackArtists = new Map<string, string[]>();

  for (const entry of entries) {
    const day = dayKey(entry.playedAt);
    allDays.add(day);
    years.add(new Date(entry.playedAt).getFullYear());
    const heatAt = heatIndex.get(day);
    if (heatAt !== undefined) heatMs[heatAt] += entry.listenedMs;
    if (entry.playedAt >= repeatFrom && entry.playedAt < to && entry.kind !== "episode") bump(repeat, trackKey(entry), entry, () => trackItem(entry));
    if (entry.playedAt < from || entry.playedAt >= to) continue;

    plays++;
    listenedMs += entry.listenedMs;
    dayMinutes.set(day, (dayMinutes.get(day) ?? 0) + entry.listenedMs);
    const date = new Date(entry.playedAt);
    hours[date.getHours()] += entry.listenedMs;
    weekdays[date.getDay()] += entry.listenedMs;
    if (entry.kind === "episode") {
      podcastMs += entry.listenedMs;
      continue;
    }
    const key = trackKey(entry);
    bump(tracks, key, entry, () => trackItem(entry));
    if (!trackArtists.has(key)) trackArtists.set(key, entry.artists);
    for (const artist of entry.artists) {
      bump(artists, artistKey(artist), entry, () => ({ title: artist, subtitle: undefined, uri: undefined, artworkUrl: undefined }));
    }
    if (entry.album) bump(albums, albumKey(entry), entry, () => albumItem(entry));
  }
  // Artist rows have no artwork of their own: use the artwork of their most played track.
  const artistArtwork = new Map<string, string>();
  for (const track of finish(tracks, firsts.tracks, "plays", tracks.size)) {
    if (!track.artworkUrl) continue;
    for (const name of trackArtists.get(track.key) ?? []) {
      const key = artistKey(name);
      if (!artistArtwork.has(key)) artistArtwork.set(key, track.artworkUrl);
    }
  }
  for (const [key, artist] of artists) artist.artworkUrl = artistArtwork.get(key);

  let topDay: { date: string; minutes: number } | undefined;
  for (const [date, ms] of dayMinutes) if (!topDay || ms > topDay.minutes) topDay = { date, minutes: ms };
  if (topDay) topDay = { date: topDay.date, minutes: minutes(topDay.minutes) };

  const inRange = (at: number | undefined) => at !== undefined && at >= from && at < to;
  let newTracks = 0;
  for (const key of tracks.keys()) if (inRange(firsts.tracks.get(key))) newTracks++;
  const discoveries = new Map<string, Bucket>();
  for (const [key, artist] of artists) if (inRange(firsts.artists.get(key))) discoveries.set(key, artist);

  const heatmap: HistoryHeatmap = {
    start: heatDays[0] ?? dayKey(now),
    startWeekday: new Date(heat.from).getDay(),
    minutes: heatMs.map(minutes)
  };
  const effectiveFrom = range === "all" ? (entries[0]?.playedAt ?? startOfDay(now)) : from;

  return {
    range,
    from: effectiveFrom,
    to,
    generatedAt: now,
    totals: {
      plays,
      minutes: minutes(listenedMs),
      podcastMinutes: minutes(podcastMs),
      tracks: tracks.size,
      artists: artists.size,
      albums: albums.size,
      activeDays: dayMinutes.size,
      newTracks,
      newArtists: discoveries.size,
      topDay
    },
    topTracks: finish(tracks, firsts.tracks, "plays"),
    topTracksByMinutes: finish(tracks, firsts.tracks, "minutes"),
    topArtists: finish(artists, firsts.artists, "plays"),
    topArtistsByMinutes: finish(artists, firsts.artists, "minutes"),
    topAlbums: finish(albums, firsts.albums, "plays"),
    topAlbumsByMinutes: finish(albums, firsts.albums, "minutes"),
    discoveries: finish(discoveries, firsts.artists, "plays", 20),
    onRepeat: finish(repeat, firsts.tracks, "plays", ON_REPEAT_LIMIT).filter(item => item.plays >= 2),
    heatmap,
    hours: hours.map(minutes),
    weekdays: weekdays.map(minutes),
    streaks: computeStreaks(allDays, now),
    years: [...years].sort((a, b) => b - a)
  };
}
