# ADR 0072: Restore the last opened chat within its workspace

- Status: Superseded by ADR 0081
- Date: 2026-12-17
- Deciders: maintainers
- Supersedes: [ADR 0033](0033-server-driven-projects-and-sessions.md) (the last-session restore decision only)
- Related: [State and data](../architecture/state-and-data.md#project-and-session-identity-state), [Functional specification](../product/functional-spec.md#persistence-requirements)

## Context

The app has one chat area, so only one chat is open at a time. After a cold
start the selection is empty and bootstrap opens the newest session in the
project catalog. That discards the chat the user was actually reading, even
though the same workspace is restored.

ADR 0033 removed the old last-session map together with the local project
registry. The map was not the problem the registry had: it can be one small
workspace-scoped record that never creates a project row or keeps a deleted
session pinned.

## Decision

Persist one record: the workspace key and session ID of the chat that was open
when the app last closed. On hydrate it seeds only `currentSessionId` in that
workspace's selection. Explicit, deep-link and bootstrap markers are never
persisted, so a session removed on the server falls back through the normal
bootstrap to the newest session. `runtime/persistence/device-preferences.ts`
owns the record; `runtime/core/project-binding.ts` updates it when the selected
session changes.

## Consequences

Reopening the app returns to the last chat in the restored workspace. Switching
to another project still opens the newest chat there because the record is
workspace-scoped. Only the most recent chat is remembered; per-project history
is deliberately not kept. The record is one bounded entry, so it cannot grow
into the registry ADR 0033 deleted.

## Alternatives considered

- **Per-project last-session map:** rejected; one chat area and the restored
  workspace mean a single record covers the requirement, with no cap or pruning.
- **Persist the whole selection slice:** rejected; it would restore explicit,
  deep-link and bootstrap markers and could pin a deleted session.
- **Persist navigation state:** rejected; chat identity is workspace selection,
  not a route, and the session list still needs the same validation.

## Follow-up

- [x] Update the affected implementation docs.
- [x] Add persistence and navigation coverage.
- [x] Link this ADR from the change summary.
