# ADR 0074: Psychoscript GUI host for mobile

- Status: Accepted
- Date: 2026-12-20
- Deciders: maintainers
- Supersedes: [ADR 0027](0027-sandboxed-mobile-plugin-gui-host.md)
- Related: [plugin GUIs](../architecture/plugin-guis.md), [feature boundaries](../architecture/feature-boundaries.md), [API contract](../architecture/api-contract.md)

## Context

OpenCode 2.6 replaced the experimental CommonJS GUI bundle with Psychoscript GUI
packages. `GET /api/plugin/gui` returns a manifest descriptor plus relative files
when `include=files` is requested; it no longer returns executable `code`.
OpenCode 2.6.6 adds revision-conditional transfer for remote and Web clients.

The legacy host evaluated third-party CommonJS in a WebView and supplied a
SolidJS compatibility layer. Keeping that path would preserve an API upstream
has withdrawn and would leave two unrelated security and rendering models.

OpenCode Desktop runs Psychoscript inside its Rust/Rune plugin host. The Web
build includes that host as part of a large wasm application with WebGPU and
desktop services. Neither is a standalone mobile renderer. The published
`@opencode/plugin` package supplies authoring types and the manifest JSON schema,
not a browser runtime.

## Decision

Support only the Psychoscript contract, starting at OpenCode 2.6.6. Remove the
CommonJS loader, Solid shim and `MOBILE_GUI_API` profile.

1. The native transport requests `include=files`, sends the cached revision for
   the same scoped client, validates paths, extensions, manifest, contract and
   the 512-file / 2 MiB / 16 MiB limits, and keeps transferred files in a cache
   keyed by client and plugin. Server absolute paths are never mobile paths.
2. A dedicated WebView host compiles documented source modules, then runs them
   in an opaque-origin iframe with scripts only and a no-network CSP. Plugin
   code never enters the React Native realm or receives server credentials.
3. The iframe provides the window API, `ui.*` constructors and a narrow host
   bridge. It returns a declarative tree and handler ids, never HTML.
4. Trusted code in the parent WebView renders supported nodes with DOM APIs.
   RPC calls require the manifest capability and the manifest id namespace;
   session reads are limited to the routed session. Unsupported components,
   services and capabilities fail with a typed diagnostic.
5. One host serves every plugin. Panels, chat selection and Mission Control use
   the same transport and renderer. Disposing the owning view destroys the
   iframe and pending bridge calls.

An amendment on 2026-12-20 extended the same sandboxed host to optional
application halves (`plugin.toml` `app`) and the generic services used by
contract-1.22 plugins: one global app runtime per server installation/plugin
revision, separate from panel windows; a capability-checked bridge for server
requests/RPC/events, session catalogs/ownership, tabs/layout navigation,
toasts/dialogs, local plugin notifications with deduplication/policy routing,
system/clipboard actions, console, QR and editors. Application runtimes are
mounted once by the workspace runtime, suspended on background and disposed on
update/disable/logout/connection removal. See
[plugin GUIs](../architecture/plugin-guis.md) for the implemented compatibility
profile, remaining desktop-only surface and validation.

The host remains an intentionally documented compatibility profile, not a port
of every desktop service. Desktop-only services and unsupported contributions
fail closed or report typed diagnostics instead of degrading silently.

## Consequences

- Older servers and unmigrated legacy GUI bundles show an unsupported-contract
  diagnostic; there is no fallback path.
- The host tracks Psychoscript 1.x, currently contract 1.22. Supporting a new
  UI node or host service requires an explicit generic addition and tests.
- TypeScript and JSX transformation, manifest parsing and the declarative DOM
  renderer are mobile-owned compatibility code. Upstream types/schema remain
  the contract reference.
- The iframe plus no-network CSP is a real browser isolation boundary, unlike
  monkeypatching network globals in the plugin's own realm. Device WebView
  behaviour still requires Android and iOS verification.
- Plugins using still-unsupported desktop services fail with a typed diagnostic
  (or a host console diagnostic for decorative desktop-only contributions)
  instead of preventing a functional mobile panel from rendering.

## Alternatives considered

- **Keep the legacy CommonJS host alongside Psychoscript:** rejected. Upstream
  withdrew the experimental API, and maintaining a separate Solid runtime would
  add an obsolete renderer and security model without serving migrated plugins.
- **Embed OpenCode Web or its wasm host:** rejected. It is the desktop
  application, not a standalone renderer, and depends on a much larger runtime
  and platform surface than the mobile host can responsibly ship.
- **Run plugin modules in the React Native realm:** rejected. That exposes app
  state, credentials and native modules to untrusted third-party code.
- **Write a Psychoscript interpreter:** rejected. The documented contract is
  JavaScript modules producing a declarative UI tree; a browser engine already
  provides the execution semantics. The mobile-owned pieces are only module
  loading, the documented host bindings and a declarative DOM renderer.
