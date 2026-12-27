# Known Gaps

Deliberately deferred work, with enough context to pick each item up safely.
These are known structural limits, not bugs. Fixing them changes shape rather
than behavior, so they should land one at a time with the usual validation.

Any change here that touches `tests/e2e/` or `tests/fake-opencode/` still
requires explicit human validation under `AGENTS.md`.

## Static release verification limit

Release artifacts are checked statically for signing, package identity, version,
ARM64-only ABI, native libraries, R8/ProGuard safety, the WorkManager constructor,
FOSS exclusions and 16 KB page-size alignment. These checks cannot prove that the
app starts, renders or initializes native modules on a device. Google Play
internal testing and TestFlight are the real-device validation environments.
There is no emulator, self-hosted device runner or paid device farm in CI.

## Session archive, move and notification limits

- Archived chats are fetched only from the archived view. A remote archive of a
  session that is already running or blocked keeps Mission Control visible and
  the background completion monitor uses a targeted `session.get`; the ordinary
  active library still hides it. No archived-catalog polling is added.
- Move is restricted to idle root sessions with a verified family, empty native
  inbox, no pending interactions and an empty retained draft. Running-session
  move scheduling remains deferred; background work is inspected from Mission
  Control and the chat instead of the move sheet.
- Background job owners are supervisable by job ID. Opening an archived owner
  reuses the existing archived/chat navigation when its directory is known; when
  it is not, the row remains stop/inspect-only. There is no new archived-job
  navigation path.
- A remote move of the open chat disables prompt submission and project-scoped
  interactions until the destination workspace is bound. The moved notice uses
  the existing workspace navigation; it does not auto-switch.
- Session mentions are model-visible `@session:<id>` text. The server does not
  inject the referenced transcript; the downstream agent can read it only when
  the optional session tools are available. Transcripts show the native token,
  not a live title chip.
- Selected-text quoting is deferred; only whole-message quoting is supported.
- Notification policies are local. There is no push relay, cross-device policy
  sync, or server-side per-session policy.

## Native push and live activities

Deferred by [ADR 0064](../adr/0064-native-push-and-live-activities-deferred.md).
`experimental.push.*` first appears in server 2.4.2 and requires a publicly
reachable phone callback plus device key registration; the official Android app
uses Firebase and a vendor relay that this project does not own. FOSS builds
cannot depend on Google services. Android keeps its well-known aggregate ongoing
notification, promoted-ongoing support and home widgets; iOS still has no widget
or Live Activity. Revisiting push needs an approved relay architecture, cost and
operational ownership, and a FOSS-compatible path.

## Remote crash reporting

Implemented for sanitized JavaScript errors and performance data through the
optional OTLP exporter in [observability](../architecture/observability.md).
Local recording, inspection and export work without an account. Remote telemetry
is unavailable without build credentials and in FOSS builds.

Remaining gaps:

- native hard crashes and ANRs are not captured because no native telemetry SDK
  is included; only the next-launch JS crash record is ingested
- remote Hermes/JavaScript stacks are not symbolicated by the OTLP path; use a
  local diagnostic export when detailed stacks are needed
- the bundled OTLP token must be write-only, least-privilege and rotated; any
  bundled credential can be extracted
- sending previously recorded local events after consent is deliberately
  impossible, so enabling remote reporting only affects new events

## Offline outbox and native 4G validation

The queued-prompt path is intentionally process-lifetime and scoped to its
connection/project workspace. It covers a drop during an active turn, survives
client rebuilds for the same workspace,
and prevents duplicate admission after a lost response. It does not send after
the app is killed, and it does not persist prepared attachment data URLs (the
composer draft remains the durable copy). A true persistent outbox would need
an attachment spool, encryption/at-rest policy, and an explicit send-on-reconnect
setting.

Web E2E covers injected 4G latency, offline→online queue recovery, and the
deterministic SSE/polling paths. Native behavior still needs physical-device
validation on real carrier 4G, Wi-Fi↔cellular handoff, long idle/NAT expiry,
Android data saver/background restrictions, and iOS background suspension.
Adding NetInfo and expo-image-manipulator also requires a native build/device
smoke test before release.

## Transcript merge micro-optimizations

Deferred while the transcript refresh policy was simplified
(single tail-merge, one 20-record initial window, no backward bridging). The remaining
render-cost machinery is intentionally untouched because it is not the source of
the stale/empty-transcript behavior and is harder to validate:

