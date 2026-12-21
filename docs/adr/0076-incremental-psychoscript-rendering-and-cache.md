# ADR 0076: Incremental Psychoscript rendering and cached runtime startup

- Status: Accepted
- Date: 2026-12-21
- Deciders: maintainers
- Supersedes: —
- Related: [ADR 0074](0074-psychoscript-gui-host.md), [ADR 0075](0075-generated-psychoscript-sandbox-artifact.md), [plugin GUIs](../architecture/plugin-guis.md)

## Context

The restored Psychoscript host rebuilt the complete DOM tree with
`container.replaceChildren(...)` for every render message. The sandbox
scheduled a render for every host-state message and timer callback, recreated
its `view.Memo` cache on every render, and allocated a fresh handler id for
every function in every tree. The renderer lost focus, selection and scroll
position on ordinary updates, handler registries grew without bound, and
FlowGraph/Taskfeed visibly flickered between content and blank frames.

Initialization also repeatedly downloaded and Sucrase-compiled the same plugin
revision, and React prop identity or unrelated store updates restarted the
sandbox runtime. Reopening a plugin after opening another one therefore paid
the full package, compile and iframe bootstrap cost again.

## Decision

1. The trusted renderer reconciles the validated declarative tree through
   React DOM (`createRoot` + `flushSync`) instead of replacing the container.
   React owns element identity, keyed children, focus/selection/scroll
   preservation and event-handler cleanup. Untrusted plugin code still runs
   only in the opaque-origin iframe.
2. The sandbox coalesces render requests into one microtask per window runtime,
   suppresses identical merged host-state snapshots, keeps a persistent bounded
   `view.Memo` cache, reuses handler ids for identical functions, and bounds
   handler/editor registries. Host-side state senders also suppress identical
   snapshots.
3. Runtime identity is limited to immutable installation, plugin, revision,
   half, connection scope and project/session context. Mutable host state,
   callbacks, events, catalogs and object references update the runtime without
   recreating it. Application halves stay global to the workspace.
4. Package retrieval caches validated bundles per scoped SDK client with a
   bounded LRU, deduplicates concurrent reads, aborts obsolete requests, enforces
   a retrieval deadline and supports a cache-first read followed by background
   revision validation. Compiled modules are shared between window and
   application halves in a bounded cache keyed by plugin revision and content
   fingerprint. Window runtimes are recreated from those caches rather than
   retained hidden in memory.
5. Once a panel has rendered, a transient refresh or runtime error keeps the
   last valid DOM and reports unobtrusively. Initial loading, background
   refresh, temporary failure, fatal initialization failure and genuine empty
   state remain distinct.
6. Missing module diagnostics include the importing module, requested path,
   plugin revision and whether upstream OpenCode 2.6.6 file transfer excludes
   the extension. The host never fetches arbitrary server paths.
7. Lightweight diagnostics count package retrieval/cache, compilation/cache,
   host/iframe creation and disposal, setup time, host-state sends/suppression,
   render requests/commits/suppression, first render and RPC timing.

## Consequences

- Ordinary plugin updates mutate only changed nodes and attributes; scroll,
  focus, selection, expanded sections and selected tabs survive refreshes.
- React DOM adds no new dependency (the Expo DOM WebView already ships React
  DOM) and removes the previous bespoke full-tree replacement path.
- Cached plugin reopening avoids package transfer and module recompilation;
  revision validation still runs in the background and never blocks first
  paint.
- Handler, memo, package, compile and event collections all have explicit
  bounds; prolonged supervision cannot grow them without limit.
- Diagnostics are available without device-only logging for tests and device
  inspection, but real-device Android/iOS validation remains a separate manual
  release check.

## Alternatives considered

- **Keep imperative `replaceChildren` and diff manually:** rejected. It would
  reimplement a virtual DOM framework and still risk losing input and scroll
  state; React DOM already owns those semantics.
- **Retain hidden window runtimes for every opened tab:** rejected for this
  change. Cached packages and compiled modules make recreation fast while
  avoiding hidden subscriptions, timers and memory; retaining a bounded pool can
  be revisited if device measurements require it.
- **Raise initialization timeouts:** rejected. The observed defects were
  repeated rebuilds, recompilation and missing scheduling coalescing, not an
  insufficient wait.
- **Fetch missing `.cjs`/`.mjs` or arbitrary paths from the server:** rejected.
  Upstream does not transfer those files and arbitrary path reads would widen
  the trust boundary; diagnostics now name the real contract violation.
