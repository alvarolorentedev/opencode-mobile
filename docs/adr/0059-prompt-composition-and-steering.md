# ADR 0059: One prompt composition pipeline and authoritative steering

- Status: Accepted
- Date: 2026-11-29
- Deciders: maintainers
- Supersedes: —
- Related: [API contract](../architecture/api-contract.md#sdk-first-preference-hierarchy), [chat feature](../../features/chat/AGENTS.md), [ADR 0057](0057-stable-prompt-ids.md)

## Context

Quotes, session mentions and ordinary prompts share the same admission path. If
each feature rewrites prompt text independently, retries can duplicate quote
blocks, mention offsets can point into the wrong text, and text inside a quote
can accidentally become a structured reference. Steering is an inbox mutation,
not a prompt resubmission; a 409 only says the authoritative inbox moved.

## Decision

Keep the editable prompt composition in the outbox and build the wire payload
once at the transport boundary. Session mentions are replaced first from actual
composer context items, file/agent/skill offsets are resolved against that
transformed text, quote blocks are appended last, and quote presentation travels
in `metadata.displayText` + `metadata.comments`. Quote text is never scanned for
structured mentions. Quotes are disabled for slash and shell commands because
the command API has no equivalent metadata support.

Steering uses `session.inbox.update({ delivery: 'steer' })` and then reads the
authoritative inbox plus a targeted message when needed. It distinguishes
already steering, delivered, cancelled, still queued and unresolved; it never
cancels and resubmits, never performs a full transcript refresh for the update,
and never replays an ambiguous admission.

## Consequences

Retries and recoveries reserialize from editable content, so a quote appears
once. If a server ignores prompt metadata, the model-visible quote block remains
and the transcript falls back to the markdown blockquote. Session mentions are
text-only native tokens; the server does not inject the referenced transcript.
The local session-mention utility is kept compatible with
`@opencode/util/session-mention` but the upstream package is not added because
its dependency tree is disproportionate.

## Alternatives considered

- **Serialize each feature into the stored prompt immediately:** rejected because
  retries and draft restoration would duplicate or lose content.
- **Treat 409 as success:** rejected because the prompt may still be queued,
  delivered or cancelled.

## Follow-up

- [x] Update the affected implementation docs.
- [x] Add serialization, retry and steering reconciliation tests.
- [x] Link this ADR from the change summary.
