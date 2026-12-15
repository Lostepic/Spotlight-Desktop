import { defineConfig } from "vite";

export default defineConfig({
  build: {
    outDir: ".vite/main",
    rolldownOptions: {
      external: ["bufferutil", "utf-8-validate"]
    }
  },
  define: {
    SPOTLIGHT_DISABLE_UPDATES: process.env.NODE_ENV === "development",
    // Squirrel.Windows release feed. Empty disables the updater until a release host exists.
    SPOTLIGHT_UPDATE_FEED_URL: JSON.stringify(process.env.SPOTLIGHT_UPDATE_FEED_URL ?? ""),
    SPOTLIGHT_REPOSITORY_URL: JSON.stringify("https://git.home.aaran.cloud/AaranCloud/spotlight-desktop")
  }
});
