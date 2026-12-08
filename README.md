# OpenCode Mobile

<p align="center">
  <strong>Your OpenCode workflow, in your pocket.</strong>
</p>

<p align="center">
  Start tasks, check progress, review changes, use the terminal, speak follow-ups, and manage OpenCode workspaces from Android and iOS.
</p>

<p align="center">
  <a href="https://play.google.com/store/apps/details?id=app.getopencode">
    <img src="https://img.shields.io/badge/Get_it_on-Google_Play-4285F4?style=for-the-badge&logo=googleplay&logoColor=white" alt="Get it on Google Play">
  </a>
  <a href="https://testflight.apple.com/join/ddcE5Wzz">
    <img src="https://img.shields.io/badge/Join_iOS_Beta-TestFlight-0D96F6?style=for-the-badge&logo=apple&logoColor=white" alt="Join iOS TestFlight">
  </a>
  <a href="https://github.com/alvarolorentedev/opencode-mobile/releases/latest/download/opencode-mobile.apk">
    <img src="https://img.shields.io/badge/Download-APK-18A748?style=for-the-badge&logo=android&logoColor=white" alt="Download APK">
  </a>
</p>

<p align="center">
  <a href="https://getopencode.app/">Website</a> ·
  <a href="https://getopencode.app/docs/">Docs</a> ·
  <a href="https://getopencode.app/support/">Support</a>
</p>

---

## OpenCode, without being tied to your laptop

