# ADR 0069: Foreground Mission usage limits and automation inventory

- Status: Accepted
- Date: 2026-12-02
- Deciders: maintainers
- Supersedes: [0063](0063-on-demand-usage-limits.md)
- Related: [API contract](../architecture/api-contract.md#background-work-usage-and-automations), [Mission Control](../product/functional-spec.md#mission-control)

## Context

Mission shows Go quota and active schedules in the overview. The previous
fetch-on-open decisions could supply the details sheets but left the dashboard
without authoritative values.

## Decision

Use the existing V2 SDK methods and connection-owned Query keys for the
overview and sheets. Read `experimental.usage.limits` only with one eligible
server in scope while Mission is focused and in the foreground. Keep the
60-second freshness window, existing invalidation events and explicit refresh.

Read `experimental.automation.list` once per eligible scoped server on demand
from the focused, foreground dashboard. The SDK has no automation change event.
Refresh every 30 seconds in the foreground and on explicit refresh. Filter and
count from the cached inventories. Apply pause/resume results to the same entry.

## Consequences

Opening either sheet shares the overview data. Mission can make one extra
usage read for one scoped server and one inventory read per eligible scoped
server on the foreground refresh cadence. The application adds no SDK methods,
direct requests, credential handling, or persistent snapshots.

## Alternatives considered

- Fetch only on open. The overview would have no current totals.
- Infer Go allowance from session history. Session stats do not report the
  subscription allowance.