- `mergeSessionMessageWindow` / `prependSessionMessageHistory` keep record object
  references and use `JSON.stringify` equality so unchanged records skip the
  tokenization pass (`shared/presentation/format/window.ts`).
- `toTranscriptEntry` caches entries in a `WeakMap` keyed by record reference.
- `TranscriptList` re-asserts the FlashList tail across several frames
  (`TAIL_SETTLE_FRAMES`) and restores offset on focus/foreground.

Revisit only with render profiling evidence, and one mechanism at a time.
The transcript cache now measures inline media before serializing and drops an
over-budget record instead of re-stringifying the whole window; record equality
inside a live page merge still uses `JSON.stringify`.

## V2 non-message timeline records

Deferred. The fixed detailed transcript renders message, tool,
reasoning, patch, and shell activity, plus user-facing `synthetic` notices.
The V2 timeline also carries `idle`, `system`, `skill`, `agent-switched`,
`model-switched`, and `location-switched` records. They are fetched but not
rendered; most map to empty non-display records. A future non-message timeline
renderer would map them into transcript details (and would need to decide how
to present skill/system text). Internal synthetic prompt context (instruction
loads and mode reminders) also maps to an empty non-display record.

## Gateway headers on direct file reads and browser WebSockets

Per-connection custom headers cover probes, REST, SSE, terminal connect-token
requests and native terminal WebSocket upgrades, and values live in SecureStore.
Two direct paths remain outside that guarantee by design:

- **Attachment previews.** `shared/platform/attachments.ts` reads attachment
  `uri` values directly. A URI whose origin **and normalized mount path** stay
  inside the configured server goes through `createTrustedAttachmentTransport`
  (`fetchConnection` with `redirect: 'error'`), so gateway headers, OIDC refresh,
  custom CA trust and Cloud Link credentials apply again. Encoded separators,
  dot-segment traversal and prefix collisions are rejected before credentials
  are selected. Other HTTP(S) hosts and sibling paths use the credential-free
  transport; a trusted authentication failure is never retried without
  credentials. Non-image tiles still render remote URLs through `expo-image`,
  which has no credential path, so a protected image may show its failed state
  in a tile and succeed once opened in the preview.
- **WebSocket upgrades on web.** Browser `WebSocket` has no API for custom
  headers. The terminal still authenticates its ticket request over HTTP with
  the connection's headers; only the upgrade is header-free. Native builds send
  the full header set. Web is limited to the development/E2E harness and has no
  credential persistence, so this is not a production path.

Cloud Link profiles and `opencode pair` QR codes cannot carry custom headers;
the editor is manual-only. Supporting them would require a control-plane/QR
contract change, not app-side plumbing.

## V1 support policy

V1 is maintained only for the feature intersection with V2. V1-only surfaces
(sharing, archive/restore, title summarization, general config writes, persistent
MCP enablement, worktree reset, and LSP/formatter diagnostics) are intentionally
unsupported. Compatibility code stays behind `shared/protocol/opencode/compat/v1/` and the
provider service boundary; do not add new UI branches on `contract === 'v1'`.

Realtime timing and reconciliation helpers live under `runtime/realtime/`.
Keep the dual SSE/polling model and preserve its timing contract when editing
them.

## Conversation wake phrase limitations

The wake phrase is a submission gate over the existing OS recognizer, not a
dedicated wake-word engine. Consequences:

- the recognizer still streams while `armed`, so this does not reduce
  recognition cost, battery use or vendor audio traffic
- phrase detection accuracy follows the OS recognizer; contextual biasing, the
  configurable phrase, alternative-hypothesis matching and joined-token matching
  mitigate but do not eliminate homophone misses
- conversation mode stops when the app backgrounds, as it did before; the
  phrase is not an always-on background listener
- ambient speech that follows a correctly detected phrase is still treated as
  the command; confirmation (enabled by default) prevents it from being sent
  without review, but does not identify the speaker
- `wakePhraseRequired: false` removes the gate entirely: system recognition
  streams ambient speech to the OS vendor while conversation mode is foregrounded,
  and every recognized utterance becomes a confirmation candidate. Local mode
  skips KWS and starts command capture directly. Confirmation, endpointing and
  speaker verification (when enrolled) are the remaining safeguards.

