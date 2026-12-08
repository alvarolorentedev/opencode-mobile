# ADR 0068: Local voice session supervision

- Status: Accepted
- Date: 2026-12-01
- Deciders: maintainers
- Supersedes: —
- Related: [Conversation Mode](../product/functional-spec.md#conversation-mode-detailed-behavior), [Voice validation](../engineering/voice-validation.md), [Conversation runtime](../architecture/overview.md#conversation-mode-architecture)

## Context

Conversation mode already owns local and system recognition, confirmation,
submission, readback and audio lifecycle. Session catalogs, navigation, prompt
admission, status and transcript data already have runtime owners. Session
supervision should build on those boundaries without adding a second voice
conversation engine or another session/message store.

## Decision

Recognize only a small, localized set of complete deterministic command forms
inside the existing conversation input path. Unmatched speech continues through
the existing coding-prompt flow. Resolve session IDs and exact normalized
titles from the active connection catalog; refuse ambiguous or archived
targets. Switch commands reuse session navigation, status and read commands
reuse cached session data, and delegated prompts use the target project's
existing ChatCommands admission path.

Keep the current voice target in the existing ephemeral conversation runtime.
Use the current confirmation preference, prompt delivery mode, TTS engine and
readback queue. Do not monitor delegated sessions or announce their replies
automatically; explicit read commands use the existing transcript readback
pipeline and name the source session.

## Consequences

- No additional model, service, subscription, database, audio queue or event
  owner is introduced.
- The command vocabulary is intentionally small and recognition is exact.
  Natural-language instructions remain unrestricted coding prompts unless they
  match a complete supported form.
- Uncertain admission is reported without automatic resubmission.
- Voice navigation stays within the current project. Status and readback use
  the active server's existing catalog and project data.
- Feedback and commands are localized in every supported interface language.

## Alternatives considered

- **An LLM call to classify every utterance:** adds latency and model dependence,
  while risking reclassification of ordinary coding instructions.
- **Automatic cross-session completion announcements:** requires durable
  subscriptions or a second monitoring owner and can interrupt unrelated work.
- **A separate supervisor or transcript store:** duplicates session, prompt and
  message ownership already provided by runtime and Query.

## Follow-up

- [x] Update the product behavior and architecture documentation.
- [x] Add focused command parsing and admission coverage.
- [x] Link this ADR from the implementation docs.
