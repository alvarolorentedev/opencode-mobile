# ADR 0057: Local x86_64 emulator builds

- Status: Proposed
- Date: 2026-11-28
- Deciders: maintainers
- Supersedes: —
- Related: [ADR 0019](0019-arm64-only-android-releases.md), [`scripts/build-android-emulator.mjs`](../../scripts/build-android-emulator.mjs), [`scripts/android-architectures.cjs`](../../scripts/android-architectures.cjs), [Development](../engineering/development.md), [Integrations and operations](../engineering/integrations-and-operations.md)

## Context

Android release artifacts are `arm64-v8a` only ([ADR 0019](0019-arm64-only-android-releases.md)); the
published APK and AAB contain no `x86_64` native libraries. Contributions are
often exercised on an Android emulator, which runs `x86_64` on Intel and AMD
hosts. Installing the published release APK there fails at startup because the
loader cannot find `libreactnative.so`.

The development client (`npm run build:development:android`) keeps the Expo
template ABIs, but it needs a running Metro server and a development build of
the JavaScript bundle. That makes it unsuitable for checks that need a
standalone install: first launch, offline start, an update path, or a native
module that is exercised without a packager.

ADR 0019 already allows development builds to keep emulator ABIs; what is
missing is a supported, documented way to produce one without a packager.

## Decision

Add a local, development-only Android build:

- `npm run build:emulator:android` runs `scripts/build-android-emulator.mjs`.
  It prebuilds the production variant (embedded JavaScript bundle, no Metro
  server) and assembles a release-mode APK signed with the generated debug
  keystore.
- The ABI defaults to the host architecture: `x86_64` on Intel and AMD,
  `arm64-v8a` on Apple Silicon. `OPENCODE_ANDROID_ARCHITECTURES` accepts a
  comma-separated list for a multi-ABI local APK.
- The script replaces the config plugin's `reactNativeArchitectures` value in
  the generated `android/gradle.properties`, passes
  `-PreactNativeArchitectures`, and fails when the produced APK does not
  contain `lib/<abi>/libreactnative.so` for every requested ABI.
- The APK is written to `output/emulator/`, which is not tracked.

Release artifacts, release verification and release CI are unchanged: the
Google Play APK/AAB and the FOSS APK remain `arm64-v8a` only, and no CI job
builds or publishes the emulator APK. [ADR 0019](0019-arm64-only-android-releases.md) continues to govern
releases.

## Consequences

- Contributors can exercise device startup, permission and VPN flows, and native
  modules on an emulator without a Metro server.
- The emulator APK is not release-equivalent: it is debug-signed and outside the
  release verification gate (signing identity, 16 KB page-size alignment,
  R8/ProGuard and FOSS exclusion checks). It must never be distributed.
- Linux build hosts need the ICU development headers for Hermes
  (`libicu-dev` on Debian and Ubuntu); this was already an implicit
  requirement of any local release build and is now documented.
- Keeping the emulator path out of CI preserves the deterministic release
  checks and runner cost described in ADR 0019.

## Alternatives considered

- **Publish a universal `arm64-v8a` + `x86_64` release APK:** rejected in
  ADR 0019 for build time and artifact size, and emulator-only consumers do not
  justify a second shipped ABI.
- **Use the development client with Metro:** rejected because standalone
  startup, offline start and update paths cannot be tested against a packager
  URL.
- **Run an `arm64-v8a` emulator image on Intel and AMD hosts:** rejected
  because it runs unaccelerated and is impractical; Apple Silicon hosts can
  already install the release APK.
- **Add an emulator job to CI:** rejected for now to keep release validation
  deterministic and avoid emulator infrastructure; a local command covers the
  contributor need.

## Follow-up

- [x] Add the build script and the ABI helper.
- [x] Document the command and the host requirements.
- [x] Unit-test ABI parsing and validation.
- [ ] Revisit if CI ever gains a dedicated emulator job.
