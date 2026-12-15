// Positioning for floating UI (menus, popovers, tooltips): place a box next to an anchor, flip to the other side
// when it does not fit, and clamp it inside the viewport. Pure functions plus a small Vue composable.

import { onBeforeUnmount, ref, watch, type Ref } from "vue";

export type Side = "top" | "bottom" | "left" | "right";
export type Align = "start" | "center" | "end";
/** "bottom-start" = below the anchor, left edges aligned. A bare side centres along that side. */
export type Placement = Side | `${Side}-${Exclude<Align, "center">}`;

export type Rect = { left: number; top: number; width: number; height: number };
export type FloatingOptions = {
  placement?: Placement;
  /** Gap between anchor and box (px). Default 6. */
  offset?: number;
  /** Minimum distance from the viewport edges (px). Default 8. */
  padding?: number;
  /** Viewport size; defaults to the window. */
  viewport?: { width: number; height: number };
};
export type FloatingPosition = {
  left: number;
  top: number;
  /** The side actually used after flipping. */
  side: Side;
  /** Largest height/width that fits on that side; use as max-height/max-width so long menus scroll. */
  maxHeight: number;
  maxWidth: number;
};

const opposite: Record<Side, Side> = { top: "bottom", bottom: "top", left: "right", right: "left" };

function parse(placement: Placement): { side: Side; align: Align } {
  const [side, align] = placement.split("-") as [Side, Align | undefined];
  return { side, align: align ?? "center" };
}

/** Computes where to put a floating box of `size` next to `anchor`. */
export function computeFloatingPosition(anchor: Rect, size: { width: number; height: number }, options: FloatingOptions = {}): FloatingPosition {
  const viewport = options.viewport ?? { width: window.innerWidth, height: window.innerHeight };
  const offset = options.offset ?? 6;
  const padding = options.padding ?? 8;
  const { side: preferred, align } = parse(options.placement ?? "bottom-start");

  const space: Record<Side, number> = {
    top: anchor.top - offset - padding,
    bottom: viewport.height - (anchor.top + anchor.height) - offset - padding,
    left: anchor.left - offset - padding,
    right: viewport.width - (anchor.left + anchor.width) - offset - padding
  };
  const vertical = (side: Side) => side === "top" || side === "bottom";
  const needed = (side: Side) => (vertical(side) ? size.height : size.width);
  // Flip when the preferred side is too small and the opposite side has more room.
  let side = preferred;
  if (space[side] < needed(side) && space[opposite[side]] > space[side]) side = opposite[side];

  let left: number;
  let top: number;
  if (vertical(side)) {
    top = side === "bottom" ? anchor.top + anchor.height + offset : anchor.top - offset - Math.min(size.height, Math.max(space.top, 0));
    left = align === "start" ? anchor.left : align === "end" ? anchor.left + anchor.width - size.width : anchor.left + anchor.width / 2 - size.width / 2;
  } else {
    left = side === "right" ? anchor.left + anchor.width + offset : anchor.left - offset - size.width;
    top = align === "start" ? anchor.top : align === "end" ? anchor.top + anchor.height - size.height : anchor.top + anchor.height / 2 - size.height / 2;
  }

  // Clamp inside the viewport.
  const maxLeft = viewport.width - padding - size.width;
  const maxTop = viewport.height - padding - size.height;
  left = Math.max(padding, Math.min(left, maxLeft));
  top = Math.max(padding, Math.min(top, Math.max(padding, maxTop)));

  const maxHeight = Math.max(80, vertical(side) ? space[side] : viewport.height - padding * 2);
  const maxWidth = Math.max(120, vertical(side) ? viewport.width - padding * 2 : space[side]);
  return { left: Math.round(left), top: Math.round(top), side, maxHeight: Math.floor(maxHeight), maxWidth: Math.floor(maxWidth) };
}

/**
 * Keeps `floating` positioned next to `anchor` while `open` is true: on open, on window resize, on any scroll
 * (capture phase, so scrolling a list moves the menu with its button) and when either element resizes.
 */
export function useFloating(
  anchor: Ref<HTMLElement | null | undefined>,
  floating: Ref<HTMLElement | null | undefined>,
  open: Ref<boolean>,
  options: () => FloatingOptions = () => ({})
) {
  const position = ref<FloatingPosition | null>(null);
  let observer: ResizeObserver | undefined;
  let frame = 0;

  function update() {
    const anchorEl = anchor.value;
    const floatingEl = floating.value;
    if (!anchorEl || !floatingEl) return;
    const rect = anchorEl.getBoundingClientRect();
    // Measure the natural size: drop the previous max-height cap first.
    const width = floatingEl.offsetWidth;
    const height = floatingEl.scrollHeight;
    position.value = computeFloatingPosition(rect, { width, height }, options());
  }
  function schedule() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(update);
  }
  function start() {
    update();
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    observer = new ResizeObserver(schedule);
    if (anchor.value) observer.observe(anchor.value);
    if (floating.value) observer.observe(floating.value);
  }
  function stop() {
    cancelAnimationFrame(frame);
    window.removeEventListener("resize", schedule);
    window.removeEventListener("scroll", schedule, true);
    observer?.disconnect();
    observer = undefined;
  }
  watch(
    [open, floating],
    ([isOpen, el]) => {
      stop();
      if (isOpen && el) start();
      else position.value = null;
    },
    { flush: "post" }
  );
  onBeforeUnmount(stop);
  return { position, update };
}

/** Focusable descendants in tab order (visible ones only). */
export function focusableIn(root: HTMLElement): HTMLElement[] {
  const selector =
    'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  return [...root.querySelectorAll<HTMLElement>(selector)].filter(el => el.checkVisibility?.() ?? el.offsetParent !== null);
}

/** Keeps Tab / Shift+Tab inside `root`. Call from a keydown handler; returns true when it handled the key. */
export function trapTab(event: KeyboardEvent, root: HTMLElement): boolean {
  if (event.key !== "Tab") return false;
  const items = focusableIn(root);
  if (!items.length) {
    event.preventDefault();
    root.focus();
    return true;
  }
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;
  if (event.shiftKey && (active === first || !root.contains(active))) {
    event.preventDefault();
    last.focus();
    return true;
  }
  if (!event.shiftKey && (active === last || !root.contains(active))) {
    event.preventDefault();
    first.focus();
    return true;
  }
  return false;
}
