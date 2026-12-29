# Integrations And Operations

## External Runtime Dependencies

The app integrates with three main categories of external systems:

1. OpenCode server APIs
2. Expo / native device capabilities
3. local build, CI, and release tooling

## OpenCode Server Integration

### Connection Model

Server connectivity is based on:

- base server URL
- optional basic auth username/password
- optional project directory scoping per client instance

The base server URL may include a path prefix when OpenCode is exposed behind a reverse proxy, for example `https://host.example/api`.

Default server URL:

- `EXPO_PUBLIC_E2E_SERVER_URL`
- or `expoConfig.extra.e2eServerUrl`
- or fallback `http://127.0.0.1:4096`

### Authentication

If a password is present, the app sends:

- username defaulting to `opencode` if blank
- HTTP Basic auth header

Provider-specific auth is separate from server auth and is configured through OpenCode provider endpoints.

PTY WebSockets use a short-lived server-issued connect ticket in the query string. Their URL preserves any configured API path prefix, switches `http`/`https` to `ws`/`wss`, and includes the active project directory; Basic credentials are not embedded in the WebSocket URL.

### Failure Model

Current request failures are surfaced mainly as:

- connection error status and message
- snackbar errors in Chat
- dialog errors during provider configuration
- voice feedback errors

For connection failures caused by pointing at a web UI root instead of the OpenCode API base URL, the connection message should explicitly suggest using an API-prefixed URL such as `/api`. Web-UI responses (`text/html` or the SDK's "not supported by this version" error), 404s, and JSON parse failures all map to a message that names the address and the suggested API base.

The suggestion must never append `/api` to a URL that already ends in `/api`; when the configured URL is already an API base, the message instead reminds the user that the app supports OpenCode 1.x and 2.x servers and to verify the API base URL.

Before each connect attempt the app probes the server contract. A V2 server is spoken through the `@opencode/client` adapter; a V1 server keeps the existing SDK path. A 1.x `/global/health` version always wins over `/api` probes, since newer 1.x servers expose partial `/api` compatibility routes. If discovery under the detected contract fails with a contract-mismatch error, connect retries the other contract before surfacing an error.

The implementation favors user-facing recovery over deep error taxonomy.

## Optional Observability Backend

Local diagnostics need no external service. Remote telemetry is configured at
build time through the Grafana Cloud OTLP gateway or any OTLP-compatible
endpoint:

- `EXPO_PUBLIC_GRAFANA_OTLP_ENDPOINT` (for example
  `https://otlp-gateway-<region>.grafana.net/otlp`)
- `EXPO_PUBLIC_GRAFANA_OTLP_INSTANCE_ID`
- `EXPO_PUBLIC_GRAFANA_OTLP_TOKEN` (write-only, least-privilege)
- `EXPO_PUBLIC_OBSERVABILITY_ENVIRONMENT`

These `EXPO_PUBLIC_*` values are bundled and extractable. Use a write-only token
scoped to traces/logs/metrics writes, rotate it, and never put a read token or a
personal Grafana credential in the app. A build without all three OTLP values
constructs no exporter and hides remote controls. FOSS builds always disable
remote export. See [observability](../architecture/observability.md).

GitHub Actions supplies these values at release build time:

| GitHub setting | Kind | Purpose |
| --- | --- | --- |
| `GRAFANA_OTLP_ENDPOINT` | repository variable | OTLP gateway base URL |
| `GRAFANA_OTLP_INSTANCE_ID` | repository variable | Grafana Cloud instance ID |
| `OBSERVABILITY_ENVIRONMENT` | repository variable | environment/resource label; defaults to `production` |
| `GRAFANA_OTLP_TOKEN` | repository secret | write-only OTLP access token |

`release.yml` fails the release verification when any required value is missing.
The Android and iOS build steps map them to the `EXPO_PUBLIC_GRAFANA_OTLP_*`
names consumed by the app. The FOSS job and CI/E2E jobs deliberately do not
receive the token: FOSS disables remote export, and E2E must never contact
Grafana. Keep the token write-only, rotate it, and never add read scopes. It is
bundled into the non-FOSS app and is therefore extractable, which is why it must
be treated as a limited-purpose public client credential rather than a server
secret.

The release pipeline does not upload Hermes/JavaScript source maps to Grafana;
remote stacks may be minified. Local diagnostic exports retain sanitized stacks
for issue attachments. No Sentry DSN, sponsorship or backend server is required.

## Expo / Native Integrations

Expo SDK 58 and the [library decisions](library-extraction.md) define the
supported dependency baseline. Prefer existing platform interfaces, official
Expo APIs, then maintained packages; retain a local module only for a documented
missing capability. Native SDK calls stay out of generic UI. See the
[agent setup and diagnostics](development.md#optional-local-agent-tooling).

### Native maintenance decisions

| Area | Decision | Ownership and reason |
| --- | --- | --- |
| Expo / RN and SDK-managed packages | Update together to SDK 58's supported mapping | `package.json` / lockfile; unrelated OpenCode SDKs, tests and app libraries retain their locked versions |
| Local store-update module | Replace / remove | `shared/platform/android-app-updates.ts` / `shared/platform/app-updates.ts`; maintained Play bridge with flexible-first, urgent-immediate override, and upstream deferred install through `autoComplete: false`/`completeUpdate()`; official Expo Application replaces custom iOS eligibility code |
| Update completion UI | Remove | `features/updates/`; Play owns immediate consent and background flexible download; the app owns only the explicit restart toast; iOS retains intentional external listing navigation |
| Foreground activity service | Keep | `modules/opencode-activity/`; ongoing notification and Headless JS cannot be replaced by opportunistic Expo background tasks |
| Per-connection custom CA | Add | `modules/opencode-tls/` + `shared/platform/tls-trust.ts`; Android host-aware OkHttp trust and iOS `NSURLProtocol`/`SRSecurityPolicy`; OpenCode 1 and Cloud Link keep system trust ([ADR 0021](../adr/0021-per-connection-custom-ca.md)) |
| Speech recognition | Keep / SDK upgrade | `expo-speech-recognition` 58; existing permissions, recovery, vendor/on-device fallback and microphone owner |
| Offline wake word and TTS | Keep | Sherpa 3.1.0 with the KWS decode fix; fixed-voice Pocket English, explicit model downloads, public TTS API, guarded draining and idle cleanup. See [ADR 0048](../adr/0048-system-and-local-wake-detection.md) and [ADR 0078](../adr/0078-sherpa-3-1-and-fixed-voice-pocket-tts.md). |
| Local classifier | Keep / lazy load | `llama.rn` exactly 0.13.1 with matching engine prebuilts, the upstream iOS binding fix and a prebuilt-flag patch; no engine source build; AI loads only a requested downloaded model |
| Sharing | Keep / standardize patch delivery | Official Expo Sharing; replace the bespoke source-rewriting script with a pinned patch; retain bounded copies, text and URI safety |
| Deep links / quick actions | Keep | Expo Router, Expo Linking and existing quick-action package; preserve route trust validation and non-secret payloads |
| Android widgets | Keep | Existing widget package and receiver/task identities; replacing the renderer has no established behavior parity |
| Notifications | Keep / SDK upgrade | Official Expo notification/background/task modules; retain FOSS transformations and permission behavior |
| Keyboard / gestures | Keep / remove unused hook | React Native KeyboardAvoidingView, native modal hosts and current gesture stack; remove `use-keyboard-height.ts` with no callers |
| Build properties / scene defaults | Replace / remove | Official build-properties options and SDK template defaults replace cleartext, optimized R8, old AGP opt-in and iOS scene glue |
| Android content capture | Keep exact timing | `config/plugins/android.cjs` changes MainActivity immediately after `super.onCreate(null)`; Activity listener timing differs |
| Remaining config plugins | Keep narrowly scoped | Android memory and Llama prebuilt mode, Material pin, ML Kit orientation and Sharing resource keep asset; iOS Personal Team push-entitlement opt-out has no equivalent app configuration |
| File writes and crash recording | Use current API contracts | Await normal async writes/digests; only the synchronous fatal crash recorder uses `writeSync()` |
| Agent tooling | Optional developer integration | Official external skills and dev-only MCP; existing local diagnostics remain authoritative and CI stays unchanged |

Patch versions, required behavior and upstream removal conditions live in the
[patch inventory](library-extraction.md#remaining-dependency-patches). Native
acceptance is defined by the [production matrix](validation/strategy.md#coordinated-native-dependency-acceptance).

### Expo Router

Used for app navigation and typed route structure.

### Source-owned UI

Used for most UI components and themed surfaces.

### AsyncStorage

Used for persistence of user settings and lightweight workflow continuity state.
On Android the SQLite-backed store defaults to a 6MB cap; the config plugin sets
`AsyncStorage_db_size_in_MB=64`. The transcript cache [evicts old snapshots](../architecture/network-resilience.md#cached-read-path) to keep room for profiles and preferences.

### Localization

`expo-localization` detects the device/app locale for the i18n runtime. `i18next` / `react-i18next` provide the runtime, English is bundled as the source and fallback language, and translations are organized by feature namespace under `shared/i18n/locales/`. `shared/i18n/resources.ts` is generated from those folders with `npm run gen:i18n` (`test:i18n` verifies it is current). Shipped locales: English (source), Arabic, Hebrew, Russian, Spanish, Hindi, German, French, Simplified Chinese, Portuguese, and Japanese. Arabic and Hebrew drive right-to-left layout and Expo Router direction from the resolved in-app language. Native RTL is enabled through the `expo-localization` plugin, while web also receives the active `lang` and `dir` on its document root. The `supportedLocales` plugin option exposes the shipped languages to iOS and Android. The active in-app language is a normal persisted preference (stored with chat preferences); an unset preference follows the OS locale. See [ADR 0028](../adr/0028-runtime-rtl-from-interface-language.md), `docs/architecture/state-and-data.md`, and `docs/architecture/overview.md`.

### Notifications

`expo-notifications`, `expo-background-task`, and `expo-task-manager` are used together for:

- local task-complete notifications with finished/failed copy and a non-secret
  route payload that reopens the owning session
- Android notification channel configuration (silent `task-finished-silent` and
  default-importance `task-attention`)
- locally observed, deduped needs-input notifications when a tracked task blocks
  on a permission or question while the app is not foregrounded
- optional periodic background session-completion checks on supported native builds
- Android server-wide activity notifications through a local Expo module and
  `dataSync` foreground service; its Headless JS keepalive preserves provider
  SSE/polling while work is active, without FCM or an additional npm dependency

Important current rule:

- background monitoring is considered unsupported on web and unsupported in Expo Go (`Constants.appOwnership === 'expo'`)
- live activity stops at idle, dismissal, scope changes, service timeout, or
  process termination; periodic completion monitoring remains the fallback
- iOS background delivery is best effort only: a suspended app can only be woken
  opportunistically, so completion notifications arrive when the app next runs or
  the system schedules the background task, never on a fixed schedule

### Quick Actions

`expo-quick-actions` publishes dynamic launcher/home-screen quick actions on iOS
and Android: New chat plus up to three running/recent sessions. The package is
dynamic-only here — no config plugin, no static shortcuts — so nothing is added
to `Info.plist` or `shortcuts.xml`, and installation on existing devices only
gains items after the first app launch. `shared/platform/quick-actions.ts` owns the bridge
and no-ops on web/Expo Go/E2E; publishing is debounced and foreground-only
because Android throttles dynamic shortcut updates in the background. Session
items carry only the non-secret `{ sessionId, projectPath, connectionScope }`
payload and route through `features/sessions/ui/session-link-screen.tsx`.

### Android Home Widgets

`react-native-android-widget` (MIT, pure Android) provides four resizable 4×3
widgets: Latest replies (`SessionWidget`, retaining existing placements), Awaiting
actions (`AttentionWidget`), current-chat Plan progress (`PlanWidget`), and
Mission Control (`MissionControlWidget`). There
is no automatic update period. Provider-owned service reads and the existing SSE
plus polling runtime update bounded snapshots; notification permission is not
required. Headless add/resize/reboot handlers only read and render stored data.
Each surface keeps its last successful observation time on failures and displays
an absolute timestamp. Suspended/terminated apps leave dated snapshots.

Show widget previews defaults on in Android General Settings. Disabling it strips
reply/request excerpts and step content from storage and repaints all instances.
Titles/counts/status remain. Snapshot writes are ordered before repaint and reject
stale connection results. The existing two R8 WorkManager keep rules remain.
Gallery labels/descriptions are English because the plugin emits non-translatable
resources; widget contents support every shipped language. iOS remains
[deferred](../product/parity/ios-widget.md).

### Voice Output

`expo-speech` is used for TTS.

Behavioral details:

- speech playback strips markdown-like formatting into more speakable text
- voice ducking is implemented through `expo-audio` audio mode changes
- silent mode playback is enabled on iOS
- background audio is intended to remain active

### Voice Input

`expo-speech-recognition` is used for speech-to-text.

Behavioral details:

- on-device recognition can be required by preference
- interim results are enabled
- continuous listening is used for conversation mode except where platform behavior differs
- a start watchdog retries Android sessions that never report a native start with compatibility options (no custom audio source, punctuation, or on-device formatter) and then an available Google recognizer before surfacing the error
- user-friendly error messages are mapped from native error codes; a recognizer that never starts has a dedicated localized retry message

### Working Sound

The app synthesizes its own short looping WAV file at runtime and plays it with `expo-audio`.

Why it matters:

- there is no bundled audio asset dependency for working sound
- parity requires preserving the generated-loop behavior or an equivalent sound loop experience
- the provider starts the loop while prompt submission or any session is busy when the preference is enabled
- the loop is stopped during conversation listening/speaking and when no work is active

### Device Wake

Conversation mode also uses:

- `expo-keep-awake`

The app never overrides screen brightness, so the system brightness setting
always applies.

### Chat Attachment Pickers

On iOS, `ActionSheetIOS` offers Photo Library (`expo-image-picker`, images only,
multiple selection) or Choose Files (`expo-document-picker`). Android and web
continue using `expo-document-picker` directly.

The photo library picker uses the system one-shot selection UI and does not
request full photo-library access. `NSPhotoLibraryUsageDescription` remains
configured in `app.config.ts`; picker plugin permission descriptions preserve
the existing camera and microphone use for QR scanning and voice input.

Current behavior:

- multiple files supported in Files and multiple images supported in Photo Library
- Files selections are copied to the cache directory
- duplicate attachment URIs filtered out client-side
- the selected model must advertise attachment support
- local selections larger than 10 MB are rejected before base64 conversion

### Share Receive (Inbound)

Android accepts single/multiple generic files (`*/*`) using `expo-sharing`.
`patches/expo-sharing+58.0.25.patch` preserves multi-item accompanying text
beside streams, the ten-item cap, the 10 MB read bound and the unreadable-item
marker. Upstream 58.0.25 supplies the unique cache destinations and single-item
text beside streams. The package is pinned and built from source so the
install-time patch reaches release artifacts. The
config plugin copies its owned resource-retention XML. Review every patch hunk
before upgrading Sharing. Native
resolution failures produce skipped items instead of fabricated readable files.
JS normalizes `file:/` to `file:///`, preserves encoding and applies the existing
URI allow-list, ten-item and 10 MB per-file limits. Resolved files are copied
into the app cache before the native receipt is cleared, so handoff to the
composer keeps a readable file; discard and expiry remove copies that never
reach a draft, and composer draft removal, discard or completed submission
releases handed-off copies once unreferenced.

The provider stages content in memory for ten minutes and owns receipt/destination
identity, confirmation and cancellation. Preview offers current chat, another
conversation on the active connection, or New chat. Add awaits provider session
resolution; the matching composer consumes once and retains existing draft
content. Errors keep the preview available. Nothing auto-submits. Web receives
no native payloads; the iOS Share Extension remains [deferred](../product/parity/ios-share.md).

### Platform Settings Deep Links

The Settings screen uses:

- `expo-linking`
- `expo-intent-launcher`
- `expo-web-browser`

These support app settings, notification settings, battery settings, and provider or remote-MCP OAuth browser flows. Code-based OAuth flows show an authorization-code input and call the corresponding callback.

## OpenCode Compatibility

The client is implemented against the current `@opencode-ai/sdk` 1.19.6 contract and uses generated SDK types rather than permissive legacy endpoint shims. It is latest-only support: older server shapes and removed endpoint forms are not compatibility targets.

## App Configuration

`app.config.ts` controls build-time app configuration.

Notable values:

- app variant controlled by `EXPO_APP_VARIANT`
- E2E mode controlled by `EXPO_PUBLIC_E2E_MODE=1`
- Android package name varies between production and development variants
- Expo Router, notifications, background task, speech recognition, and splash plugins are configured
- `expo-localization` is configured with `supportedLocales` for iOS and Android
- React compiler and typed routes are enabled in Expo experiments

## Environment / Variant Rules

### Production vs Development App Variant

- production app name: `OpenCode Mobile`
- development app name: `OpenCode Mobile Dev`
- Android package changes accordingly

### E2E Mode

When E2E mode is enabled:

- the root layout skips notification initialization
- the root layout skips voice audio bootstrap

This reduces nondeterministic side effects during automated flow tests.

## Operational Scripts

Important npm scripts from `package.json`:

- `npm run start`
- `npm run start:dev-client`
- `npm run web`
- `npm run android`
- `npm run ios`
- `npm run lint`
- `npm run typecheck`
- `npm run test:fake-server`
- `npm run test:fake-server:self`
- `npm run test:e2e:web`
- `npm run build:development:android`
- `npm run build:android`

Additional repo scripts support Android build automation.

## Android Build / Release Notes

The build scripts generate a native `android/` project and use its Gradle build path.

This means Android delivery is not purely managed Expo. The current implementation expects:

- local Gradle-based Android builds
- GitHub Actions Android build workflows
- signing secrets for release builds

Release signing credentials (`ANDROID_KEYSTORE_*`) are injected through a
temporary `android/gradle.properties` for the duration of the Gradle
invocation rather than passed as `-P` arguments, so the passwords never appear
in the process list or in the command echoed by
`scripts/build-android-release.mjs` on failure. The generated file is restored
when the build exits. `keytool` reads the store password via `-storepass:env`,
keeping it off its command line too.

Production Android prebuilds use `expo-build-properties` to enable release
minification and resource shrinking. The plugin is omitted for the development
app variant; Android debug builds keep their normal unminified configuration.
The SDK 58 template already selects the optimized default R8 rules. The generated `android/`
directory is ignored, so `app.config.ts` remains the source of truth.

SDK 58/RN 0.88 uses AGP 9 and the optimized ProGuard preset. The old preset
rewrite and optimized-resource-shrinking opt-in are removed. Minification and
resource shrinking remain explicit through expo-build-properties, as do known
reflection/JNI/WorkManager keep rules. Cleartext self-hosted HTTP access uses the
supported usesCleartextTraffic option in every Android variant.

Two more Play findings are handled in `app.config.ts`:

- The app is orientation-unrestricted (`orientation: 'default'`) so Android 16
  stops ignoring the old portrait lock on large screens. The ML Kit
  barcode-scanner delegate activity that `expo-camera` pulls in is overridden to
  `unspecified` for the same reason (release/FOSS variants without `expo-camera`
  skip this).
- React Native's own `StatusBarModule`/`WindowUtilKt` still reference the
  Android 15-deprecated `setStatusBarColor`/`setNavigationBarColor` APIs, so the
  edge-to-edge warning cannot be fully cleared until RN removes them
  (upstream `facebook/react-native#48256`). The Material origins are fixed by
  pinning `com.google.android.material:material:1.14.0` over Expo's 1.13.0.

Production config adds custom keep rules for Expo's Pika record introspection
runtime and classes loaded reflectively, including `RNHeadlessAppLoader`. These
rules retain Expo record converters, targeting SDK 58's `io.github.expo.pika`
namespace. No keep rules target the app's own namespace. The generated React Native
template includes its Reanimated rules; native dependencies also contribute
consumer rules for Expo task/notification modules, React Native, Worklets, and
Glide image loading.

AGP 9's strict R8 mode does not implicitly retain constructors for a class-only
keep rule. Room 2.6.1's consumer rule preserves `WorkDatabase_Impl` but loses its
reflectively invoked public zero-argument constructor. `app.config.ts` explicitly
keeps that constructor so WorkManager's startup provider can initialize before
React Native. Release artifact checks cover this exact member; see the
[Android release artifact check](validation/strategy.md#android-release-artifact-check).

### Release ABI And 16 KB Page Size

Every Android release artifact is `arm64-v8a` only: Play APK/AAB, FOSS APK and
local release builds. `armeabi-v7a`, `x86` and `x86_64` are removed from release
configurations. This is an intentional product decision; 32-bit-only Android
devices are unsupported. Development builds are not release artifacts and may
retain the Expo template ABIs for local emulator use. A standalone emulator APK
is available through `npm run build:emulator:android`
([ADR 0071](../adr/0071-local-x86_64-emulator-builds.md)); it is debug-signed,
not verified by the release gate and never published.

`config/plugins/android.cjs` writes `reactNativeArchitectures=arm64-v8a` into the
generated release `android/gradle.properties`. `scripts/build-android-release.mjs`
asserts that property and also passes `-PreactNativeArchitectures=arm64-v8a`.
There is no `ANDROID_RELEASE_ABIS` override and no per-tag ABI branch.

`scripts/ci/verify-android-release.mjs` verifies that the APK and AAB contain
only ARM64 native libraries. It also checks 16 KB ELF `PT_LOAD` alignment for
every native library and runs `zipalign -c -P 16` on the APK. A prebuilt library
that fails alignment blocks the release and must be updated, patched or removed.

`app.config.ts` also raises the Gradle daemon JVM args (via `withGradleProperties`)
above the Expo template default of `-Xmx2048m -XX:MaxMetaspaceSize=512m`, which
was insufficient for `:app:packageReleaseBundle` and failed the release build
with `Java heap space`. The generated `android/` directory is ignored, so
`app.config.ts` remains the source of truth for both settings.

### Release Pipeline

`ci.yml` runs on `main` pushes and pull requests: static checks, Vitest and
architecture checks, fake-server validation, FOSS preparation, Storybook and
critical Playwright smoke flows. It never receives release signing secrets.

`release.yml` runs on a `v*` tag. It verifies the tag, version and build numbers,
requires the commit to belong to `main`, runs full validation once, builds
Android Play, FOSS and signed iOS in parallel, statically verifies the artifacts,
uploads to Google Play internal testing and TestFlight, and publishes the GitHub Release
after all mandatory jobs pass. Nothing is automatically promoted to a production
store track. Dependency installation and public Expo config resolution finish
before the verification step receives release secrets. TestFlight uploads
validate implicitly, so the pipeline does not run a separate
`altool --validate-app` round-trip.

GitHub Actions scopes caches per ref, so a release tag can only restore caches
written for `main`, never those of an earlier tag. `config/plugins/android.cjs`
therefore sets `org.gradle.caching=true`, and `android-cache.yml` runs twice a
week (plus manual dispatch) on `main` to rebuild the release Gradle tasks with
the generated debug keystore and keep that cache warm. The release and FOSS jobs
restore it read-only (`cache-read-only` in `setup-android-release`). Without the
warm workflow the build cache stays cold and every release recompiles Hermes,
React Native and the native modules.

Static verification cannot guarantee successful device startup. Play internal
testing and TestFlight are the real-device validation environments. There is no
emulator or self-hosted device job.

### Memory Profiling Targets

The chat loads up to 20 raw records on open or reconciliation and pages older
history in batches of up to 20 on demand. Loaded history is retained for the session so the first message stays
reachable. The persisted transcript cache remains tail-bounded. Provider caches
are pruned to the current/conversation sessions, non-idle sessions, and one spare
session; the active transcript still keeps its raw records and derived transcript
in memory. FlashList virtualizes rendered rows, but does not reduce those data
caches. The tab layout sets no unmount-on-blur policy, so include returning to
Chat after opening other tabs in device profiling.

Attachments are limited to 10 MB each, not in aggregate. Local files are read
and base64-encoded while a prompt is being prepared, and web picker data URLs
remain in composer state until send. Profile long transcripts, long streamed
replies, and several near-limit attachments on a low-memory Android device.
The terminal bounds pending output to 2 MiB and xterm scrollback to 10,000 lines
per opened PTY, disposing its sockets and timers on project changes or provider teardown;
the inspected paths show no clear listener/timer leak to fix without profiling
evidence.

Persisted Query catalogs contain only small session/project DTOs and statuses,
with a seven-day TTL. Their keys are per connection + project, and saved
connection profiles add one small metadata entry each, so profile several saved
servers with large project catalogs if storage growth becomes visible.

## Security / Data Handling Notes

### Locally Stored Sensitive Data

The app splits persisted connection data:

- server URL and username (and saved connection profile metadata such as the profile name and catalog/routing preferences) live in AsyncStorage
- the active connection password and each saved profile password live in Keychain/Keystore-backed SecureStore via `shared/storage/connection-password.ts` and `shared/storage/connection-profiles.ts`, never in AsyncStorage
- legacy plaintext `settings.password` is migrated to SecureStore and stripped during hydration
- `opencode-mobile.widget-snapshot` stores bounded routing data, counts/status, timestamps and enabled reply/request/plan excerpts. Authentication credentials, raw request metadata and tool output are excluded; disable Show widget previews to remove excerpts.

Operational implication:

- server-derived persisted state (session/project Query catalogs, favorites, pending notifications) is scoped by the password-free connection scope from `shared/contracts/connection-scope.ts`, so credentials never appear in those keys or DTOs
- a rewrite must keep the credential split when adding new persisted fields

### Notification Tracking Storage

Pending notification sessions store only a non-secret connection reference —
`serverUrl`, `username`, and `connectionScope` — in AsyncStorage so background
checks can authenticate. Records are keyed by connection scope + session ID, and
the background monitor resolves the password for the record's own connection
(saved profile first, then the active connection if it matches). A pending
record is never deleted just because another connection is active.

### Local Config Files

Repo documentation already notes that `.env` and `config.json` are intentionally gitignored because they may contain secrets.

## Platform Support Notes

### Web

Current limitations / differences:

- notifications are effectively unsupported
- background monitoring is unsupported
- root bootstrap skips native notification/voice initialization paths

### Android

Android has the richest current support for:

- notifications
- notification settings deep links
- battery optimization guidance
- development and release build pipelines
- launcher quick actions and the four Android home widgets

### iOS

iOS is supported by Expo/React Native setup, but some operational tooling in the repo is Android-focused. Voice and TTS behavior are still explicitly supported. Launcher quick actions are supported; home/Lock Screen widgets and Live Activities are deferred (see [iOS widget parity](../product/parity/ios-widget.md)).

### Session Deep Links

The app uses `opencodemobile://session/<id>?project=...` for its own session
links and `/session/<id>` on web. On native builds Android accepts
`opencode://session/<id>` through an intent filter scoped to the `session` host.
iOS registers `opencode` as an additional scheme. Expo Router rewrites shared
session links to the existing session route and drops other `opencode:` URLs.
The native registration requires a rebuild. See [ADR 0044](../adr/0044-shared-session-links.md).

## Operational Risks And Important Assumptions

### 1. Provider-Orchestrator Concentration

The provider is a single behavioral hub. Operational regressions often come from touching one file with many responsibilities.

### 2. Event Stream Reliability Is Not Assumed

The app is intentionally written to keep functioning if SSE disconnects or cannot connect.

### 3. Mobile File Attachments Must Be Marshaled

A reimplementation cannot send `file://` URIs directly to the server and expect parity.

### 4. Background Conversation Is Not Full Duplex Background Audio Capture

The app includes device and voice support, but continuous background microphone capture is not described as supported behavior.

### 5. Some UI Settings Modify Prompting, Not Local Logic

On OpenCode 1, `reasoning`, `responseScope`, and `includeNextActions` are implemented by generating system prompt instructions rather than by changing UI logic. On OpenCode 2, the Reasoning selector chooses one of the selected model's server-reported variants and sends it through the session model switch; `responseScope` and `includeNextActions` remain prompt instructions.

That distinction is important when validating parity.

The UI foundation and complex-form conventions are defined in [ADR 0013](../adr/0013-source-owned-ui-and-complex-forms.md) and the [design system](../design/design-system.md). Native renderers, Expo dependencies and FOSS module exclusions keep their existing contracts.

### OIDC custom-CA redirect check

The native delegate self-check verifies Expo redirect rejection for foreign hosts
and HTTPS-to-HTTP downgrades, while retaining the legacy follow policy. On macOS:

```bash
xcrun swiftc -swift-version 6 modules/opencode-tls/ios/CertificateParser.swift modules/opencode-tls/ios/TrustStore.swift modules/opencode-tls/ios/OpencodeTlsURLProtocol.swift modules/opencode-tls/ios/TlsSessionDelegate.swift tests/native/oidc-redirect.swift -o /tmp/oidc-native-redirect-check
/tmp/oidc-native-redirect-check
```

This checks native delegate behavior; it does not replace a real identity-provider
browser round trip or custom-CA device validation. See
[OIDC transport policy](../architecture/network-resilience.md#openid-connect-authorization).

### Android custom-CA tests

`modules/opencode-tls/android/src/test` covers origin-scoped anchors, system
trust fallback and anchor removal in the JVM. It needs the generated Android
project:

```bash
EXPO_APP_VARIANT=development npx expo prebuild -p android
cd android && EXPO_APP_VARIANT=development ./gradlew :opencode-tls:testDebugUnitTest
```

`modules/opencode-tls/android/src/androidTest` performs real TLS handshakes on a
connected device or emulator with the same OkHttp trust configuration Expo fetch
uses: it checks origin-scoped acceptance, cross-origin rejection, removal and
unchanged system trust. Run it with a device or emulator attached:

```bash
cd android && EXPO_APP_VARIANT=development ./gradlew :opencode-tls:connectedDebugAndroidTest
```

These exercise the trust store and client wiring, not the full app matrix.

Recorded app-flow check (2026-12-08, Android 10 / API 29 arm64 emulator,
development build `app.getopencode.dev` 1.0.190, CA absent from the device
trust store): at candidate `74f7962` the instrumented suite passed 2/2 and a
Manual profile over a private-CA HTTPS fixture (`adb reverse` to the fake
OpenCode 2 server, leaf signed by a test CA) reported "OpenCode 2 detected" and
connected once the CA was imported; removing the CA restored rejection with
"The server certificate is not trusted" and `certificate unknown` (alert 46) at
the fixture. At candidate `905c0eb7`, with that CA imported again and the
profile connected, a second Manual profile for `https://github.com` advanced
past the trust probe to its credentials step with no certificate error, and
the imported CA was still listed on the first profile afterward. SSE, terminal
WebSocket and background reads over that private CA are not yet part of this
record.
