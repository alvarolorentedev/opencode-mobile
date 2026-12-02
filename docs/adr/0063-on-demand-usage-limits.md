# ADR 0063: On-demand Go and Console usage limits

- Status: Superseded by ADR 0069
- Date: 2026-11-29
- Deciders: maintainers
- Supersedes: —
- Related: [API contract](../architecture/api-contract.md#background-work-usage-and-automations), [functional specification](../product/functional-spec.md#usage-limits)

## Context

`experimental.usage.limits` returns the OpenCode Go allowance and Console budgets of the workspace the location is signed into. It can return null (not signed in), 503 (Console unavailable) and may take up to fifteen seconds. It is optional, account-dependent data, not session statistics. Showing it at startup would add a slow request for users who never open it, and summing token history cannot produce an allowance.

## Decision

Fetch the endpoint on demand when the Mission Control usage sheet opens, and on an explicit refresh. Cache it in one Query key per connection, authentication revision and resolved location. Credential, integration, config and reconnect events invalidate the key; nothing is persisted.

Render only the server's fields: Go meters as used percent, limit flag and reset time; budgets with their USD limit, spend, scope (`each`/`combined`), per (`set`/`model`), coverage and reset. Do not aggregate budgets into a personal total; a shared or per-model budget is presented with its own scope. Distinguish null (not signed in), no Go/no budgets, 503 (unavailable), 403 (auth/forbidden) and 404/405 (unsupported).

No provider/model indicator is added in this phase: it would require the same request on chat open, outside the user's request.

## Consequences

Usage is a Mission Control drill-down; startup and idle surfaces stay request-free. A stale account is reconciled by events, not by a timer. The server, not the app, owns Console credentials and currency semantics.

## Alternatives considered

- Inferring allowances from token totals: not authoritative and wrong across plans.
- A startup badge: adds a slow optional request to every launch.
- Summing budgets: misrepresents shared and per-model limits.
