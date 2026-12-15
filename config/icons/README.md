# App icon sources

- `spotlight.svg`: the full-colour app icon (gradient S on a dark rounded square).
- `spotlight-mono.svg`: the single-colour S used for `spotlight_white.png`, `spotlight_black.png` and the macOS tray templates (recolour the stroke for white).
- `spotlight-1024.png`: 1024 px master render.

To rebuild `src/assets/icons/`, render each SVG at 1024 px with a transparent background (for example, headless Chrome with `--default-background-color=00000000`), then use Pillow: downscale to 512 px for the PNGs, save the colour master as `.ico` (16–256 px) and `.icns`, and crop the mono S to its bounds with about 6% padding for the 18 px and 36 px tray templates.
