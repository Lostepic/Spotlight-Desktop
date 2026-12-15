# Contributing

Thanks for helping with Spotlight Desktop, an independent desktop client for Spotify (not affiliated with or endorsed by Spotify). It is free software under GPL-3.0-only and builds on [YTM Desktop](https://github.com/ytmdesktop/ytmdesktop).

Please read the [code of conduct](CODE_OF_CONDUCT.md). Security problems go to the private route in [SECURITY.md](SECURITY.md), not a public issue. Start with [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) if you are chasing a user-facing problem.

## Set up

Use Node.js 24.22 or newer with Corepack. [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) explains running, packaging, Widevine and the Windows checks; [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/UI.md](docs/UI.md) explain how the app and its interface fit together. Read the architecture notes before changing playback, IPC or settings.

```sh
corepack enable
yarn install --immutable
yarn start
```

## Before you open a pull request

- `yarn check` (types, lint, formatting) and `yarn test:unit` pass. Packaging, built renderers or installer changes also need `yarn package` and `yarn test:built`; see DEVELOPMENT.md for the Windows checks.
- Change one thing per pull request, add or update a test where there is one to add, and update the docs and changelog when behaviour changes.
- UI changes: run the screenshot harness (`node tests/ui-shots.cjs --filter <screen>`) and keep its layout checker clean. Use the sample name "Alex" in screenshots, never real names or accounts.
- Fill in the pull request template.

## Hard rules

These keep the project legal, safe and independent. Pull requests that break them are closed.

- No librespot or other unofficial playback libraries; no downloading, decrypting, recording or capturing of streams; no DRM circumvention.
- No blocking, muting or skipping of Spotify's ads.
- Do not patch or modify Spotify's SDK frame or scripts.
- The product name never contains "Spotify". Descriptions may say "for Spotify" and must say the project is not affiliated.
- Never log, display or export tokens, secrets or the Client ID. Keep the sandbox, context isolation, IPC sender checks and the operating system's secure storage for secrets.
- Privacy first: nothing leaves the computer unless the user turned that feature on. Lyrics stay opt-in.
- Keep the GPL credit to YTM Desktop and its contributors.

## Reporting bugs and ideas

Use the issue templates. For bugs, attach **Settings → About → Export diagnostics** and never post tokens or your Client ID.
