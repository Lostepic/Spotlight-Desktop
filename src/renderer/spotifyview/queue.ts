// Reads the web player's queue ("Now playing" + "Next in queue" / "Next from ...") and plays rows.
//
// The queue is only rendered while the Queue panel (or the /queue page on narrow layouts) is open.
// When the user has it open, the preload reads it passively on every throttled state read. On
// request (Small Display "Up Next", playQueueIndex) it is opened, read and closed again; in Small
// Display mode the player view is hidden, so this does not disturb the user.

import type { Queue, QueueItem } from "~shared/playback";
import { click, doubleClick, parseClock, sleep, text, uriFromHref, waitFor } from "./dom";
import { currentPath, navigateInPage } from "./navigation";
import { find, findAll } from "./selectors";

const MAX_QUEUE_ITEMS = 100;

function queueButtonActive(): boolean {
  const button = find("queueButton", document, false);
  if (!button) return false;
  return button.getAttribute("aria-pressed") === "true" || button.getAttribute("data-active") === "true" || button.getAttribute("aria-checked") === "true";
}

/** The element that contains queue rows when the queue is visible, else null. */
function queueRoot(): ParentNode | null {
  if (currentPath() === "/queue") return find("mainView", document, false);
  if (!queueButtonActive()) return null;
  return find("queueContainer", document, false);
}

function rows(root: ParentNode): HTMLElement[] {
  return findAll<HTMLElement>("queueRows", root, false).slice(0, MAX_QUEUE_ITEMS);
}

function parseRow(row: HTMLElement): QueueItem | null {
  const link = find<HTMLAnchorElement>("rowTrackLink", row, false);
  const parsed = uriFromHref(link?.getAttribute("href"));
  if (!parsed || (parsed.type !== "track" && parsed.type !== "episode")) return null;
  const title = text(link);
  if (!title) return null;
  const artists = findAll<HTMLAnchorElement>("rowArtistLinks", row, false).map(text).filter(Boolean).slice(0, 20);
  const albumLink = row.querySelector<HTMLAnchorElement>('a[href^="/album/"]');
  const img = find<HTMLImageElement>("rowArtwork", row, false);
  const src = img?.currentSrc || img?.src || "";
  let durationMs = 0;
  for (const element of Array.from(row.querySelectorAll("div, span")).reverse()) {
    if (element.childElementCount) continue;
    const value = parseClock(element.textContent);
    if (value !== null) {
      durationMs = value;
      break;
    }
  }
  return {
    id: parsed.id,
    uri: parsed.uri,
    title,
    artists,
    ...(albumLink ? { album: text(albumLink) } : {}),
    ...(/^https:\/\//.test(src) && src.length < 2048 ? { artworkUrl: src } : {}),
    durationMs
  };
}

function readRows(root: ParentNode, currentUri: string | null): { queue: Queue; elements: HTMLElement[] } {
  const items: QueueItem[] = [];
  const elements: HTMLElement[] = [];
  for (const row of rows(root)) {
    const item = parseRow(row);
    if (!item) continue;
    items.push(item);
    elements.push(row);
  }
  // The first row is "Now playing". Prefer an exact URI match when we know the current track.
  let currentIndex = currentUri ? items.findIndex(item => item.uri === currentUri) : -1;
  if (currentIndex < 0 && items.length) currentIndex = 0;
  return { queue: { items, currentIndex }, elements };
}

/** Reads the queue only if it is already visible. */
export function readVisibleQueue(currentUri: string | null): Queue | null {
  const root = queueRoot();
  if (!root) return null;
  const { queue } = readRows(root, currentUri);
  return queue.items.length ? queue : null;
}

type OpenedQueue = { root: ParentNode; close: () => Promise<void> };

async function openQueue(): Promise<OpenedQueue | null> {
  const visible = queueRoot();
  if (visible) return { root: visible, close: async () => undefined };
  const button = find("queueButton", document, false);
  if (click(button)) {
    const root = await waitFor(() => {
      const candidate = queueRoot();
      return candidate && rows(candidate).length ? candidate : null;
    }, 5000);
    if (root) {
      return {
        root,
        close: async () => {
          if (queueButtonActive()) click(find("queueButton", document, false));
        }
      };
    }
    if (queueButtonActive()) click(find("queueButton", document, false));
  }
  // Narrow layouts have no queue button; the /queue route still exists.
  const previous = location.pathname + location.search;
  if (!(await navigateInPage("/queue"))) return null;
  const root = await waitFor(() => {
    const main = find("mainView", document, false);
    return main && rows(main).length ? main : null;
  }, 5000);
  const close = async () => {
    if (currentPath() === "/queue") {
      history.back();
      await sleep(50);
      if (currentPath() === "/queue") await navigateInPage(previous || "/");
    }
  };
  if (!root) {
    await close();
    return null;
  }
  return { root, close };
}

/** Opens the queue if needed, reads it and closes it again. */
export async function readQueue(currentUri: string | null): Promise<Queue | null> {
  const opened = await openQueue();
  if (!opened) return null;
  try {
    const { queue } = readRows(opened.root, currentUri);
    return queue;
  } finally {
    await opened.close();
  }
}

/** Plays a queue row: by URI when given (stable), else by index into the list readQueue returns. */
export async function playQueueIndex(index: number, uri: string | undefined, currentUri: string | null): Promise<boolean> {
  const opened = await openQueue();
  if (!opened) return false;
  try {
    const { queue, elements } = readRows(opened.root, currentUri);
    let target = uri ? queue.items.findIndex((item, position) => item.uri === uri && position >= Math.min(index, queue.items.length - 1)) : -1;
    if (target < 0 && uri) target = queue.items.findIndex(item => item.uri === uri);
    if (target < 0 && !uri) target = index;
    const row = elements[target];
    if (!row) return false;
    if (target === queue.currentIndex) return true;
    const play = find<HTMLButtonElement>("rowPlayButton", row, false);
    if (!(play && click(play))) doubleClick(row);
    return true;
  } finally {
    await sleep(300);
    await opened.close();
  }
}
