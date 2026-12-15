import type { ForgeConfig } from "@electron-forge/shared-types";
import { MakerSquirrel } from "@electron-forge/maker-squirrel";
import { MakerZIP } from "@electron-forge/maker-zip";
import { MakerDeb } from "@electron-forge/maker-deb";
import { MakerRpm } from "@electron-forge/maker-rpm";
import { VitePlugin } from "@electron-forge/plugin-vite";
import { FusesPlugin } from "@electron-forge/plugin-fuses";
import { FuseV1Options, FuseVersion } from "@electron/fuses";
import { execFileSync } from "node:child_process";

// There is probably a better way to do this, such as fetching it directly from forge
let makerArch = null;
for (let i = 0; i < process.argv.length; i++) {
  const arg = process.argv[i];
  if (arg === "--arch") {
    makerArch = process.argv[i + 1];
  }
}

// Optional Windows code signing. Set these only when a certificate exists,
// so local and unsigned builds are unaffected.
const windowsCertificate = process.env.WINDOWS_CERTIFICATE_FILE
  ? {
      certificateFile: process.env.WINDOWS_CERTIFICATE_FILE,
      certificatePassword: process.env.WINDOWS_CERTIFICATE_PASSWORD
    }
  : undefined;

// Optional Widevine VMP signing with castlabs EVS (https://github.com/castlabs/electron-releases/wiki/EVS).
// Development builds play with the castlabs development VMP signature. Distributed builds should be
// production-signed: set SPOTLIGHT_EVS_SIGN=1 after `python3 -m pip install --upgrade castlabs-evs`
// and `python3 -m castlabs_evs.account reauth`. Windows signing must happen after code signing,
// so this runs in postPackage, before the makers. macOS must be VMP-signed before code signing (not handled here).
const evsSigningEnabled = process.env.SPOTLIGHT_EVS_SIGN === "1";
function evsSign(outputPath: string): void {
  const python = process.env.SPOTLIGHT_EVS_PYTHON || (process.platform === "win32" ? "python" : "python3");
  console.log(`[evs] VMP signing ${outputPath}`);
  execFileSync(python, ["-m", "castlabs_evs.vmp", "sign-pkg", outputPath], { stdio: "inherit" });
}

// electron-winstaller forwards additionalFiles to the NuGet template as metadata.
const windowsInstaller = {
  // Squirrel needs a URL for the package icon. Replace once a release host serves the icon.
  iconUrl: "https://git.aaran.cloud/aaran/Spotlight-Desktop/raw/branch/main/src/assets/icons/spotlight.ico",
  additionalFiles: ["LICENSES.chromium.html", "version"].map(src => ({ src, target: `lib\\net45\\${src}` })),
  ...windowsCertificate
};

const config: ForgeConfig = {
  packagerConfig: {
    executableName: "spotlight-desktop",
    appBundleId: "cloud.aaran.spotlight-desktop",
    icon: "./src/assets/icons/spotlight",
    extraResource: [
      "./LICENSE",
      "./src/assets/icons/spotlight.ico",
      "./src/assets/icons/trayTemplate.png",
      "./src/assets/icons/trayTemplate@2x.png",
      "./src/assets/icons/spotlight.png",
      "./src/assets/icons/spotlight_white.png",
      "./src/assets/icons/spotlight_black.png",

      "./src/assets/icons/controls/pause-button.png",
      "./src/assets/icons/controls/play-button.png",
      "./src/assets/icons/controls/play-next-button.png",
      "./src/assets/icons/controls/play-previous-button.png"
    ],
    protocols: [
      {
        name: "Spotlight Desktop",
        schemes: ["spotlight"]
      }
    ],
    appCategoryType: "public.app-category.music",
    asar: true,
    // castlabs ECS (Widevine) builds are published on their own GitHub releases, not electron/electron.
    download: {
      mirrorOptions: { mirror: "https://github.com/castlabs/electron-releases/releases/download/" }
    },
    ...(windowsCertificate ? { windowsSign: windowsCertificate } : {})
  },
  rebuildConfig: {},
  hooks: {
    postPackage: async (_config, { outputPaths }) => {
      if (!evsSigningEnabled) return;
      for (const outputPath of outputPaths) evsSign(outputPath);
    }
  },
  makers: [
    new MakerSquirrel(windowsInstaller),
    new MakerZIP({}, ["darwin"]),
    new MakerRpm({
      options: {
        categories: ["AudioVideo", "Audio"],
        mimeType: ["x-scheme-handler/spotlight"],
        icon: "./src/assets/icons/spotlight.png"
      }
    }),
    new MakerDeb({
      options: {
        categories: ["AudioVideo", "Audio"],
        mimeType: ["x-scheme-handler/spotlight"],
        section: "sound",
        icon: "./src/assets/icons/spotlight.png"
      }
    })
  ],
  plugins: [
    new VitePlugin({
      build: [
        {
          entry: "src/main/index.ts",
          config: "config/vite/main.ts",
          target: "main"
        },
        // TODO: Utilize a single config for preload so we can share chunks if needed
        {
          entry: "src/renderer/windows/main/preload.ts",
          config: "config/vite/preload/main_window.ts",
          target: "preload"
        },
        {
          entry: "src/renderer/windows/settings/preload.ts",
          config: "config/vite/preload/settings_window.ts",
          target: "preload"
        },
        {
          entry: "src/renderer/windows/authorize-companion/preload.ts",
          config: "config/vite/preload/authorize_companion_window.ts",
          target: "preload"
        },
        {
          entry: "src/renderer/spotifyview/preload.ts",
          config: "config/vite/preload/spotifyview.ts",
          target: "preload"
        }
      ],
      renderer: [
        // Instead of opting for defining each window as a separate object we bundle them all together and have a more custom output to share chunks
        {
          name: "all_windows",
          config: "config/vite/renderer.ts"
        }
      ]
    }),
    new FusesPlugin({
      version: FuseVersion.V1,
      resetAdHocDarwinSignature: process.platform === "darwin" && makerArch == "arm64",
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true
    })
  ]
};

export default config;
