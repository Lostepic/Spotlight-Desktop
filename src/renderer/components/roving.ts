// Arrow-key navigation inside lists and shelves. A container marked data-roving="y" (a column or grid of rows) or
// data-roving="x" (a horizontal shelf) holds items marked data-roving-item. Arrow keys, J/K, Home and End move focus
// between the items; Tab still moves through the page as usual.

const isVisibleItem = (element: HTMLElement) => !element.hasAttribute("disabled") && element.offsetParent !== null;

function itemsOf(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>("[data-roving-item]")].filter(isVisibleItem);
}

/** The item nearest in the given vertical direction (rows of a one- or multi-column grid), or null. */
function verticalNeighbor(items: HTMLElement[], current: HTMLElement, direction: 1 | -1): HTMLElement | null {
  const from = current.getBoundingClientRect();
  let best: HTMLElement | null = null;
  let bestRowDistance = Infinity;
  let bestColumnDistance = Infinity;
  for (const candidate of items) {
    if (candidate === current) continue;
    const rect = candidate.getBoundingClientRect();
    const rowDistance = (rect.top - from.top) * direction;
    if (rowDistance <= 4) continue;
    const columnDistance = Math.abs(rect.left - from.left);
    if (rowDistance < bestRowDistance - 4 || (Math.abs(rowDistance - bestRowDistance) <= 4 && columnDistance < bestColumnDistance)) {
      best = candidate;
      bestRowDistance = rowDistance;
      bestColumnDistance = columnDistance;
    }
  }
  return best;
}

/** Handles a keydown inside a roving container. Returns true when focus moved (the event is already prevented). */
export function rovingKeydown(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return false;
  const target = event.target instanceof HTMLElement ? event.target : null;
  if (!target || target.closest("input, textarea, select, [contenteditable]")) return false;
  const current = target.closest<HTMLElement>("[data-roving-item]");
  const container = current?.closest<HTMLElement>("[data-roving]");
  if (!current || !container) return false;
  const horizontal = container.dataset.roving === "x";
  const items = itemsOf(container);
  const index = items.indexOf(current);
  if (index < 0) return false;
  let next: HTMLElement | null | undefined;
  switch (event.key) {
    case "ArrowRight":
      next = items[index + 1];
      break;
    case "ArrowLeft":
      next = items[index - 1];
      break;
    case "ArrowDown":
      next = horizontal ? null : verticalNeighbor(items, current, 1);
      break;
    case "ArrowUp":
      next = horizontal ? null : verticalNeighbor(items, current, -1);
      break;
    case "j":
    case "J":
      next = items[index + 1];
      break;
    case "k":
    case "K":
      next = items[index - 1];
      break;
    case "Home":
      next = items[0];
      break;
    case "End":
      next = items[items.length - 1];
      break;
    default:
      return false;
  }
  event.preventDefault();
  if (next && next !== current) next.focus();
  return true;
}
