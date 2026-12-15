// Small DOM utilities for driving the web player from the isolated world.
// React listens to events at the root, so element.click() and dispatched input events reach its
// handlers. Setting input values uses the native setter so React's value tracker sees a change.

import { find, type SelectorName } from "./selectors";

export const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/** "1:02:03" / "3:45" / "-0:12" -> milliseconds, or null. */
export function parseClock(text: string | null | undefined): number | null {
  const match = /^-?\s*(?:(\d+):)?(\d{1,2}):(\d{2})$/.exec((text ?? "").trim());
  if (!match) return null;
  const [, hours, minutes, seconds] = match;
  return ((Number(hours ?? 0) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000;
}

export function isEnabled(element: Element | null): element is HTMLElement {
  return !!element && element instanceof HTMLElement && !(element as HTMLButtonElement).disabled && element.getAttribute("aria-disabled") !== "true";
}

export function click(element: Element | null): boolean {
  if (!isEnabled(element)) return false;
  element.click();
  return true;
}

export function clickSelector(name: SelectorName): boolean {
  return click(find(name));
}

function pointerAt(target: Element, type: string, clientX: number, clientY: number) {
  const init = { bubbles: true, cancelable: true, composed: true, clientX, clientY, button: 0, buttons: type.endsWith("up") ? 0 : 1 };
  target.dispatchEvent(
    type.startsWith("pointer") ? new PointerEvent(type, { ...init, pointerId: 1, pointerType: "mouse", isPrimary: true }) : new MouseEvent(type, init)
  );
}

/** Simulates a press at a fraction (0-1) of an element's width, as a user dragging a slider would. */
export function pressAtFraction(element: Element | null, fraction: number): boolean {
  if (!element) return false;
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  const x = rect.left + Math.max(0, Math.min(1, fraction)) * rect.width;
  const y = rect.top + rect.height / 2;
  pointerAt(element, "pointerdown", x, y);
  pointerAt(element, "mousedown", x, y);
  pointerAt(element, "pointermove", x, y);
  pointerAt(element, "pointerup", x, y);
  pointerAt(element, "mouseup", x, y);
  pointerAt(element, "click", x, y);
  return true;
}

/** Sets a range input to a fraction (0-1) of its min..max and fires input + change. */
export function setRangeFraction(input: HTMLInputElement | null, fraction: number): boolean {
  if (!input || input.type !== "range" || input.disabled) return false;
  const min = Number(input.min || 0);
  const max = Number(input.max || 100);
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return false;
  const value = min + Math.max(0, Math.min(1, fraction)) * (max - min);
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (!setter) return false;
  setter.call(input, String(value));
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

/** Fraction (0-1) of a range input, or null. */
export function rangeFraction(input: HTMLInputElement | null): number | null {
  if (!input || input.type !== "range") return null;
  const min = Number(input.min || 0);
  const max = Number(input.max || 100);
  const value = Number(input.value);
  if (![min, max, value].every(Number.isFinite) || max <= min) return null;
  return Math.max(0, Math.min(1, (value - min) / (max - min)));
}

export function doubleClick(element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) return false;
  const rect = element.getBoundingClientRect();
  const init = { bubbles: true, cancelable: true, composed: true, clientX: rect.left + 8, clientY: rect.top + rect.height / 2, button: 0, detail: 2 };
  element.dispatchEvent(new MouseEvent("mousedown", { ...init, detail: 1 }));
  element.dispatchEvent(new MouseEvent("mouseup", { ...init, detail: 1 }));
  element.dispatchEvent(new MouseEvent("click", { ...init, detail: 1 }));
  element.dispatchEvent(new MouseEvent("mousedown", init));
  element.dispatchEvent(new MouseEvent("mouseup", init));
  element.dispatchEvent(new MouseEvent("click", init));
  element.dispatchEvent(new MouseEvent("dblclick", init));
  return true;
}

/**
 * Resolves with the first value check() returns that is not null/undefined/false, or null after
 * timeoutMs. Re-checks on DOM mutations (throttled to 4 Hz) instead of polling.
 */
export function waitFor<T>(check: () => T | null | undefined | false, timeoutMs = 8000, root: Node = document.documentElement): Promise<T | null> {
  return new Promise(resolve => {
    const first = check();
    if (first) return resolve(first);
    let scheduled: ReturnType<typeof setTimeout> | null = null;
    const finish = (value: T | null) => {
      observer.disconnect();
      clearTimeout(timeout);
      if (scheduled) clearTimeout(scheduled);
      resolve(value);
    };
    const observer = new MutationObserver(() => {
      if (scheduled) return;
      scheduled = setTimeout(() => {
        scheduled = null;
        const value = check();
        if (value) finish(value);
      }, 250);
    });
    const timeout = setTimeout(() => finish(check() || null), timeoutMs);
    observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-checked", "aria-pressed", "aria-label", "href"] });
  });
}

/** Spotify ids/URIs from open.spotify.com links such as /album/<id>?highlight=spotify:track:<id> or /track/<id>. */
export function uriFromHref(href: string | null | undefined): { uri: string; type: string; id: string; albumId?: string } | null {
  if (!href) return null;
  let url: URL;
  try {
    url = new URL(href, "https://open.spotify.com/");
  } catch {
    return null;
  }
  if (url.hostname !== "open.spotify.com") return null;
  const path = /^\/(track|episode|album|playlist|artist|show)\/([A-Za-z0-9]{22})(?:\/|$)/.exec(url.pathname);
  const highlight = /^spotify:(track|episode):([A-Za-z0-9]{22})$/.exec(url.searchParams.get("highlight") ?? "");
  const albumId = path?.[1] === "album" ? path[2] : undefined;
  if (highlight) return { uri: highlight[0], type: highlight[1], id: highlight[2], albumId };
  if (path) return { uri: `spotify:${path[1]}:${path[2]}`, type: path[1], id: path[2], albumId };
  return null;
}

export function text(element: Element | null | undefined): string {
  return (element?.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 500);
}
