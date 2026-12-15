# UI layout system

How Spotlight's windows are laid out, the shared tokens and primitives, and how to check a change at every window
size. Tokens and utility classes live in `src/assets/app.css` (documented at the top of that file), theme colours in
`src/assets/themes.css` + `src/shared/themes.ts`, primitives in `src/renderer/components/ui/`.

## Rules

1. **One scroll container per view.** The window (`html`, `body`, `#app`) never scrolls. Each view has exactly one
   element with `overflow-y: auto` (use `.scroll-area` or `<UiScrollArea>`). Lists inside it are plain blocks, not
   second scrollers. Horizontal shelves (`.scroll-area.horizontal` / `<UiScrollArea axis="x">`) are the exception.
2. **Chrome is part of the layout, not on top of it.** Title bar, sidebar and player bar are grid rows/columns
   (`.app-shell`), so content cannot slide underneath them. If something must float over content (a translucent
   sticky header, a floating toolbar), the scroll area gets matching padding through `--scroll-pad-top` /
   `--scroll-pad-bottom` (or `pad-top` / `pad-bottom` on `UiScrollArea`). Translucent surfaces use
   `backdrop-filter: blur()` deliberately (`.sticky-header.translucent`), never by accident.
3. **Everything that floats is teleported and layered.** Menus, popovers, the palette, dialogs and toasts render in
   `<body>` via `UiPopover` / `UiMenu` / `UiModal`, use the z-index layer variables (never raw numbers), are positioned
   inside the viewport (flip + clamp), and close on outside click and Escape.
4. **Text never pushes its box wider.** Flex/grid children that hold text get `min-width: 0`. Single-line labels use
   `.truncate` or `<UiTruncate>`; multi-line use `.line-clamp-2/3`. Long words wrap (`overflow-wrap: break-word` is
   global for headings, paragraphs and labels).
5. **Hit targets.** Desktop controls are at least 32 px (`--hit-min`); Small Display controls at least 44 px
   (`--hit-touch`, never below 40).
6. **Motion uses the tokens** (`--duration-*`, `--ease-*`) so `prefers-reduced-motion` collapses it automatically.
7. **States look the same everywhere**: `.state-panel` (empty / error, with an icon, a heading and one sentence),
   `.skeleton` for loading placeholders, `.spin` for spinners.

## Tokens (src/assets/app.css)

| Group     | Variables                                                                                                       |
| --------- | --------------------------------------------------------------------------------------------------------------- |
| Spacing   | `--space-0..10` = 0, 2, 4, 8, 12, 16, 20, 24, 32, 40, 56 px; `--gutter` (16-40 px, grows with the window)       |
| Type      | `--text-xs, sm, md, lg, xl, 2xl, display` (clamp-based); `--leading-tight/normal`; `--weight-*`                 |
| Radii     | `--radius-xs` 4, `sm` 6, `md` 10, `lg` 14, `xl` 20, `--radius-pill`                                             |
| Shadows   | `--shadow-sm`, `--shadow-md`, `--shadow-lg`                                                                     |
| Motion    | `--duration-fast` 120 ms, `normal` 200 ms, `slow` 320 ms; `--ease-standard`, `--ease-emphasized`, `--ease-exit` |
| Hit areas | `--hit-min` 32 px, `--hit-touch` 44 px                                                                          |
| Chrome    | `--titlebar-height` 36, `--player-bar-height` 88, `--sidebar-width` clamp(200, 16vw, 264), `--content-max` 1680 |
| Overlays  | `--scrim`, `--surface-overlay`, `--focus-ring`                                                                  |

### Z-index layers

