// In-page layout audit for the UI screenshot harness (tests/ui-shots.cjs). `layoutCheck` is serialised with
// Function#toString and run inside the renderer, so it must stay self-contained (no closures over this module).
//
// Issue types:
//   overflow-x      content wider than its box and spilling out visibly (overflow: visible)
//   clipped-x       text content cut off horizontally by overflow: hidden without an ellipsis
//   h-scroll        a vertical scroller that also scrolls sideways (usually an unintended horizontal scrollbar)
//   page-overflow   the app root is larger than the window (something forces the whole page wider/taller)
//   off-screen      a visible element lies (partly) outside the viewport with nothing scrolling it into view
//   clipped-out     a control or text sits (partly) outside a non-scrolling overflow:hidden ancestor
//   covered-start / covered-end
//                   the first/last item of a scroll area is hidden behind something else (a sticky header,
//                   floating bar or player bar) when scrolled to that end: the scroller lacks padding
//   nested-scroll   a scroll area inside another scroll area (two scrollbars for one view)
//   controls-overlap two clickable controls overlap each other
//   small-target    a control smaller than the minimum touch size (only checked when options.minTarget is set)

/* eslint-disable */
function layoutCheck(options) {
  const opts = Object.assign({ minTarget: 0, limit: 30 }, options || {});
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const issues = [];
  const roots = new Set([document.documentElement, document.body, document.getElementById("app")]);
  const INTERACTIVE =
    'button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="menuitem"], [role="option"], [role="tab"], [role="slider"], [tabindex="0"]';

  function describe(el) {
    if (!el || !el.tagName) return String(el);
    let text = el.tagName.toLowerCase();
    if (el.id) text += "#" + el.id;
    const classes = typeof el.className === "string" ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 3) : [];
    if (classes.length) text += "." + classes.join(".");
    const label = el.getAttribute("aria-label");
    if (label) text += `[aria-label="${label.slice(0, 40)}"]`;
    // Two meaningful ancestors give the reader a location.
    const trail = [];
    let parent = el.parentElement;
    while (parent && trail.length < 2 && !roots.has(parent)) {
      const cls = typeof parent.className === "string" ? parent.className.trim().split(/\s+/)[0] : "";
      if (cls || parent.id) trail.unshift(parent.tagName.toLowerCase() + (parent.id ? "#" + parent.id : "") + (cls ? "." + cls : ""));
      parent = parent.parentElement;
    }
    return (trail.length ? trail.join(" > ") + " > " : "") + text;
  }
  function textOf(el) {
    const value = (el.innerText || el.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
    return value.length > 60 ? value.slice(0, 57) + "..." : value;
  }
  function add(type, el, detail) {
    issues.push({ type, element: describe(el), text: textOf(el), detail });
  }
  function visible(el) {
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  }
  function hasOwnText(el) {
    for (const node of el.childNodes) if (node.nodeType === 3 && node.textContent.trim()) return true;
    return false;
  }
  const isScroll = value => value === "auto" || value === "scroll" || value === "overlay";
  function clipAncestor(el) {
    let parent = el.parentElement;
    while (parent && !roots.has(parent)) {
      const cs = getComputedStyle(parent);
      if (cs.overflowX !== "visible" || cs.overflowY !== "visible") return { el: parent, cs };
      // A fixed ancestor escapes every clipper above it.
      if (cs.position === "fixed") return null;
      parent = parent.parentElement;
    }
    return null;
  }
  const containsOrIs = (a, b) => a === b || a.contains(b);
  // Menus, popovers and dialogs float over content on purpose: overlap with them is not a layout bug.
  const FLOATING = '[role="menu"], [role="dialog"], [role="listbox"], [role="tooltip"], .ui-popover, .ui-modal-layer';
  const floating = el => !!el.closest(FLOATING);

  const all = [...document.body.querySelectorAll("*")].filter(el => !(el instanceof SVGElement && el.tagName.toLowerCase() !== "svg") && visible(el));
  const allowOverflow = el => !!el.closest("[data-ui-allow-overflow], .marquee, [data-marquee]");

  // 1. Horizontal overflow and clipping.
  const overflowed = [];
  for (const el of all) {
    const tag = el.tagName.toLowerCase();
    if (["input", "textarea", "select", "svg", "img", "canvas", "video", "iframe"].includes(tag) || allowOverflow(el)) continue;
    if (el.clientWidth <= 0 || el.scrollWidth <= el.clientWidth + 2) continue;
    const cs = getComputedStyle(el);
    if (isScroll(cs.overflowX)) {
      if (isScroll(cs.overflowY) && el.scrollHeight > el.clientHeight + 2)
        overflowed.push(["h-scroll", el, `scrollWidth ${el.scrollWidth} > ${el.clientWidth}`]);
      continue;
    }
    if (cs.overflowX === "visible") overflowed.push(["overflow-x", el, `content ${el.scrollWidth}px in a ${el.clientWidth}px box`]);
    else if (cs.textOverflow !== "ellipsis" && hasOwnText(el))
      overflowed.push(["clipped-x", el, `text ${el.scrollWidth}px cut to ${el.clientWidth}px (no ellipsis)`]);
  }
  // Keep the innermost of nested overflow reports.
  for (const [type, el, detail] of overflowed) {
    if (overflowed.some(([t, other]) => t === type && other !== el && el.contains(other))) continue;
    add(type, el, detail);
  }
  const app = document.getElementById("app");
  if (app && (app.scrollWidth > vw + 1 || app.scrollHeight > vh + 1))
    add("page-overflow", app, `app content ${app.scrollWidth}x${app.scrollHeight} in a ${vw}x${vh} window`);

  // 2. Off-screen and clipped-out elements.
  const offscreen = [];
  for (const el of all) {
    const r = el.getBoundingClientRect();
    if (r.width < 3 || r.height < 3) continue;
    const clip = clipAncestor(el);
    const interesting = el.matches(INTERACTIVE) || hasOwnText(el);
    if (clip) {
      if (isScroll(clip.cs.overflowX) || isScroll(clip.cs.overflowY) || !interesting) continue;
      const c = clip.el.getBoundingClientRect();
      const out = Math.max(c.left - r.left, r.right - c.right, c.top - r.top, r.bottom - c.bottom);
      // Fully hidden elements are usually deliberate (collapsed panels); partly cut ones are the bug.
      const fullyOut = r.right <= c.left || r.left >= c.right || r.bottom <= c.top || r.top >= c.bottom;
      if (out > 2 && !fullyOut && !allowOverflow(el)) offscreen.push(["clipped-out", el, `${Math.round(out)}px outside ${describe(clip.el)}`]);
      continue;
    }
    const out = Math.max(-r.left, r.right - vw, -r.top, r.bottom - vh);
    if (out > 2) {
      const fullyOut = r.right <= 0 || r.left >= vw || r.bottom <= 0 || r.top >= vh;
      const box = `at ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}`;
      offscreen.push(["off-screen", el, `${Math.round(out)}px outside the ${vw}x${vh} viewport${fullyOut ? " (entirely)" : ""}, ${box}`]);
    }
  }
  for (const [type, el, detail] of offscreen) {
    if (offscreen.some(([t, other]) => t === type && other !== el && other.contains(el))) continue;
    add(type, el, detail);
  }

  // 3. Scroll areas: content hidden behind chrome at either end, and nested scrollers.
  const scrollers = all.filter(el => {
    const cs = getComputedStyle(el);
    return isScroll(cs.overflowY) && el.scrollHeight > el.clientHeight + 2 && el.clientHeight > 40;
  });
  const isModalLayer = el => {
    for (let node = el; node && !roots.has(node); node = node.parentElement) {
      const cs = getComputedStyle(node);
      if (cs.position === "fixed") {
        const r = node.getBoundingClientRect();
        return r.width * r.height > vw * vh * 0.6;
      }
    }
    return false;
  };
  function leaf(scroller, last) {
    const nodes = [...scroller.querySelectorAll("*")];
    if (last) nodes.reverse();
    for (const node of nodes) {
      if (node.children.length && !node.matches("button, img, svg, a, input")) continue;
      if (!visible(node)) continue;
      const r = node.getBoundingClientRect();
      if (r.height < 4) continue;
      return node;
    }
    return null;
  }
  for (const scroller of scrollers) {
    if (scrollers.some(other => other !== scroller && other.contains(scroller) && getComputedStyle(other).overflowY !== "hidden"))
      add("nested-scroll", scroller, `scroll area inside ${describe(scrollers.find(other => other !== scroller && other.contains(scroller)))}`);
    const saved = scroller.scrollTop;
    const behavior = scroller.style.scrollBehavior;
    scroller.style.scrollBehavior = "auto";
    for (const end of ["start", "end"]) {
      scroller.scrollTop = end === "start" ? 0 : scroller.scrollHeight;
      const node = leaf(scroller, end === "end");
      if (!node) continue;
      const r = node.getBoundingClientRect();
      const s = scroller.getBoundingClientRect();
      const x = Math.min(Math.max(r.left + Math.min(r.width / 2, 24), s.left + 2), s.right - 2);
      const y = end === "start" ? Math.max(r.top + 3, s.top + 1) : Math.min(r.bottom - 3, s.bottom - 1);
      if (x < 0 || y < 0 || x >= vw || y >= vh) {
        add(`covered-${end}`, scroller, `last item ends outside the window at y=${Math.round(y)}`);
        continue;
      }
      const hit = document.elementFromPoint(x, y);
      if (hit && !containsOrIs(scroller, hit) && !isModalLayer(hit) && !(floating(hit) && !floating(scroller)))
        add(`covered-${end}`, scroller, `${end === "start" ? "first" : "last"} item "${textOf(node).slice(0, 30)}" is behind ${describe(hit)}`);
    }
    scroller.scrollTop = saved;
    scroller.style.scrollBehavior = behavior;
  }

  // 4. Overlapping controls (only ones that are actually hit-testable, so things under a modal are ignored).
  // Rects are cut to what their clipping ancestors (scroll areas) actually show.
  function visibleRect(el) {
    let { left, top, right, bottom } = el.getBoundingClientRect();
    for (let node = el.parentElement; node && !roots.has(node); node = node.parentElement) {
      const cs = getComputedStyle(node);
      if (cs.overflowX !== "visible" || cs.overflowY !== "visible") {
        const c = node.getBoundingClientRect();
        left = Math.max(left, c.left);
        top = Math.max(top, c.top);
        right = Math.min(right, c.right);
        bottom = Math.min(bottom, c.bottom);
      }
      if (cs.position === "fixed") break;
    }
    left = Math.max(left, 0);
    top = Math.max(top, 0);
    right = Math.min(right, vw);
    bottom = Math.min(bottom, vh);
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  }
  const controls = all
    .filter(el => el.matches(INTERACTIVE))
    .map(el => ({ el, r: visibleRect(el) }))
    .filter(({ el, r }) => {
      if (r.width <= 1 || r.height <= 1) return false;
      const hit = document.elementFromPoint(Math.min(vw - 1, Math.max(0, r.left + r.width / 2)), Math.min(vh - 1, Math.max(0, r.top + r.height / 2)));
      return hit && containsOrIs(el, hit);
    })
    .slice(0, 1500);
  for (let i = 0; i < controls.length; i++) {
    for (let j = i + 1; j < controls.length; j++) {
      const a = controls[i];
      const b = controls[j];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      if (floating(a.el) !== floating(b.el)) continue;
      const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (w <= 2 || h <= 2) continue;
      const smaller = Math.min(a.r.width * a.r.height, b.r.width * b.r.height);
      if ((w * h) / smaller > 0.2) add("controls-overlap", a.el, `overlaps ${describe(b.el)} by ${Math.round(w)}x${Math.round(h)}px`);
    }
  }

  // 5. Touch targets.
  if (opts.minTarget > 0) {
    for (const { el, r: shown } of controls) {
      // Judge the real size, and only for controls that are (almost) fully on screen.
      const r = el.getBoundingClientRect();
      if (shown.width * shown.height < r.width * r.height * 0.9) continue;
      if (el.matches('input[type="range"]')) {
        if (r.height < opts.minTarget - 1) add("small-target", el, `slider ${Math.round(r.height)}px tall (< ${opts.minTarget})`);
        continue;
      }
      if (r.width < opts.minTarget - 1 || r.height < opts.minTarget - 1)
        add("small-target", el, `${Math.round(r.width)}x${Math.round(r.height)}px (< ${opts.minTarget})`);
    }
  }

  // Cap per type so one broken list does not drown the report.
  const counts = {};
  const kept = [];
  for (const issue of issues) {
    counts[issue.type] = (counts[issue.type] || 0) + 1;
    if (counts[issue.type] <= opts.limit) kept.push(issue);
  }
  return { viewport: { width: vw, height: vh }, scrollers: scrollers.map(describe), counts, issues: kept };
}

module.exports = { layoutCheck };
