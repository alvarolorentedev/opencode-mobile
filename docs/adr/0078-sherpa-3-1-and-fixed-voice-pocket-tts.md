# ADR 0078: Sherpa 3.1 and fixed-voice Pocket TTS

- Status: Accepted
- Date: 2026-12-29
- Deciders: maintainers
- Supersedes: Sherpa pin and local TTS catalog portions of [ADR 0077](0077-sdk58-dependency-security-and-stability-baseline.md)
- Related: [Known gaps](../engineering/known-gaps.md), [Functional specification](../product/functional-spec.md#voice-section), [issue 567](https://github.com/deeeed/audiolab/issues/567)

## Context

Sherpa 1.3.1 required Android TTS configuration ABI and iOS key-alias patches and
used a private TurboModule bridge because the public API could not configure
the catalog. Version 3.1.0 bundles sherpa-onnx 2.0.4 and ONNX Runtime 1.28.2,
fixes both TTS native issues, and exposes Pocket TTS with official Android and
iOS prebuilts. Sherpa 2.0 removed eSpeak and piper-phonemize, so the old Piper
and Kokoro packs no longer initialize. Pocket uses a per-generation reference
recording instead of speaker IDs or speaking rate.

The public iOS TTS handler cannot cancel inference: generation has no
cancellation callback. Stopping UI audio must not be confused with completion of
native work, and releasing a model while generation is outstanding is unsafe.

## Decision

Use `@siteed/sherpa-onnx.rn` 3.1.0 with its public TTS API and exported types.
Retain only the KWS result-loss patch until upstream fixes both handlers.

Ship one Pocket English model with the fixed Javert and Marius CC0 reference
recordings. Separate the installed model from selectable voices. Do not expose
speaker IDs or speech rate for Pocket. Keep the application-owned `expo-audio`
playback pipeline.

Treat a generation as finished only when its public promise settles. Stops
invalidate the request and silence playback immediately; stale files are
deleted, new local requests fail fast while work drains, and release waits for
settlement. Every request receives a unique temporary filename because iOS uses
second-resolution timestamps.

Reuse the existing verified download, staging, extraction and validation flow.
Pinned model IDs use fixed sibling directories; new model versions install
alongside old ones. Repair validates staging before moving an existing model
aside and restores it on failure.

Preserve legacy Piper/Kokoro files and preferences. They count toward voice
storage but are removed only by an explicit cleanup action. They are not loaded
under Sherpa 2.0. Unsupported languages and legacy selections use system speech
with an explicit UI notice. Local language coverage may expand only through verified
upstream assets and public API support, never custom phonemizers, exports or
inference engines.

## Consequences

The application no longer owns TTS native patches, the direct bridge or model
aliases. English gains a fixed-voice Pocket model, while local Spanish, French,
German, Portuguese, Hindi, Chinese and Japanese are unavailable until upstream
models or configuration are supported and approved for release. On iOS a stopped
generation can continue consuming CPU until native work returns; it cannot play,
block system speech or be released early.

The KWS patch remains required because upstream still retrieves a result after
the decode loop. Model licenses and reference provenance are shown in voice
settings. Native builds and physical-device validation remain necessary before
production release.

## Alternatives considered

- **Keep Sherpa 1.3.1:** preserves local Piper coverage but keeps removed native
  workarounds and prevents Pocket adoption.
- **Use the private native bridge and release immediately on stop:** avoids
  adapter work but assumes cancellation semantics the iOS implementation does
  not provide and risks use-after-free.
- **Digest-addressed model storage and a migration framework:** stronger generic
  transactions without a demonstrated second use; fixed pinned IDs and staging
  validation solve the actual replacement risk.
- **Custom phonemizers or ONNX exports for language parity:** adds owned
  linguistic/model-conversion complexity and inference paths outside the
  approved model sources.

## Follow-up

- [x] Forward Kokoro dictionary/rule-FST fields
  ([audiolab#576](https://github.com/deeeed/audiolab/issues/576)) and KWS result
  semantics ([audiolab#577](https://github.com/deeeed/audiolab/issues/577)).
- [x] Request officially exported multilingual Pocket assets from k2-fsa
  ([sherpa-onnx#3755](https://github.com/k2-fsa/sherpa-onnx/issues/3755#issuecomment-8189504929)).
- [ ] Validate Pocket quality, technical vocabulary, latency, memory and
  cancellation draining on physical Android and iOS devices.
- [ ] Decide whether system-only coverage for the languages above is acceptable
  before production release.
