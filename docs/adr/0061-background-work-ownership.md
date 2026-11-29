# ADR 0061: Connection-owned background work and per-job cancellation

- Status: Accepted
- Date: 2026-11-29
- Deciders: maintainers
- Supersedes: —
- Related: [API contract](../architecture/api-contract.md#background-work-usage-and-automations), [state and data](../architecture/state-and-data.md#background-work), [network resilience](../architecture/network-resilience.md#background-work-reconciliation), [functional specification](../product/functional-spec.md#background-work)

## Context

Agents can leave subagents, shells, scripts, image/video jobs and Code Mode programs running after the turn that started them. Mission Control and the chat had no inventory for that work, so users could only discover it from the transcript or stop the whole session. OpenCode exposes native jobs, but the job list, shell output and cancellation have different scopes and lifetimes, and job events exist only from 2.4.0.

## Decision

Use `experimental.job.list` as the single background-work inventory. One connection-owned Query key (`server/jobs`) is shared by Mission Control and chat. The chat filters it to the focused session family; the server filters are not used for polling, so no per-session inventory requests are made.

List jobs on mount, focus/foreground return, reconnect and `experimental.job.updated`. Job events update the cached row in place; reconnect and foreground return reconcile the authoritative inventory with a full read. An in-flight read completes and reconciles its response with rows from events that arrived while it ran, and never regresses a terminal row to running. On servers without job events, Mission Control's existing visible-only refresh covers the empty-inventory case; the chat remains a read-only snapshot until the next focus/turn.

Cancellation is `experimental.job.cancel` by job ID only. Pending UI ends only when the inventory reports completed, failed, cancelled or absent; a timeout is shown as unconfirmed, never as success. Parent and sibling sessions are untouched. `shell.remove` is not used: a shell job's cancel teardown already stops the process, while direct removal would delete retained output for work without a job identity.

Move-to-background is the native, session-wide `session.background`; it is offered only for a running model shell tool and is never presented as per-tool control. Foreground shell records, PTY terminals and ordinary tools are not background work.

Job owners may be archived or moved. Job rows stay supervisable by ID; opening an archived owner reuses the existing navigation path when its directory is known and remains stop/inspect-only when it is not.

## Consequences

There is one inventory read per connection rather than one per session. Events drive the common case; 2.3.0 remains supported with read-only background supervision and no cancellation. Shell output is read on demand, bounded and paged, using the owner session's directory. The job list is experimental and may change without compatibility guarantees; unknown kinds are ignored.

## Alternatives considered

- Per-session job reads: duplicates requests and cannot populate the cross-server dashboard.
- Patching rows from events: events are ephemeral and can arrive out of order; an authoritative refetch is simpler.
- Interrupting the whole session: stops unrelated parents and siblings.
- `shell.remove` for shell jobs: bypasses job ownership and deletes output.
