# ADR 0077: SDK 58 dependency security and stability baseline

- Status: Accepted
- Date: 2026-12-27
- Deciders: maintainers
- Supersedes: —
- Related: [Dependency updates](../engineering/development.md#dependency-updates), [Library decisions](../engineering/library-extraction.md), [App updates](../product/app-updates.md), [Native integrations](../engineering/integrations-and-operations.md)

## Context

Expo SDK 58 remains the supported baseline; SDK 59 and prerelease packages are
out of scope. Upstream patch releases within SDK 58 fix native crashes, ANR
risks, memory ownership, text layout and background-task failures, and resolve
dependency advisories. Several local patches were pinned to older package
versions and the audit still carried transitive and optional-tooling findings.

Native inference and store-update packages also impose constraints that cannot
be solved by selecting a newer version number alone: llama.rn requires matching
upstream prebuilt engines, and `@siteed/sherpa-onnx.rn` 3.0 removes espeak-ng
support used by the existing Piper/Kokoro voice packs.

## Decision

Stay on Expo SDK 58 (`expo` 58.1.5, `react-native` 0.88.2, React 19.3.0) and use
SDK 58's `bundledNativeModules.json` as the compatibility baseline. Align Expo
modules, React Native tooling, native rendering/list/navigation/animation
libraries, runtime libraries and development tooling to the highest compatible
stable versions; do not adopt SDK 59 or prerelease packages.

Keep `llama.rn` at 0.13.1: verify and use its official Android/iOS prebuilt
release artifacts, remove the old iOS bridge patch now upstream, and retain only
a one-line build-flag patch that selects the matching prebuilts instead of the
stale source-build default. Keep `@siteed/sherpa-onnx.rn` at 1.3.1 with its
existing native ABI/TTS/wake-decode patch because no stable 1.3.2 exists and
3.0.0 breaks the existing voice packs.

Use `expo-in-app-updates` 0.14.0's upstream `autoComplete: false` and
`completeUpdate()` APIs instead of a local patch. Retain the Sharing, Live
Markdown (including optional `expensify-common` peer metadata) and React Native
patches, rebased to the selected versions. Resolve transitive advisories with
minimal compatible overrides: `adm-zip` 0.6.1, `cross-spawn` 7.1.2, `glob`
14.0.9 with `minimatch` 11.0.28, and `zod` 4.6.7. Remove obsolete overrides.
Keep `@expo/require-utils`'s TypeScript override for the TypeScript 6/npm
resolver constraint.

Do not force `react-native-svg`'s ESM-only `css-select`/`css-what`/`domutils`
majors outside its declared dependency range; document the residual advisory
until upstream updates its dependency. The minimum Node version is 22.15 because
OpenTelemetry 3.2 requires it.

## Consequences

Native builds must be regenerated and revalidated on Android (Play and FOSS),
iOS and store flows because many changes are native. The lockfile is the source
of truth for resolved versions and override results; `npm ci`, `expo install
--check`, static checks, browser E2E and native builds remain the gates. The
remaining react-native-svg advisory and the precise blockers for Sherpa and
other deliberately pinned dependencies are documented in
[Dependency updates](../engineering/development.md#dependency-updates) and
[Known gaps](../engineering/known-gaps.md).

## Alternatives considered

- **Adopt Expo SDK 59 or React Native 0.89:** rejected; out of scope and not
  covered by SDK 58's native matrix.
- **Keep older pinned patches:** rejected where upstream supplied the fix and
  verified prebuilt artifacts; retaining duplicate patches adds maintenance.
- **Upgrade Sherpa to 3.0.0:** rejected; removes espeak-ng required by existing
  voice packs and lacks the wake decode fix.
- **Compile llama.rn from source or downgrade `@opencode-ai/sdk`:** rejected;
  source builds violate the prebuilt-engine constraint and downgrading the
  protocol package would lose the current contract. A compatible transitive
  override resolves the advisory.
- **Force fixed `css-select`/`domutils` majors into `react-native-svg`:** rejected;
  they are ESM-only and outside the package's supported range.

## Follow-up

- [x] Update affected implementation docs and the patch/override inventory.
- [x] Add or update focused tests for the upgraded packages and adapter API.
- [x] Validate static checks, clean install, audit, Storybook, FOSS preparation and smoke E2E.
- [x] Complete the arm64 Android debug native build.
- [ ] Complete full browser E2E locally and production/FOSS Android, iOS and physical-device/store acceptance.