## Workspace render-time state

- **Connect pairing changes step during render.**
  `features/cloud-link/ui/connect-pairing.tsx` derives `step` from provider state,
  then calls `setStep(4)` or `setStep(3)` directly in the render body (the
  guided pairing transitions). This can produce React warnings and an extra
  render pass, and it makes the transition harder to test. Derive the visible
  step from provider state plus a local override, or move the adjustment into
  an effect with an explicit guard.

## Extension management boundaries

Extensions are V2-only and edit server-side config files because the native API
has no durable config/plugin/skill/command mutation surface. Consequences:

- global and project config writes require the V2 shell API for safe global
  reads and atomic replacement; a server without it is read-only
- Windows servers are read-only until atomic replacement is verified there
- there is no config validation endpoint; local JSONC/shape checks are followed
  by a `config.get` reload check, but server-only normalization warnings are not
  visible to the client
- the file replace has no conditional-write API; the provider re-reads the
  target immediately before rename, but a small race remains
- plugin installs are asynchronous; a valid config entry can still fail to load
- file-backed commands and remote-catalog skills are intentionally read-only;
  built-in plugins, embedded skills, and built-in commands are omitted from the
  shared list because they are system-managed
- the V2 command list exposes no provenance, so built-in commands are matched by
  their upstream name/description pair; new built-ins need that set updated
- plugin command reports are detected by non-empty user metadata without the
  composer's `displayText` marker; a plugin that omits metadata or copies composer
  metadata still renders as a user message until the server exposes a notice flag
- the clean long-term fix is an upstream scoped config-write/validate endpoint
  and extension file CRUD; the current transaction and shell fallback should be
  removed once those exist

Deferred library replacements and extraction candidates are documented in
[library-extraction.md](./library-extraction.md).

## On-device voice limits

The optional local path uses pretrained sherpa-onnx KWS, speaker-embedding,
Silero VAD, and Moonshine tiny English command models. No model training is
involved, but the accuracy in heavy TV/child babble has not been benchmarked on
physical devices yet.

Known limits:

- KWS runs while conversation mode is armed; it does not transcribe the room,
  but it still owns the microphone and consumes battery. The command ASR is
  loaded while armed so the post-wake window is not delayed. With
  `wakePhraseRequired: false`, local mode skips KWS and opens command capture
  directly; that is more power-hungry and relies on confirmation.
- The bundled phrases are tokenized at install time and validated against the
  installed model's `tokens.txt`; arbitrary phrases are not supported without
  runtime BPE tokenization.
- Voice verification is an enrollment-time cosine threshold, not a production
  speaker-verification system. Enrollment now uses speech-only segments and
  rejects inconsistent clips, but the threshold may still need device-specific
  tuning. Re-enrollment is required after a major voice change.
- Target-speaker gating works on non-overlapping turns. Borderline matches get
  a split-half speaker-consistency check, which discards turns that look like
  they contain different voices. This is a heuristic, not source separation:
  simultaneous TV/child speech can still contaminate a turn and be dropped or
  transcribed imperfectly. A target-speaker extraction model would be needed for
  a stronger guarantee.
- Very short turns may be rejected before ASR because the speaker embedding is
  unreliable below roughly a third of a second. Confirmation capture deliberately
  skips the per-turn speaker check: the wake and command turns already passed it,
  and a short "yes" would otherwise be rejected.
- No-wake mode is foreground-only and relies on confirmation to prevent ambient
  speech from being sent. With system recognition, ambient speech may reach the
  vendor's recognizer; the settings warning makes that trade-off explicit.
- The command ASR defaults to English Moonshine; Whisper tiny multilingual is
  selectable and does not require training, but its short-command accuracy,
  latency, and auto-detect behavior are unbenchmarked. The wake phrase remains
  English because the KWS model is English.
- The wake-word model pack is roughly 152 MB and the native runtime is
  prebuilt; both need review for F-Droid packaging/licensing.
- Reply and confirmation readback use the selected playback engine. The system
  engine remains the default and always available. On-device playback is opt-in
  and requires a downloaded pack; capture pauses while TTS speaks, waits for the
  audio session to settle, and resumes after an echo guard. Barge-in over an
  active readback is not implemented yet.
