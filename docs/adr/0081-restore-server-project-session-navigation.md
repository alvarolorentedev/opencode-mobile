# ADR 0081: Restore explicit server, project and session navigation

- Status: Accepted
- Date: 2026-12-31
- Deciders: maintainers
- Supersedes: [ADR 0072](0072-restore-last-opened-chat.md) and the local navigation-restore decisions of [ADR 0033](0033-server-driven-projects-and-sessions.md)
- Related: [State and data](../architecture/state-and-data.md#project-and-session-identity-state), issue #190

## Context

ADR 0033 made the server catalogue authoritative, but also removed the active
project pointer so a cold start always followed the server's default project.
ADR 0072 restored a chat only within that project. A user who selected another
server or project still lost that choice on restart.

A configured server can also be temporarily unavailable. Treating that state as
a reason to switch servers discards the user's context. Loading, partial, failed
and empty responses have the same problem when they are mistaken for confirmed
absence.

## Decision

The device keeps one foreground navigation preference in the existing
last-opened record: its workspace scope names the selected server and project,
and the optional session ID names the last chat. The workspace registry no
longer stores focus. This is local navigation state, not a project registry;
the server catalogue remains the source of project existence and ordering.

- Hydrate the saved target without waiting for its server. A configured but
  unavailable target keeps the normal disconnected UI and becomes ready when
  the existing connection lifecycle reconnects.
- Validate the remembered project and session only with authoritative server
  data. Loading, incomplete and failed reads preserve the pending choice.
  Confirmed absence falls back through the existing project and chat rules.
- Only a removed or explicitly disconnected server falls back to another
  connected server. Temporary connection errors preserve the selection.
- Foreground persistence is owned by the current workspace and session
  boundaries. Background bindings, connection refreshes and unconfirmed
  bootstrap states do not replace the saved target. Explicit navigation
  supersedes a pending restore.

## Consequences

Reopening the app returns to the last chosen server, project and chat, including
when the server is briefly offline. Other servers remain reachable through the
normal controls. The cost is one additional local navigation preference whose
validity is checked after connection; it can briefly name an unavailable target
but never creates a project or chat the server did not report.

Legacy workspace focus and placeholder-scoped last-opened records remain
readable and resolve to their canonical workspace when the server confirms it.
A future change must not treat the saved target as a catalogue row or add a
second restore path.

## Alternatives considered

- **Keep the server-derived project on every startup:** rejected; it loses the
  project this device last selected whenever the server default differs.
- **Switch to any connected server while the saved one is offline:** rejected;
  it changes the user's context because of a temporary failure.
- **Persist the complete selection slice or project list:** rejected; it would
  restore transient markers and reintroduce a local project registry.

## Follow-up

- [x] Update the affected implementation docs.
- [x] Add or update persistence and runtime coverage.
- [ ] Link this ADR from the change summary.
