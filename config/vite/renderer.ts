import path from "node:path";
import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import { execFileSync } from "node:child_process";

let gitBranch = "";
let gitCommitHash = "";
try {
  const result = execFileSync("git", ["rev-parse", "HEAD", "--abbrev-ref", "HEAD"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"]
  });
  [gitCommitHash, gitBranch] = result.trim().split(/\r?\n/);
  if (gitBranch === "HEAD") gitBranch = "";
} catch {
  // A source archive can be built without Git. About will show the app version only.
}

/** The connect-src directive of a page's CSP meta tag and its sources. */
const CONNECT_SRC = /connect-src ([^;"]*)/;
const DEV_WEBSOCKETS = "ws://localhost:* ws://127.0.0.1:*";
const LOCAL_WEBSOCKET = /\bwss?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::[\d*]+)?/g;

// https://vitejs.dev/config
export default defineConfig({
  root: "src/renderer",
  build: {
    // Preload targets share this output tree and must survive renderer rebuilds.
    emptyOutDir: false,
    outDir: "../../.vite/renderer",
    rolldownOptions: {
      input: {
        main_window: "src/renderer/windows/main/index.html",
        settings_window: "src/renderer/windows/settings/index.html",
        authorize_companion_window: "src/renderer/windows/authorize-companion/index.html",
        engine: "src/renderer/engine/index.html"
      },
      output: {
        codeSplitting: {
          groups: [{ name: "vue", test: /[\\/]node_modules[\\/]@?vue[\\/]/ }]
        }
      }
    }
  },
  plugins: [
    {
      // Development only: let every window reach Vite's HMR WebSocket. The pages in src keep the strict production CSP
      // (no ws: sources); this is the only place that adds them, and only while serving.
      name: "spotlight-dev-csp",
      apply: "serve",
      transformIndexHtml(html) {
        return html.replace(CONNECT_SRC, (_match, sources: string) => (sources.includes("ws://") ? _match : `connect-src ${sources} ${DEV_WEBSOCKETS}`));
      }
    },
    {
      // Production builds: no page may ship a local WebSocket source, whatever its source file says
      // (tests/bundles.cjs asserts the same on the emitted pages).
      name: "spotlight-production-csp",
      apply: "build",
      transformIndexHtml(html) {
        return html.replace(
          CONNECT_SRC,
          (_match, sources: string) =>
            `connect-src ${sources
              .replace(LOCAL_WEBSOCKET, "")
              .replace(/\s{2,}/g, " ")
              .trim()}`
        );
      }
    },
    vue({
      features: {
        optionsAPI: false
      }
    })
  ],
  resolve: {
    alias: {
      "~shared": path.resolve(__dirname, "../../src/shared"),
      "~assets": path.resolve(__dirname, "../../src/assets")
    }
  },
  define: {
    SPOTLIGHT_GIT_COMMIT_HASH: JSON.stringify(gitCommitHash),
    SPOTLIGHT_GIT_BRANCH: JSON.stringify(gitBranch)
  }
});