- On-device TTS limits:
  - Piper ships one English voice plus one voice for Spanish, Hindi, German,
    French, Simplified Chinese, and Brazilian Portuguese. Japanese stays on the
    system voice because no Piper voice exists in the pinned release.
  - Kokoro is English-only and is the larger, more natural option. Its model is
    roughly 103 MB to download and needs more memory than Piper.
  - Each pack is a separate download; models are never bundled. Downloads
    verify byte size and SHA-256, but progress is shown as an indeterminate
    install state rather than a percentage.
  - Synthesis runs on the CPU and is serialized. The next chunk is generated
    while the current one plays, so a slow device may still gap between chunks;
    the UI falls back to System if the model cannot start.
  - The model catalog is pinned to upstream sherpa-onnx release assets. Model
    licensing still needs review for each pack and for F-Droid packaging.
  - On-device playback is hidden on web; the system voice remains available.
- The local input path is foreground-only; it does not run with the screen off.
- System dictation still needs an OS recognizer. On a device without one, the
  composer microphone stays disabled; conversation mode remains available when
  On-device voice is configured. Local one-shot dictation is not implemented.
- Model install/removal and voice enrollment do not yet stop an active local
  detector. Stop conversation mode before changing the local voice setup.
- Auto model routing's on-device classifier is not validated on native yet. The
  Qwen2.5-0.5B Q4_K_M pack is roughly 491 MB, requires a llama.rn New
  Architecture build, and has only a size/MD5 integrity check (the pinned
  SHA-256 is documented but cannot be streamed through expo-crypto without
  loading the whole pack into JS memory). Web has no on-device classifier.
- Auto-routing tier suggestions use price/context/reasoning metadata as a
  capability proxy. They do not benchmark model quality or prompt-cache behavior;
  the long-chat guard is a fixed conservative threshold, not measured savings.

## Android OEM speech recognition

Android recognizes the system default `RecognitionService`, which on some OEM
devices is not Google's service. The app now detects a session that never
reports `start`, retries without continuous capture/punctuation, and then tries
a visible Google recognizer before surfacing a retryable error. Limits remain:

- an OEM service may still accept the request and never return a result even in
  compatibility mode; the app shows the start failure instead of looping
- the Google fallback is only available when `com.google.android.tts` or
  `com.google.android.googlequicksearchbox` is installed and visible, so FOSS
  and AOSP devices keep the system default
- physical-device coverage is still required for Samsung One UI, Xiaomi and
  other OEM recognizers; the browser suite cannot exercise native speech
  services

## Custom CA trust limits

Per-connection custom CA trust is native-only. Web and the browser E2E harness
never expose the certificate control. OpenCode 1 connections and Cloud Link keep
system trust by design. `expo-file-system` downloads bypass the custom trust;
API reads, SSE, attachments through `expo/fetch`, and terminal WebSockets are
covered. Revocation/OCSP is not checked. Non-CA/self-signed anchors pin the exact
certificate and require re-import on renewal. Native trust behavior needs
physical-device or simulator validation; CI cannot prove it.

## Vendored sherpa-onnx patch

`@siteed/sherpa-onnx.rn` is pinned to `1.3.1` and patched through
`patches/@siteed+sherpa-onnx.rn+1.3.1.patch`. Do not bump the package without
re-checking the patch, the native ABI test, and a physical-device build.

Why the patch exists:

- The Android package bundles the sherpa-onnx 1.13.0 JNI library, whose
  `OfflineTtsModelConfig` reader expects `zipvoice` and `supertonic` fields. The
  bundled Kotlin class declared neither, so `initTts` aborted the process with a
  JNI `NoSuchFieldError` before any model loaded. This affects Piper and Kokoro
  alike, and downgrading is not a fix: every published 1.x release checked
  (1.1.x, 1.2.0, 1.3.0, 1.3.1) has the same mismatch. The patch adds both
  classes and fields in upstream order.
- The iOS TurboModule bridge forwards `modelType`/`voices`/`lexicon`, while the
  bundled Swift handler read `ttsModelType`/`voicesFile`/`lexiconFile`. Without
  the alias patch, on-device playback falls back to the wrong model type and
  never receives Kokoro voices.

How it is applied:

- `package.json` runs `patch-package` from `postinstall`. A clean
  `npm install` or `npm ci` installs 1.3.1 and reapplies the patch to
  `node_modules`. A failed hunk fails the install instead of shipping a broken
  native build.
