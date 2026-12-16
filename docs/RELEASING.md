# Releasing

Releases are built by GitHub Actions (`.github/workflows/release.yml`) for Windows (installer), macOS (Apple Silicon and Intel, zip) and Linux (deb and rpm). The workflow ends with a **draft** GitHub release, so nothing is published until you press Publish.

## One-time setup

Spotlight plays music through the Widevine DRM module, which only works in an Electron binary signed by castlabs. An unsigned build plays about 10 seconds of every song and then stops, so the workflow refuses to build without credentials.

1. Create a free account at [castlabs EVS](https://github.com/castlabs/electron-releases/wiki/EVS).
2. In the repository, open **Settings > Secrets and variables > Actions** and add two repository secrets:
   - `EVS_ACCOUNT_NAME`: your castlabs account name
   - `EVS_PASSWD`: your castlabs password

   These names are what `castlabs-evs` reads for non-interactive sign-in. If a build reports an EVS login error, check the current EVS documentation for the variable names.

## Cutting a release

1. Update `docs/CHANGELOG.md` and the version in `package.json`, and commit.
2. Check locally if you can: `yarn check`, `yarn test:unit`, `yarn package`, `yarn test:built`.
3. Tag and push: `git tag v0.5.0 && git push origin v0.5.0`.
4. Watch the **Release** workflow. When all three builds pass, open the draft release under **Releases**, test the installer on a clean PC, edit the notes, and publish.

Without the secrets, a tag push skips the builds with a note instead of failing. To test the pipeline without credentials, run the workflow by hand (**Actions > Release > Run workflow**) with *Build without Widevine signing* ticked. Those builds are for checking that packaging works, not for use.

## Known limits

- **Windows** installers are not Authenticode-signed, so SmartScreen shows a warning ("More info", then "Run anyway"). Setting `WINDOWS_CERTIFICATE_FILE` and `WINDOWS_CERTIFICATE_PASSWORD` in `forge.config.ts` is supported once you own a certificate.
- **macOS** builds are not code-signed or notarised, and Gatekeeper blocks them until the user right-clicks the app and chooses Open. Apple's rules also need the VMP signature applied before code signing. Neither is automated yet.
- **Auto-update** is not wired to GitHub releases yet. Settings > About links to the latest release for a manual download.
