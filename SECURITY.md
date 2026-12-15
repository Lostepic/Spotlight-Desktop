# Security policy

Spotlight Desktop is an independent project and is not affiliated with or endorsed by Spotify.

## Reporting a vulnerability

Please report security problems privately, not in a public issue, pull request or discussion.

Use the repository's **private vulnerability reporting** (GitHub security advisories): open the repository's **Security** tab and choose **Report a vulnerability**. Include:

- the Spotlight Desktop version (Settings → About) and your operating system,
- what you found, the impact you expect and steps to reproduce it,
- a proof of concept if you have one.

Do not include real tokens, Client IDs or other people's data. The **Export diagnostics** button in Settings → About produces a redacted report if you need to attach logs.

You will get an acknowledgement as soon as the maintainer can respond; this is a small volunteer project, so please allow a few days. Fixes ship in the next release, and the changelog credits reporters who want to be named. Please give us reasonable time to release a fix before you publish details.

## Supported versions

Only the latest release is supported. Spotlight Desktop is still a development release (0.x).

## In scope

- Spotlight's Electron shell: renderer isolation (sandbox, context isolation, IPC sender checks), preloads, protocol handlers, the update path and the installer.
- The local companion server (`127.0.0.1:9873`): pairing, token handling, Host and Origin checks, rate limits.
- Storage of the Spotify sign-in and other secrets (kept with the operating system's secure storage), and anything that could leak tokens into logs, diagnostics or exports.
- The sign-in loopback receiver (`127.0.0.1:4381`) and the PKCE flow.

## Out of scope

- Vulnerabilities in Spotify's services, SDK or apps, or in Discord, Last.fm, ListenBrainz, LRCLIB or other third parties. Report those to their owners.
- Spotify's own limits (Premium requirement, 5-user development mode) and the behaviour of Spotify ads.
- Findings that need an already compromised computer or an attacker who can run code as the same user.
- Unsigned build warnings from Windows SmartScreen.
- Requests to block ads, bypass DRM or capture streams. The project will not add these.

## What Spotlight does to stay safe

Renderers run sandboxed with context isolation and no Node.js access; main-process IPC checks which window sent a message; tokens, secrets and the sign-in are encrypted with the operating system's secure storage and never shown again or written to logs; the companion server listens on the loopback address only and requires pairing and a token; lyrics lookups stay off until you turn them on. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