| Variable         | Value | Use                                                           |
| ---------------- | ----- | ------------------------------------------------------------- |
| `--z-base`       | 0     | normal flow                                                   |
| `--z-raised`     | 1     | lift above siblings (hovered card)                            |
| `--z-sticky`     | 10    | sticky headers inside a scroll area                           |
| `--z-titlebar`   | 20    | window title bar                                              |
| `--z-player-bar` | 30    | player bar, Small Display bottom navigation                   |
| `--z-overlay`    | 40    | full-window views (Ambient, Small Display lyrics, idle clock) |
| `--z-dropdown`   | 100   | menus anchored to a control (`UiMenu`)                        |
| `--z-popover`    | 110   | popovers and pickers (`UiPopover`, Play on)                   |
| `--z-palette`    | 200   | command palette (`UiModal layer="palette"`)                   |
| `--z-modal`      | 300   | dialogs and sheets (`UiModal`)                                |
| `--z-toast`      | 400   | toasts                                                        |

### Classes

- Shell: `.app-shell` (+ `.no-sidebar`), `.app-titlebar`, `.app-sidebar`, `.app-main`, `.app-player`.
- Scrolling: `.scroll-area` (+ `.horizontal`), `.sticky-header` (+ `.translucent`), `.page` (gutters + max width).
- Layout: `.stack` (`--stack-gap`), `.cluster` (`--cluster-gap`, wraps), `.row` (`--row-gap`), `.grow`, `.no-shrink`,
  `.auto-grid` (`--grid-min`, `--grid-gap`).
- Text: `.truncate`, `.line-clamp-2`, `.line-clamp-3`, `.text-xs` ... `.text-display`, `.muted`, `.faint`, `.tabular`,
  `.visually-hidden`.
- Surfaces and buttons: `.surface-card`, `.surface-overlay`, `.btn` (+ `.primary`, `.ghost`, `.danger`).
- States: `.state-panel` (+ `.error`), `.skeleton`, `.spin`.
- Transitions for `<Transition name>`: `fade`, `pop` (menus, popovers, dialogs), `sheet`.

App shell pattern:

```vue
<div class="app-shell">
  <TitleBar class="app-titlebar" />
  <nav class="app-sidebar">...</nav>
  <UiScrollArea as="main" class="app-main">
    <div class="page">...</div>
  </UiScrollArea>
  <PlayerBar class="app-player" />
</div>
```

## Primitives (src/renderer/components/ui)

Import from the barrel: `import { UiPopover, UiMenu, UiMenuItem, UiModal, UiScrollArea, UiTruncate, UiIconButton } from "../components/ui";`
(adjust the relative path).

### UiPopover

Floating panel anchored to an element. Teleported to `<body>`, positioned with flip + viewport clamping (re-positions
on resize, any scroll and size changes), `max-height` set to the room available so long content scrolls inside it.
Closes on outside pointer-down (clicks on the anchor are ignored so the anchor can toggle), Escape and window blur.
Focuses the first focusable element on open; returns focus to the anchor on close.

| Prop          | Type                                                                  | Default          |
| ------------- | --------------------------------------------------------------------- | ---------------- |
| `open`        | `boolean` (`v-model:open`)                                            | required         |
| `anchor`      | `HTMLElement \| null`                                                 | required         |
| `placement`   | `"top" \| "bottom" \| "left" \| "right"` optionally `-start` / `-end` | `"bottom-start"` |
| `offset`      | px gap                                                                | 6                |
| `role`        | `"dialog" \| "menu" \| "listbox" \| ...`                              | `"dialog"`       |
| `label`       | aria-label                                                            | -                |
| `layer`       | `"dropdown" \| "popover"`                                             | `"popover"`      |
| `matchWidth`  | min-width = anchor width                                              | false            |
| `autoFocus`   | focus first focusable on open                                         | true             |
| `closeOnBlur` | close when the window loses focus                                     | true             |
| `panelClass`  | extra class on the panel                                              | -                |

Events: `update:open`, `close(reason: "outside" | "escape" | "blur" | "select")`. Slot props: `close()`, `side`.
Extra attributes/listeners (`class`, `@keydown`, `data-*`) land on the panel. Exposes `panel`, `close()`.

```vue
<button ref="trigger" aria-haspopup="dialog" :aria-expanded="open" @click="open = !open">Play on</button>
<UiPopover v-model:open="open" :anchor="trigger" placement="top-end" label="Play on">
  <DeviceList @chosen="open = false" />
</UiPopover>
```

