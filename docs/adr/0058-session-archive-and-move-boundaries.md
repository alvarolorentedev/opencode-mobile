# ADR 0058: On-demand archived sessions and conservative move boundaries

- Status: Accepted
- Date: 2026-11-29
- Deciders: maintainers
- Supersedes: —
- Related: [API contract](../architecture/api-contract.md#sdk-first-preference-hierarchy), [state and data](../architecture/state-and-data.md), [sessions feature](../../features/sessions/AGENTS.md)

## Context

The chat library is an active-session surface. Archived sessions are still
server history and must remain discoverable without making every startup,
foreground refresh or polling read download the archived catalog. Session move
is a queued server operation: repeating an ambiguous request can queue another
move, and an open chat must not keep using source-scoped file/diff context after
its server directory changes.

## Decision

Keep the active V2 catalog active-only. Fetch archived root sessions on demand
with `session.list({ archived: true, parentID: null })` through the existing
Query infrastructure; never join startup or ordinary polling. Archive and move
are offered only for idle root sessions after validating the complete session
family, the raw native inbox (all item types), pending interactions and local
outbox. Missing information blocks the action.

Move uses `session.move`, then `session.get` and the native inbox for
authoritative reconciliation. An ambiguous move stays guarded across connection
lifecycle changes until destination, deletion or a definite response resolves
it. A remote move of the open chat disables prompt submission and
project-dependent interactions until the destination workspace is bound.

## Consequences

Active session consumers keep their existing contract. Archived lookups cost one
paginated read when the archived view opens, and lifecycle events invalidate
that key only while it is observed. The favorite fallback is suppressed only
when active-catalog page completeness is established, never merely because a
checkedAt changed. Remote-archived running sessions keep Mission Control and
background completion monitoring through targeted summary reads; no archived
catalog polling is added.

## Alternatives considered

- **One catalog including archived:** simpler archived view, but every startup
  and refresh downloads archived sessions and every consumer must filter them.
- **Treating an unchanged old directory plus an empty move inbox as failure:**
  rejected because the server may still be processing the move; it could
  authorize a duplicate queue.

## Follow-up

- [x] Update the affected implementation docs.
- [x] Add unit coverage and lifecycle-event tests; fake-server/E2E coverage
  requires human validation before merge.
- [x] Link this ADR from the change summary.
