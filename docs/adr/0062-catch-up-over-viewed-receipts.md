# ADR 0062: Catch Up as a view over native viewed receipts

- Status: Accepted
- Date: 2026-11-29
- Deciders: maintainers
- Supersedes: —
- Related: [state and data](../architecture/state-and-data.md#catch-up), [functional specification](../product/functional-spec.md#catch-up)

## Context

Mission Control can say how many conversations are running, failed or completed, but not which unread work the user should review after time away. The app already has the native `session.view` receipt, `time.idle`/`time.viewed`, the library unread flag and the transcript unread divider. A separate catch-up queue could easily become a second unread system.

## Decision

Derive Catch Up from the existing Mission rows. Add `unread` (from `sessionUnreadAt`), `archived`, `parentID` and `idle` to a mission row; build the queue in a pure model:

- pending permission/question rows, including archived and subagent sessions, directly;
- unread failed root rows;
- unread idle root rows that are not archived or stale.

Notification policies are not consulted: they control optional alerts, not manual supervision. Muted and attention-only sessions stay in the queue.

Opening a session uses the existing chat navigation and `useSessionViewed`. Marking a row reviewed calls `session.view({ sessionID, idle })` with the row's known idle and updates the connection catalog optimistically. The server ignores a missing, newer or already-covered idle, so a stale receipt cannot mark unseen activity as viewed. Skip is scoped to the observed idle watermark or pending request identities and resets when another visit starts; it sends no receipt. There is no mark-all.

## Consequences

No transcript is downloaded to populate the queue and no second read state exists. A receipt clears the row in the library and Mission Control. Archived or subagent pending interactions remain visible directly. The queue is not a swipe card stack; it is an in-place Mission Control sheet.

## Alternatives considered

- Mark all reviewed: needs per-session idle backups and undo, and can acknowledge unseen activity; deferred.
- A server-side catch-up endpoint: not present and not needed.
- Filtering by notification policy: hides muted sessions from manual supervision.
