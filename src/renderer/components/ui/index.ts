// Shared UI primitives. Usage and rules: docs/UI.md. Layers, spacing and type tokens: src/assets/app.css.
export { default as UiPopover } from "./UiPopover.vue";
export { default as UiMenu } from "./UiMenu.vue";
export { default as UiMenuItem } from "./UiMenuItem.vue";
export { default as UiModal } from "./UiModal.vue";
export { default as UiScrollArea } from "./UiScrollArea.vue";
export { default as UiTruncate } from "./UiTruncate.vue";
export { default as UiIconButton } from "./UiIconButton.vue";
export { computeFloatingPosition, useFloating, focusableIn, trapTab } from "./floating";
export type { Placement, Side, Align, Rect, FloatingOptions, FloatingPosition } from "./floating";
