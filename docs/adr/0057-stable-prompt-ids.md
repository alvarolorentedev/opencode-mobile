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
  admission. Completed preparation steps are skipped on a retry, so a retry
  never overwrites a newer selection.
- Keep `uncertain` for an admission whose outcome is unknown. Never replay it
  automatically. A user may inspect the transcript and resubmit deliberately.
- Treat HTTP 502, 503 and 504, timeouts and transport failures as ambiguous.
  Definite 4xx responses and a server-generated 500 are rejections; gateway
  502/503/504 and 520-530 are ambiguous.
- Match `session.inbox.cancelled` IDs to local entries and tombstone them.
  A late admission for a tombstoned ID is cancelled immediately and never
  painted as pending.
- Adopt a different server-returned ID, but treat it as a compatibility anomaly
  and disable automatic replay for that submission.
- Keep the process-lifetime outbox. Preparation retries are bounded; admission
  ambiguity is not retried.

## Consequences

- Retries cannot duplicate a pending prompt or a transcript entry.
- A cancelled prompt cannot be resurrected by an automatic retry.
- `uncertain` remains user-visible. It is irreducible while the server keeps no
  cancellation tombstone or admission-status lookup by ID.
- Prompt preparation and admission now have separate API calls; V1 keeps its
  legacy fire-and-forget path.
- A partial preparation failure still retries only the unfinished steps.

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
- [x] Cover duplicate ID, cancellation, different-ID and FIFO ordering with
  tests.
- [ ] Validate against a real 2.3.0 and 2.4.2 server with
  `tests/integration/prompt-idempotency.test.ts`.