OpenCode Mobile is an independent, community-built mobile companion for [OpenCode](https://opencode.ai/).

It connects directly to individual OpenCode servers and can continue existing sessions. It gives you a focused mobile control surface for the moments when you need to check, guide, approve, or steer agent work away from your desk.

It is not trying to put a desktop IDE on a smaller screen.

It is designed around the things that actually matter on mobile.

  <video
     controls
     playsinline
     preload="none"
     min-height="720"
     src="https://github.com/user-attachments/assets/6da73ca0-d491-45c6-8aee-1f7e494cf602"
   />

## What you can do

- **Run sessions from your phone** — pick a project, worktree, agent, and model, then send, fork, or revert prompts.
- **Follow progress live** — reasoning, tool calls, shell output, patches, and todos, with notifications when you're needed.
- **Approve, review, and edit** — answer permission requests, inspect diffs, browse files, and open terminals.
- **Talk to it** — dictate prompts, read replies aloud, or use hands-free conversation mode.
- **Shape your setup** — providers, models, MCP servers, agents, commands, plugins, and visualizations like [Flowgraph](https://github.com/alvarolorentedev/opencode-flowgraph).
- **Manage and personalize** — multiple saved servers, projects, and sessions; themes, languages, text size, and widgets.

## Build your agentic coding workflow

OpenCode Mobile is part of an independent ecosystem of developer tools:

- **[Taskfeed](https://github.com/alvarolorentedev/opencode-taskfeed)** — turn GitHub issues into OpenCode agent jobs and reviewed draft PRs.
- **[Flowgraph](https://github.com/alvarolorentedev/opencode-flowgraph)** — define repeatable multi-agent workflows with review loops and human gates.
- **[CloudLink](https://opencodecloud.link/)** — share your locally running apps through HTTPS links. Optional subscription service.

Use these tools alongside your existing OpenCode setup; none is required to use the mobile app.

## How it works

Your code stays on the machine running OpenCode.

OpenCode Mobile connects to that server remotely:

```text
Your phone
    │
    │ LAN / VPN / HTTPS tunnel
    ▼
OpenCode server
    │
    ▼
Your workspace + models
```

A typical setup looks like this:

### 1. Pair your OpenCode 2 server

Pair from **OpenCode Desktop → Settings → Pairing → Show details**, or run:

```bash
opencode pair --url http://<ip-or-domain>:<port>
```

`--url` should point to an address your phone can reach — your local network, a VPN such as Tailscale, or an authenticated HTTPS tunnel. Use the port printed by `opencode service status`; OpenCode does not require a fixed port.

### 2. Connect from OpenCode Mobile

Scan the QR code with the app. Native pairing links are scanned, not pasted; if the camera is unavailable, add the server manually with its URL and password. The link expires after five minutes and works once; the connection lasts 30 days, so pair again when it expires. For detailed connection methods, multi-server limits, networking, authentication, and troubleshooting, see the [documentation](https://getopencode.app/docs/).

### 3. Connect an AI provider

Open **Settings → AI & providers → Add provider**, choose your provider,
select **API key** if multiple login methods are offered, paste the key, and
save. For OpenCode Go, choose **OpenCode Go** and paste the key from your
OpenCode console. You can then enable its models and select one in Chat.
Tap an already configured provider to reopen login or replace its key.

Provider keys are saved on the connected OpenCode server. On OpenCode 2,
the server's integration catalog determines which providers support API-key
or OAuth login; environment-only providers must be configured on the server.

## Install

### Android

Recommended:

[**Download from Google Play →**](https://play.google.com/store/apps/details?id=app.getopencode)

Or install the latest APK directly:

[**Download latest APK →**](https://github.com/alvarolorentedev/opencode-mobile/releases/latest/download/opencode-mobile.apk)

### iOS

OpenCode Mobile is currently available through TestFlight:

[**Join the iOS beta →**](https://testflight.apple.com/join/ddcE5Wzz)

For installation details and requirements, visit:

[**getopencode.app/download →**](https://getopencode.app/download/)

## Privacy and control

OpenCode Mobile is designed around self-hosted OpenCode environments.

- Your source code remains on your OpenCode host.
- The app connects to infrastructure you control.
- Server credentials are stored using secure device storage where appropriate.
- You choose how your OpenCode instance is exposed.
- No hosted OpenCode server is required.

For remote access, prefer authenticated HTTPS, a VPN, or a secure tunnel rather than exposing an unauthenticated OpenCode port directly to the internet.

## Community-built

OpenCode Mobile is not an official OpenCode product. It is not built by the
OpenCode team, is not endorsed by them, and is not affiliated with them in any
way.

It is an independent open-source project built for people who already use OpenCode and want to keep their agent workflows reachable when they step away from their desk.

OpenCode and its trademarks belong to their respective owners.

## Development

OpenCode Mobile is built with:

- React Native
- Expo
- TypeScript
- Expo Router
- `@opencode/client` for native OpenCode 2; `@opencode-ai/sdk` isolated to OpenCode 1 compatibility

For local development, architecture, testing, and release instructions:

[**Read the development guide →**](docs/engineering/development.md)

For the full documentation map, architecture, product behavior, design system,
and decisions:

[**Browse the documentation hub →**](docs/README.md)

Reusable UI primitives and shared controls are catalogued in Storybook:

```bash
npm run storybook
```

## Contributing

Contributions are welcome.

You can help by:

- opening bug reports
- proposing features
- improving documentation
- testing Android and iOS builds
- submitting pull requests
- helping reproduce compatibility issues with new OpenCode releases

Read the [contributing guide](CONTRIBUTING.md), [Code of Conduct](CODE_OF_CONDUCT.md),
[security policy](SECURITY.md), and [support guide](SUPPORT.md). Browse the
[issue tracker](https://github.com/alvarolorentedev/opencode-mobile/issues) or open a PR.

## ⭐ Star History

<a href="https://www.star-history.com/?repos=alvarolorentedev%2Fopencode-mobile&type=timeline&legend=top-left">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=alvarolorentedev/opencode-mobile&type=timeline&theme=dark&legend=top-left" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=alvarolorentedev/opencode-mobile&type=timeline&legend=top-left" />
   <img alt="Star History Chart" src="https://api.star-history.com/chart?repos=alvarolorentedev/opencode-mobile&type=timeline&legend=top-left" />
 </picture>
</a>

## ❤️ Support Us

OpenCode Mobile is free and open source.

If the project is useful to you, you can help support continued development, testing, releases, and infrastructure through:

- GitHub Sponsors
- Ko-fi
- PayPal
- Bitcoin
- Ethereum

[**Support Us →**](https://getopencode.app/support/)

<a href="https://github.com/alvarolorentedev/opencode-mobile/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=alvarolorentedev/opencode-mobile" />
</a>

Made with [contrib.rocks](https://contrib.rocks).

---

<p align="center">
  <strong>Take your next OpenCode session with you.</strong>
</p>

<p align="center">
  <a href="https://getopencode.app/">getopencode.app</a>
</p>
