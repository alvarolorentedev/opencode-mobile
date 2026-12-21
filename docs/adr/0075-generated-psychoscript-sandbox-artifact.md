# ADR 0075: Generated Psychoscript sandbox artifact

- Status: Accepted
- Date: 2026-12-21
- Deciders: maintainers
- Supersedes: —
- Related: [ADR 0074](0074-psychoscript-gui-host.md), [plugin GUIs](../architecture/plugin-guis.md), `scripts/gen-plugin-sandbox.mjs`

## Context

The iframe bootstrap inlined `psychoscriptSandbox.toString()` and
`psychoscriptSandboxPlatform.toString()` into the document. That assumes a
function's source text is self-contained. Production bundling breaks the
assumption: Babel injects module-scope helpers for syntax it transforms (both
sandbox functions use array destructuring in `for...of` loops, which becomes a
`@babel/runtime` `slicedToArray` reference), and Metro's minifier renames that
module-scope binding to a short name such as `n`. The serialized body then
contains `(0,n.default)(...)` while the iframe only receives the function text.
The result is `ReferenceError: n is not defined`, observed as Taskfeed's
`runtime-initialization-failed` and as FlowGraph/Iterchange panels that never
render.

Disabling minification, declaring a global `n`, or adding per-plugin
workarounds would hide the defect and keep the next transformation helper as a
latent crash.

## Decision

`scripts/gen-plugin-sandbox.mjs` builds the sandbox from the real source files
with the existing Sucrase dependency, resolves the complete relative module
closure, and emits `plugin-gui-sandbox-artifact.ts`. The iframe document inlines
that artifact as plain JavaScript and calls its
`window.__opencodePsychoscriptBootstrap(cfg)` interface. The application never
serializes functions from its own compiled bundle.

Rules that follow from this:

1. The artifact is generated, checked in and verified with
   `npm run gen:plugin-sandbox -- --check` from the static test gate; a stale
   artifact fails.
2. The artifact must be independently executable in the opaque-origin iframe
   with no application scope, and must not require a non-relative module. The
   generator fails instead of emitting an incomplete closure.
3. Window and application halves share the same artifact; runtime configuration
   (modules, manifest, state, locale, theme) arrives only through the bootstrap
   call.
4. The iframe keeps its no-network CSP, `sandbox="allow-scripts"`, capability
   checks and host bridge. The artifact exposes no credentials or native APIs.

## Consequences

- Production minification cannot rename the sandbox's dependencies: the code
  and its helpers travel together as a string.
- Sandbox changes require regenerating the artifact; the sync test makes a
  forgotten regeneration a red build rather than a device-only regression.
- The artifact adds roughly 55 KiB of source text to the bundle. It is shared by
  every plugin, window and application half.
- Debugging happens in the readable generated source; there is no hidden
  runtime transform step.

## Alternatives considered

- **Declare a global `n` (or whatever the minifier chose):** rejected. The name
  is not stable, and the next helper or transform would break again.
- **Disable production minification for these modules:** rejected. It hides the
  class of bug, changes release output globally and does not scale to the other
  functions serialized later.
- **Keep `toString()` but bundle each function with its helpers:** rejected.
  Extracting the exact helper closure from a minified application bundle is
  fragile and still tied to the app's compilation output.
- **Add a separate bundler dependency:** rejected. Sucrase is already the
  runtime module transformer in this feature and produces complete,
  deterministic output for this small closure.
- **Per-plugin workarounds:** rejected. The host is plugin-agnostic and the
  failure is in the host bootstrap.

## Follow-up

- [x] Update the plugin GUI implementation docs.
- [x] Add artifact execution, isolation, lifecycle and real-package tests.
- [ ] Repeat the release-mode Android/iOS checks on a device before the next
  compatibility release when the required server and signing environments are
  available.
