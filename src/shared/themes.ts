// Built-in UI themes. The numeric ids are the values of appearance.themePreset (ThemePreset in
// src/shared/store/schema.ts); the colours live in src/assets/themes.css as [data-theme="<id>"].
// OWNER: ui agent.

export type ThemeDefinition = {
  id: number;
  name: string;
  description: string;
  /** Light themes get darker accents when the UI is tinted from album artwork. */
  light: boolean;
};

export const THEMES: readonly ThemeDefinition[] = Object.freeze([
  { id: 0, name: "Midnight", description: "Deep blue-black with a warm amber spotlight", light: false },
  { id: 1, name: "Graphite", description: "True black and neutral greys, ideal for OLED screens", light: false },
  { id: 2, name: "Aurora", description: "Dark teal with a cool glow", light: false },
  { id: 3, name: "Daylight", description: "Light paper tones for bright rooms", light: true }
]);

export function themeById(id: unknown): ThemeDefinition {
  return THEMES.find(theme => theme.id === id) ?? THEMES[0];
}