### UiMenu / UiMenuItem

`UiMenu` = `UiPopover` with `role="menu"` on the dropdown layer, ArrowUp/ArrowDown/Home/End/type-ahead, Tab closes,
choosing an item closes (unless the item has `keep-open`). Focus moves to the first item on open.

`UiMenu` props: `open` (v-model), `anchor`, `label` (required), `placement` (`"bottom-start"`), `matchWidth`.
`UiMenuItem` props: `icon`, `hint` (right-hand text such as a shortcut), `checked` (makes it
`menuitemcheckbox`, or `menuitemradio` with `radio`), `danger`, `disabled`, `keepOpen`. Default slot = label.

```vue
<UiIconButton ref="more" icon="bedtime" label="Sleep timer" @click="menu = !menu" />
<UiMenu v-model:open="menu" :anchor="more?.$el" label="Sleep timer" placement="top-end">
  <UiMenuItem v-for="m in [15, 30, 45, 60]" :key="m" @click="start(m)">{{ m }} minutes</UiMenuItem>
  <UiMenuItem icon="close" danger @click="cancel">Turn off timer</UiMenuItem>
</UiMenu>
```

### UiModal

Dialog or sheet, teleported, with scrim, Tab trap, Escape and scrim-click to close (unless `persistent`), focus
restore. Header and footer stay put; only the body scrolls.

| Prop         | Type                                                                 | Default    |
| ------------ | -------------------------------------------------------------------- | ---------- |
| `open`       | `boolean` (`v-model:open`)                                           | required   |
| `title`      | visible heading (labels the dialog)                                  | -          |
| `label`      | aria-label when there is no title                                    | -          |
| `variant`    | `"dialog"` (centred) \| `"sheet"` (bottom; full-screen under 520 px) | `"dialog"` |
| `size`       | `"sm"` 400 \| `"md"` 560 \| `"lg"` 760 \| `"xl"` 1040 px max width   | `"md"`     |
| `persistent` | ignore Escape / scrim clicks                                         | false      |
| `closable`   | show the header close button                                         | true       |
| `layer`      | `"modal"` \| `"palette"` (top-aligned, palette layer)                | `"modal"`  |

Slots: default (body, slot prop `close`), `header`, `footer` (slot prop `close`). Events: `update:open`, `close`.
An element with `autofocus` / `data-autofocus` gets focus on open, else the first focusable element.

### UiScrollArea

The single scroller of a view. Props: `padTop` / `padBottom` (number = px or any CSS length; defaults 0 / 24) set
`--scroll-pad-top/bottom` (padding + scroll-padding, so focus and `scrollIntoView` keep clear of chrome), `fade`
(mask the edges while there is more to scroll), `axis` (`"y"` | `"x"`), `as` (element, default `div`).
Exposes `el`, `reveal(element, block?)`, `measure()`. Emits `scroll`.

```vue
<UiScrollArea as="main" class="app-main" :pad-top="64" :pad-bottom="96" fade>
  <header class="sticky-header translucent">...</header>
  ...
</UiScrollArea>
```

### UiTruncate

`<UiTruncate :text="title" as="h1" />` - one line with an ellipsis and a tooltip with the full text when it is cut.
Props: `text` (required), `lines` (clamp to N lines), `marquee` (`true`/`"hover"` scrolls cut text on hover/focus,
`"always"` keeps scrolling; still under reduced motion), `as` (element, default `span`). The root carries
`data-ui-allow-overflow` so the screenshot audit ignores it.

### UiIconButton

`<UiIconButton icon="skip_next" label="Next track" />` - icon-only button; `label` is the aria-label and tooltip.
Props: `icon`, `label` (required), `size` (`"sm"` 28 px with a 32 px hit area, `"md"` 36, `"lg"` 48, `"touch"` 48 with a
44 px minimum), `variant` (`"ghost"` | `"soft"` | `"solid"`), `pressed` (toggle, sets `aria-pressed` and fills the
icon), `tooltip` (default true), `disabled`, `type`. Default slot renders after the icon (badges).

### floating.ts

