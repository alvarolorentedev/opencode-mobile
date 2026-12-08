# Architecture

Back to the [documentation hub](../README.md).

How the app is composed, where state lives, and how it talks to OpenCode.

This section is for anyone changing app behavior, session state, realtime
transport, persistence, or the client protocol. Read
[overview.md](overview.md) first, then the page that owns your concern.

## Documents

| Document | Owns |
| --- | --- |
| [feature-boundaries.md](feature-boundaries.md) | Product ownership, public APIs, scope-aware UI and shared dependency direction |
| [overview.md](overview.md) | Runtime composition, module map, boot flow, screen boundaries, realtime model, and cross-cutting invariants |
| [state-and-data.md](state-and-data.md) | App and server state ownership, persistence, derived data, transcript transformation, and capability discovery |
| [api-contract.md](api-contract.md) | OpenCode 2 contract, V1 compatibility boundary, endpoint usage, native Client MCP tools, and request/response expectations |
| [plugin-guis.md](plugin-guis.md) | Generic sandboxed host for OpenCode V2 `gui-experimental` bundles |
| [network-resilience.md](network-resilience.md) | Connectivity, deadlines, SSE/polling recovery, offline queue, and cached reads |
| [observability.md](observability.md) | Local diagnostics, structured logs, traces, metrics, export, consent and OTLP export |

## Where does this live?

| Concern | Owning layer |
| --- | --- |
| App-wide connection registry, focus, and persistence | `runtime/core/commands/connection.ts`, `runtime/core/commands/workspace.ts`, `runtime/persistence/device-preferences.ts` |
| Runtime-specific agent guidance | `runtime/AGENTS.md` (loaded when working in `runtime/`) |
| Routine server reads and connection lifecycle | `shared/server-data/`, `runtime/connections/connection-catalog.tsx`, `runtime/connections/connection-binding.ts` ([ADR 0014](../adr/0014-server-data-and-explicit-lifecycles.md)) |
| Scoped project commands and presentation | `runtime/core/project-runtimes.ts`, `runtime/core/project-binding.ts` and feature presentation hooks |
| Public domain hooks and scope selectors | `features/*/context.ts`, `runtime/core/workspace-selectors.ts` |
| Protocol service aggregation | `shared/protocol/services/` |
| Client construction, endpoint wrappers, protocol types | `shared/protocol/opencode/` |
| V1 compatibility only | `shared/protocol/opencode/compat/v1/` |
| Routing and thin screen wiring | `app/` |
| Presentation and local UI state | `features/` |
| Behavioral contract | `tests/fake-opencode/` and `tests/e2e/` |

## Rules

- The app is feature-owned and core-composed. Domain state and orchestration
  belong in `runtime/`, not in screens or presentational components.
- Keep protocol normalization close to `shared/protocol/opencode/`.
- Preserve the dual realtime model: SSE is primary, polling is the safety net.
- New API-dependent features are V2-only unless an existing V1 compatibility
  path already supports them. See [ADR 0003](../adr/0003-v2-first-protocol-boundary.md).
- If you change a boundary, protocol, or ownership rule, add an
  [ADR](../adr/README.md) and update the relevant page here.
- `tests/vitest/architecture.test.ts` enforces the size, context-surface,
  network/persistence, and compatibility boundaries. Fix a failure by moving
  code to the right layer; do not raise the limit.

## Change checklist

1. Identify the owning layer in the table above.
2. Read the matching document and the [state and data](state-and-data.md) page.
3. Make the smallest change that preserves documented behavior.
4. Update the fake server or E2E contract if the client contract changed.
5. Update this section and record any decision in `docs/adr/`.
6. Run the validation required by `AGENTS.md`.
