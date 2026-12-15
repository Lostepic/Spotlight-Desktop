/** A button in the title bar's action area. When the bar is too narrow (or in the touch layout) the actions move
 *  into a "More" menu; `run` receives the element to anchor any follow-up menu to (the button itself, or the
 *  "More" button when it was chosen from the menu). */
export type TitleAction = {
  id: string;
  icon: string;
  label: string;
  /** Keyboard shortcut shown in the tooltip and the overflow menu. */
  shortcut?: string;
  /** Toggle state (aria-pressed); undefined for plain buttons. */
  pressed?: boolean;
  /** Opens a menu or dialog (aria-haspopup). */
  popup?: "menu" | "dialog";
  run: (anchor: HTMLElement) => void;
};
