# Development

Use Node.js 24.22 or newer and Corepack. The repository pins Yarn in `package.json`.

```sh
corepack enable
yarn install --immutable
yarn start
```

Run `yarn check` for TypeScript, lint, and formatting; `yarn test:unit` for app and integration logic; and `yarn test:ui` for the Small Display renderer test (needs a build). On headless Linux, run Electron tests with `xvfb-run --auto-servernum`.

Run `yarn package` to build the unpacked app and `yarn test:built` to verify compiled assets and sandboxed renderers. The shortcut `yarn release:check` runs the code checks, unit tests, packaging and built tests without publishing anything.

`yarn make --arch x64` builds Windows or Linux installers on the corresponding platform. On macOS, use `bash config/package-macos.sh arm64` or `bash config/package-macos.sh x64` to check the executable architecture, ad-hoc sign the app and archive it. Outputs go to `out/make`.

The [build workflow](../.github/workflows/build.yml) runs the code checks and unit tests. There is no publishing workflow and no update feed yet; installed builds only check for updates when built with `SPOTLIGHT_UPDATE_FEED_URL` set. Read [ARCHITECTURE.md](ARCHITECTURE.md) before changing playback, IPC or settings.

### Windows packaging checks

After `yarn make --arch x64`, run:

- `yarn test:windows-installer` (PowerShell 7): checks the feed's filename, size and hash, compares the files in the update package with the staged app, and checks the embedded feed and package without running Setup. Unsigned builds also have to match the locked Squirrel updater. For signed builds use `pwsh -File tests/windows-installer.ps1 -RequireSigning` to require the same valid signer on Setup and the app.
- `yarn test:windows-startup`: starts the unpacked app with a temporary profile and checks that both renderers load. It does not install the app or use the installed profile.

The Windows package keeps Electron's `LICENSE` and `LICENSES.chromium.html` beside the executable. The project's GPL text is in `resources/LICENSE`. These checks verify packaging and startup, not antivirus verdicts.

Two build-only adapters in `config/` handle older packaging APIs. `glob-compat` provides the callback interface for current glob matching. `installer-temp` uses Node 24's disposable directories in place of the deprecated cleanup dependency pulled in by `electron-winstaller` 5.4.4. Recheck these adapters when upgrading the makers.

### Widevine (castlabs Electron)

Spotify's Web Playback SDK (the built-in engine) plays Widevine-protected streams, so `electron` is the [castlabs Electron for Content Security](https://github.com/castlabs/electron-releases) build (`v45.5.0+wvcus`), installed from its git tag. The `+wvcus` builds include the Widevine component; the app waits for `components.whenReady()` before creating the engine window and logs each component's status (also in memory store key `widevineStatus`). `.yarnrc.yml` approves only that git repository.

- `yarn install` downloads the Electron binary on first use. If `node_modules/electron/dist` is missing, run `node node_modules/electron/install.js`.
- Development builds play content with the unsigned Widevine "development" VMP status. Spotify may refuse higher quality (or all playback) on unsigned builds. That's expected in development.
- Production builds must be VMP-signed with castlabs EVS (free account):

  ```sh
  python3 -m pip install --upgrade castlabs-evs
  python3 -m castlabs_evs.account signup   # once; later: python3 -m castlabs_evs.account reauth
  SPOTLIGHT_EVS_SIGN=1 yarn package
  ```

  The Forge `postPackage` hook runs `python -m castlabs_evs.vmp sign-pkg <output>` for each packaged app (override the interpreter with `SPOTLIGHT_EVS_PYTHON`). On Windows, EVS signing must happen after Authenticode signing; on macOS, VMP signing must happen before code signing, and `config/package-macos.sh` re-signs ad hoc, so production macOS signing needs a dedicated step.

Do not add librespot or any code that downloads, decrypts or records streams, circumvents DRM or blocks Spotify ads.

The Electron entry point in `src/main/index.ts` separates installer callbacks from normal startup in `src/main/application.ts`. Vue windows and preloads live in `src/renderer`, shared types in `src/shared`, and build configuration in `config/vite`.
