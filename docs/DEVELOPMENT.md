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

Contributions follow [CONTRIBUTING.md](../CONTRIBUTING.md); security reports follow [SECURITY.md](../SECURITY.md).

### Continuous integration

The [build workflow](../.github/workflows/build.yml) has four jobs:

- **Quality checks** (Ubuntu): `yarn check` and `yarn test:unit` on every push to main and every pull request.
- **Dependency audit** (Ubuntu): `yarn npm audit --severity high`. It is advisory (`continue-on-error`), so a new advisory never blocks unrelated work; read its log and fix or pin the package when shipped code is affected.
- **Detect packaging changes**: decides whether the Windows job is needed. It runs for a manual run (`workflow_dispatch`) and for pull requests that touch `forge.config.ts`, `package.json`, `yarn.lock`, `config/`, `src/main/` or the Windows test scripts.
- **Windows package and startup** (`windows-latest`): `yarn package`, `yarn test:built` and `yarn test:windows-startup`. It does not make the installer or sign anything.

[Dependabot](../.github/dependabot.yml) opens weekly pull requests for npm packages and GitHub Actions. Electron is excluded: it is the castlabs build installed from a git tag, so update it by hand (and re-run the Widevine and packaging checks). There is no publishing workflow and no update feed yet; installed builds only check for updates when built with `SPOTLIGHT_UPDATE_FEED_URL` set. Read [ARCHITECTURE.md](ARCHITECTURE.md) before changing playback, IPC or settings.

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

### Code signing

Two signatures matter for a Windows release, and the order is fixed by `forge.config.ts`:

1. **Authenticode** (a code-signing certificate): set `WINDOWS_CERTIFICATE_FILE` and `WINDOWS_CERTIFICATE_PASSWORD` before packaging. The packager signs the app's binaries while packaging (`packagerConfig.windowsSign`), and the Squirrel maker uses the same certificate for the installer. Without a certificate nothing is signed and Windows SmartScreen warns about an unknown publisher; see [Troubleshooting](TROUBLESHOOTING.md#windows-smartscreen-warns-about-the-installer).
2. **Widevine VMP** (castlabs EVS): set `SPOTLIGHT_EVS_SIGN=1`. The `postPackage` hook runs after the packager has finished, so on Windows the VMP signature is applied after Authenticode, as EVS requires. It signs the packaged app before the makers build the installer.

Check the result rather than assuming it: after `yarn make`, run `pwsh -File tests/windows-installer.ps1 -RequireSigning` for the installer signature, and start the packaged app to confirm protected playback still works. The Squirrel maker signs the installer, and may sign binaries again while it builds the update package; if a VMP signature stops matching after `make`, VMP-sign after the maker step instead and keep the order Authenticode, then VMP. macOS is different: VMP signing must come before code signing, and `config/package-macos.sh` re-signs ad hoc, so production macOS signing needs its own step. Keep certificates and the castlabs account out of the repository; pass them through environment variables or CI secrets.

### Release runbook

1. Update `version` in `package.json`, the badge and status text in `README.md`, and add the release to `docs/CHANGELOG.md`.
2. `yarn release:check` (code checks, unit tests, package, built tests). On Windows also run `yarn make --arch x64`, `yarn test:windows-installer` and `yarn test:windows-startup`.
3. Build the release with the signing variables from the previous section, and check the Settings → About page of the packaged app, protected playback and sign-in on a clean profile.
4. If the build should auto-update, set `SPOTLIGHT_UPDATE_FEED_URL` for the build to a feed that hosts the `RELEASES` file and packages the maker produced. Without it, the build reports "Updates are managed manually".
5. Tag the release (`vX.Y.Z`) and publish the installer and release notes. Do not publish a build that was not checked.
