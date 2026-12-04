# ADR 0070: Native OpenCode automation management in Mission Control

- Status: Accepted
- Date: 2026-12-03
- Deciders: maintainers
- Supersedes: —
- Related: [API contract](../architecture/api-contract.md#background-work-usage-and-automations), [State and data](../architecture/state-and-data.md#usage-and-automations), [Mission Control](../product/functional-spec.md#automations)

## Context

Mission Control already reads and pauses native V2 automations from a
connection-owned inventory. OpenCode 2.4.0 introduced the typed create, get,
pause, resume and delete operations used by the installed SDK. Users need to
manage schedules in the existing Mission Control sheet without moving
scheduling, persistence, execution or permission decisions to the mobile app.

## Decision

Extend the existing Mission Control sheet and its inventory with the released
V2 create/get/delete operations. Keep details in an on-demand Query under the
same connection-owned inventory key, and reconcile only server-confirmed
results. The application does not implement editing, Run now or local schedule
execution because released SDKs expose no corresponding operations.

Creation uses the SDK's native input types for `at`, `every` and `cron` timer
triggers and `prompt`, `shell` and Code Mode actions. The server validates the
schedule and remains authoritative. Its stateless HTTP create handler cannot
answer an interactive permission request; a rejected request is shown without
granting permission. Event-watch creation remains with the authorized local
agent tool invocation because it needs native event-watch authorization.

## Consequences

- Mission Control keeps one inventory, existing filters, status count and
  foreground refresh lifecycle. Creation and deletion update that cache only
  after OpenCode confirms the result.
- Full details and output are fetched only after a row is opened. Event-based
  automations remain inspectable and manageable.
- The mobile form serializes user input to the installed SDK's native types and
  preserves it on server validation or authorization errors. It adds no
  dependency or local scheduler.
- Pause and delete affect the schedule. Work already submitted or running may
  continue. On resume, an overdue one-time task runs once unless expired;
  recurring timer tasks resume at their next slot, as defined by OpenCode.
- V1 connections and V2 servers before 2.4.0 retain existing unsupported
  behavior. The current released server and installed SDK are both 2.4.2.

## Alternatives considered

- **Delete and recreate to edit:** rejected because it changes identity and can
  discard server-owned execution state and history.
- **Send a prompt for Run now:** rejected because it duplicates native work and
  can alter the target session without preserving schedule semantics.
- **Create an independent mobile inventory or scheduler:** rejected because it
  duplicates server authority and the existing Query owner.
- **Create event watches over HTTP:** rejected because the stateless handler
  cannot satisfy the local-agent permission flow.

## Follow-up

- [x] Update the affected implementation docs.
- [x] Add or update tests or fake-server coverage.
- [ ] Link this ADR from the change summary.