`computeFloatingPosition(anchorRect, size, { placement, offset, padding, viewport })` returns
`{ left, top, side, maxHeight, maxWidth }`; `useFloating(anchorRef, floatingRef, openRef, options)` keeps it updated;
`focusableIn(root)` and `trapTab(event, root)` are the focus helpers the primitives use.

## Window chrome

- **Title bar** (`TitleBar.vue`): app buttons come from the `actions` prop (`TitleAction[]`, see
  `src/renderer/components/title-actions.ts`). In the touch layout (Small Display) and below `collapseBelow` (640 px)
  they fold into one **More** menu. Test selectors: `.titlebar .action-<id>` and `.titlebar .more-button`.
- **Player bar** (`PlayerBar.vue`): three columns share the width so the transport stays centred. The right side
  collapses in steps instead of wrapping: the Lyrics button hides on bars narrower than 960 px (it is also in the
  sidebar), and the device name only shows on bars 1560 px or wider.
- **Sidebar** (`AppSidebar.vue`): collapses to an icon rail below 1000 px; its nav scrolls on its own so the
  **Playing on** card always stays visible.
- **Scrollbars**: thin, rounded and without arrow buttons, styled globally with `::-webkit-scrollbar` in `app.css`
  (Chromium draws arrow buttons for the standard `scrollbar-width: thin` on Windows). Hide one with
  `scrollbar-width: none`.

## Checking a change: the screenshot harness

`tests/ui-shots.cjs` builds the renderer bundles (Vite, into `.ui-shots/_build`), starts a separate Electron process
with the real sandboxed preloads and a mocked main process (`tests/ui-shots/mock-data.cjs`: a playing track, a
120-track queue, devices including the built-in player and the official app, home/library/search results, synced
lyrics, stats, settings), opens each screen in an offscreen window at exact sizes, and writes PNGs. It never touches
the running app, `out/` or Spotify.

```sh
node tests/ui-shots.cjs                         # everything (about 400 shots, ~3 min)
node tests/ui-shots.cjs --filter "^sd-"         # screens whose name matches a regex
node tests/ui-shots.cjs --filter queue --theme daylight --size 720p,min
node tests/ui-shots.cjs --no-build              # reuse the last build (fast iteration on the harness itself)
node tests/ui-shots.cjs --reduced-motion        # emulate prefers-reduced-motion
node tests/ui-shots.cjs --list                  # print the planned file names
node tests/ui-shots.cjs --out .ui-shots/mine    # own output and build folder (runs side by side)
```

Files: `.ui-shots/<screen>__<size>__<theme>.png`, `.ui-shots/report.md` and `report.json` (merged across runs).
By default each screen is shot in Midnight at all of its sizes and in all four themes at its second size; use
`--theme all` for every combination. Screens, sizes and themes are defined in `tests/ui-shots/scenarios.cjs`; the
`ui-kit-*` screens render the primitives on their own (`tests/ui-shots/kit`).

Each shot is audited (`tests/ui-shots/layout-check.cjs`) for: `overflow-x` / `clipped-x` (content wider than its
box), `h-scroll` (a vertical list that also scrolls sideways), `page-overflow` (the app is bigger than the window),
`off-screen` and `clipped-out` (elements outside the viewport or cut by a non-scrolling ancestor), `covered-start` /
`covered-end` (first/last item of a scroll area hidden behind other chrome), `nested-scroll`, `controls-overlap`, and
on Small Display `small-target` (< 40 px). Then look at the PNGs: the audit catches geometry, not taste.

## Context menu, detail pages and shortcuts (0.4.0)

`ItemMenu.vue` is the shared row, card and Up Next context menu (right-click, Shift+F10, Menu key or the More button). `MediaDetailPage.vue` shows an album, playlist, artist or Liked Songs with paging and Back (Alt+Left). Hearts use `library-state.ts` (batched lookups, optimistic updates). Shortcuts: Ctrl+L like, Ctrl+Q queue, Ctrl+1 to 6 views, J and K in lists. High-contrast (forced-colors) styles live in `app.css` and the component blocks.