- The changed files are native source, so a JS reload or OTA update is not
  enough. Rebuild Android/iOS after changing the patch.
- `shared/platform/voice/__tests__/tts-native-abi.test.ts` asserts the installed Kotlin declares
  the fields in the expected order and that the patch entry still carries them.
- The package's `postinstall` downloads the 210 MB prebuilt archive from the
  upstream GitHub release. `ci.yml` is web-only, so it sets
  `SITEED_SHERPA_ONNX_ALLOW_MISSING_PREBUILTS=1` and
  `RNLLAMA_SKIP_POSTINSTALL=1` to skip the sherpa-onnx and llama.rn downloads;
  both upstream release assets have intermittently returned HTTP 504, which
  failed `npm ci`. Local native builds and the tag release workflow still
  require the real prebuilts.

3.0.0 (evaluated 2026-12-27) is not adopted: it moves to sherpa-onnx 2.0.4,
which removes espeak-ng and requires lexicon or phonemeCodepoints for
Piper/Kokoro models, while the existing voice packs still rely on
`espeak-ng-data`; it also lacks the wake decode fix kept below. Stable 1.3.1
remains the reviewed version.

Exit plan:

- `1.3.2-beta.0` contains the Android JNI fix. When a stable release carries it,
  upgrade, drop the Android hunk, and keep the iOS alias hunk only if the
  bridge/handler key mismatch is still present. Re-run the native ABI test and
  validate preview and message playback on a device.

## Project archive is server-automatic

OpenCode archives a project when every known directory has been missing for an
hour, and resolving the directory again unarchives it. The V2 protocol exposes
no request that archives or deletes a project on demand: `project.update`
accepts canonical, name, icon, and commands only. The picker therefore treats
archived projects as a read-only server state behind a toggle and offers
restore, not archive. A separate device-local "Archived on this device" marker
can hide a server project from this picker and restore it, but it never changes
the server catalog and is not a server archive.

Exit plan:

- If the server adds a project archive/delete endpoint, add it to the V2 client
  and map the picker action to it with the same destructive confirmation and
  invalidation as the other project mutations.
- Do not emulate archive by editing the canonical directory or deleting files.

## Inline prompt media and on-demand retrieval

A V2 server stores prompt attachments inline in the user message
(`FilePart.url` is the data URL), so a message read returns their bytes. The live
transcript ([ADR 0050](../adr/0050-live-v2-transcript-with-reconciliation.md))
no longer re-reads that message per event, but those bytes are still transferred
when a session opens, on reconnect/foreground, and after a history rewrite.

The client now opts into the server's experimental media mode on native
(`withMediaRefs`, see [ADR 0065](../adr/0065-native-media-references-and-trusted-attachments.md)).
When the location enables `experimental.media_blob`, `session.message.get`,
`message.list` and `session.inbox.list` return `media:<hash>` refs. References
stay in transcript, inbox, drafts and prompt admission; tiles show a placeholder,
and bytes are resolved only for a preview, save, share or playback. Optional
upstream `bytes`, `width` and `height` metadata survives mapping and preview
preparation. A known `bytes` value above 25 MB is rejected before `media.get`;
missing metadata triggers no estimate. The SDK still buffers the whole blob, so
the post-read 25 MB check is a hard safeguard, not a transport-memory bound.
Ordinary attachment admission and local/data-URL reads keep their separate
10 MB limit. That flag remains a server-side opt-in users control; the app must
not enable it on their behalf, and browsers keep inline bytes because the
capability header forces a CORS preflight.

Upstream releases a blob when its last reference disappears: cancelling an inbox
item calls `SessionBlob.releaseMessage`, and a committed revert deletes the
boundary message and calls `SessionBlob.releaseFrom`. Edit and explicit Restore
therefore resolve only the recovered prompt's `media:` refs through
`experimental.media.get` and inline them as data URLs before `inbox.cancel`.
Revert does the same after staging but before prefilling the composer. A failed
or oversized retrieval aborts the destructive step and leaves the prompt or
revert intact. Ordinary cancellation performs no reads. The preserved data URLs
keep text, filename, MIME type, quotes and context, and may be inspected or
resubmitted after the server blob is gone.

