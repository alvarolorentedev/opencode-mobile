# ADR 0057: Stable prompt IDs without automatic ambiguous replay

- Status: Accepted
- Date: 2026-11-28
- Deciders: maintainers
- Supersedes: —
- Related: [ADR 0045](0045-queue-only-unsent-prompts.md), [Network resilience](../architecture/network-resilience.md), [State and data](../architecture/state-and-data.md), `shared/protocol/opencode/ids.ts`, `features/chat/services/prompt-inbox-commands.ts`

## Context

OpenCode 2 accepts an optional `SessionMessage.ID` on `session.prompt` and
admits that ID once. A retry returns the existing pending item, or the promoted
message, instead of adding a duplicate. The app previously minted a synthetic
local ID (`sending-<sequence>`), so an ambiguous admission could not be matched
to the server record and could not be retried safely.

Server idempotency does not cover cancellation. `SessionInbox.cancel` publishes
`InboxCancelled`, and the projector deletes the pending row. `reconcile` checks
only the pending inbox and promoted messages; it keeps no cancellation
tombstone. Re-submitting a cancelled, never-promoted ID therefore admits it
again. The behaviour is the same at the minimum supported V2 release (2.3.0) and
the latest stable (2.4.2).

## Decision

- Generate one server-schema `msg_` ID per submission and reuse it for every
  attempt.
- Separate session preparation (agent, model, instruction entry) from prompt
  admission. A retry reconciles `session.get`; if the session already has the
  captured selection it continues, and if a newer selection exists it rejects
  the prompt instead of overwriting it. Instructions stay write-once and
  best-effort.
- Keep `uncertain` for an admission whose outcome is unknown. Never replay it
  automatically. A user may inspect the transcript and resubmit deliberately.
- Treat HTTP 502, 503 and 504, timeouts, transport failures and aborted requests
  as ambiguous admission. Definite 4xx responses and a server-generated 500 are
  rejections. An abort is not explicit user cancellation.
- Use one ordered admission queue per session. Online submissions and offline
  flushes share it, so a newer prompt cannot bypass an earlier queued prompt.
  Independent sessions still run concurrently.
- Match `session.inbox.cancelled` IDs to local entries and tombstone them.
  A late admission for a tombstoned ID is cancelled immediately and never
  painted as pending.
- A server cancellation failure keeps the authoritative pending item and
  surfaces the error. A late admission after a failed cancellation is adopted
  with a cancellation-failed notice, never silently dropped.
- Adopt a different server-returned ID, but treat it as a compatibility anomaly
  and disable automatic replay for that submission.
- Keep the process-lifetime outbox. Preparation retries are bounded; admission
  ambiguity is not retried.

## Consequences

- Retries cannot duplicate a pending prompt or a transcript entry.
- A cancelled prompt cannot be resurrected by an automatic retry.
- A failed cancellation cannot remove a prompt the server still owns.
- `uncertain` remains user-visible. It is irreducible while the server keeps no
  cancellation tombstone or admission-status lookup by ID.
- Prompt preparation and admission now have separate API calls; V1 keeps its
  legacy fire-and-forget path.
- A preparation conflict keeps the newer agent/model selection and returns the
  prompt to the user for review.

## Alternatives considered

- **Remove `uncertain` and retry every ambiguous admission:** rejected. A
  cancelled ID is readmitted and would resurrect a prompt another client
  cancelled.
- **Infer cancellation from inbox absence:** rejected. Inbox absence is also
  the state before admission and after promotion, so it cannot distinguish a
  cancellation.
- **Add a server cancellation tombstone:** correct, but requires a protocol and
  server change outside this phase.

## Follow-up

- [ ] Remove `uncertain` only after a server-side cancellation tombstone or an
  admission-status lookup by ID exists.
- [x] Cover duplicate ID, cancellation, abort, different-ID, FIFO ordering,
  preparation conflict and rejected recovery with tests.
- [ ] Validate against a real 2.3.0 and 2.4.2 server with
  `tests/integration/prompt-idempotency.test.ts`.