Third-party attachment URLs use the credential-free transport; on native that is
`expo/fetch`, because React Native's ordinary fetch does not guarantee a
readable response stream. Trusted same-origin attachments keep the connection
transport, redirect rejection and authentication behaviour.

Remaining limits:

- Sessions on a server without the flag still transfer inline bytes as before.
- A media blob above the preview bound cannot be previewed; the message still
  renders and the rest of the attachment actions remain. The same bound blocks a
  recoverable cancellation rather than returning an unusable attachment.
- Imported or forwarded `media:` refs that the destination server no longer
  stores fail prompt admission visibly instead of being inlined silently.

## Deferred generated content

- **Mermaid diagrams.** The installed Markdown renderer parses LaTeX math but has
  no diagram renderer. Rendering Mermaid would require a bundled runtime executed
  per fenced block inside an isolated web view during streaming; fenced code with
  copy remains the fallback until that is justified.
- **Embedded artifact HTML.** Artifacts are discovered and inspected as plain
  text only. Running generated HTML/JS inside the authenticated app needs a
  demonstrated isolation and authenticated-subresource story first.
- **Web math.** The renderer's MathML path expects the optional `katex` peer,
  which is not installed. Web is the development/E2E harness; native renders via
  RaTeX.

## Artifacts and session transfer limits

Artifacts require `experimental.artifacts` in the server location, and this app
never enables it. Discovery, inspection and transfer are read-only:

- The list carries no description or status; the sheet shows title, provider,
  entry kind and update time.
- `experimental.artifacts.get` decodes every file as UTF-8, so inspection is
  plain text only. Binary assets are listed but not displayed, and content is
  read only when someone opens an artifact. The 200-file and 200,000-character
  limits apply **after** the SDK has buffered and decoded the response; they do
  not bound its peak memory.
- `ArtifactInfo.url` is an opaque provider result with no upstream ownership or
  provider-origin field. Absolute HTTP(S) links are treated as untrusted
  external destinations, require an explicit browser-open confirmation, and are
  opened without connection credentials. Relative local-provider URLs are not
  opened externally.
- Only the explicit upstream "Artifacts are disabled; set
  experimental.artifacts in config" response means disabled. Generic `403`
  responses are permission failures, `401` is authentication, a structured
  missing session/artifact is distinct, and an unstructured missing list route
  means unsupported.
- Session import is V2-only and admits the current native transfer format only,
  root sessions only, up to 25 MB and 5000 messages. Imported permission rules,
  session metadata and a staged revert are stripped; no prompt is replayed and
  nothing resumes. A duplicate ID reports as already existing rather than
  replacing. An uncertain admission is never retried automatically.
- If the active connection changes during import, a successful import is
  reported as completed on the original server and never opens through the new
  connection.
- Export uses the server's `sanitize` option; it is placeholder redaction, not a
  guarantee of anonymization. A sanitized export uses a neutral filename.
  Disabling sanitization requires a second explicit confirmation.
- Embedded HTML viewing and Mermaid rendering remain deferred (see above).

## Phase 3 external validation status

Automated coverage verifies transport policy, metadata mapping, lifecycle
resets, import/export safety and gallery rules. The following have **not** been
run on physical devices or real servers in this environment:

- Android and iOS camera capture, permission denial, cancellation and captured
  photo orientation through prompt admission.
- Annotation of a real camera photograph: SVG image/stroke composition, EXIF
  orientations 1–8, portrait/landscape aspect ratios, stroke placement, JPEG
  quality, cancel/timeout behavior, temporary-file cleanup and peak memory on a
  large image. Initialization now uses attachment metadata or the Expo image
  loader for upright dimensions before the canvas mounts, and both intermediate
  PNG and generated JPEG files are released; those native behaviours still need
  device confirmation.
- A server with `experimental.media_blob` enabled, including metadata-based
  oversize rejection, expired blobs, Edit/Restore after inbox cancellation, and
  revert/resubmit after the boundary message is deleted, plus audio/video
  playback from resolved files.
- Protected same-origin attachment previews with Basic auth, gateway headers,
  OIDC and a custom CA, plus an external CDN attachment proving no credential
  leakage and native streaming through `expo/fetch`.
- Artifact discovery/inspection and session export/import round-trips against
  real OpenCode 2.3.0 and 2.4.2 servers.

These are release checks, not claims of completed device validation.
