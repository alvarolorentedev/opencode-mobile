# Plugin GUIs

Back to the [architecture index](README.md). Decisions:
[ADR 0074](../adr/0074-psychoscript-gui-host.md) (superseding
[ADR 0027](../adr/0027-sandboxed-mobile-plugin-gui-host.md)),
[ADR 0075](../adr/0075-generated-psychoscript-sandbox-artifact.md) and
[ADR 0076](../adr/0076-incremental-psychoscript-rendering-and-cache.md).

OpenCode Mobile supports the Psychoscript `./gui-experimental` package contract
introduced in OpenCode 2.6 and used by 2.6.6 remote clients (contract 1.22).
Legacy CommonJS GUI bundles and their `MOBILE_GUI_API` profile are no longer
supported.

## Transport and package validation

1. Extensions lists active plugins whose `features.gui` is true.
2. `plugin.gui({ id, include: "files" })` returns a descriptor with `directory`,
   `manifest`, `revision`, `options` and relative `files`. A cached scoped client
   sends its known `revision`; the server may then omit unchanged files.
3. `plugin-gui-service.ts` rejects legacy `code`, `filesError`, missing files,
   a changed revision without files, and failed requests with typed
   `PluginGuiError` codes. Validated packages live in a bounded per-scoped-client
   cache (8 entries / 24 MiB). Concurrent reads for the same client and plugin
   share one request; obsolete callers abort it only when the last waiter
   cancels, and retrieval has an explicit 20 s deadline. A cache-first read
   returns the validated package immediately while background validation still
   sends the cached revision and reloads the window runtime only when the
   revision, options or app entry actually changes.
4. `plugin-gui-package.ts` validates before anything executes:
   - only relative, canonical forward-slash paths, including SVG icons in the
     package icon directory;
   - only source (`.js`, `.jsx`, `.ts`, `.tsx`, `.cjs`, `.mjs`), documented assets and SVG icons;
   - at most 512 files, 2 MiB per file and 16 MiB total, counted as UTF-8 bytes;
   - a `plugin.toml` manifest, valid contract no newer than 1.22, a present
     `entry` window module and an optional present `app` module validated with
     the same path, extension, existence and size rules;
   - no desktop/web-only `os` restriction.

Server absolute paths are opaque descriptors and are never opened on the device.
The package cache belongs to one scoped SDK client and plugin id, so changing
server, credentials or project cannot reuse another scope's package. Compiled
source modules are shared between app and window halves only for identical
plugin revision plus content fingerprint, so unchanged packages are not
recompiled when tabs reopen; the compiled cache is bounded to 16 packages.

## Runtime and lifecycle

`plugin-gui-runtime.ts` compiles source modules with Sucrase and runs windows
in an opaque-origin iframe with `sandbox="allow-scripts"` and a no-network CSP.
`plugin-gui-app-runtime.ts` runs application halves in the same kind of iframe,
inside one background DOM WebView owned by the application shell. Plugin code
never enters the React Native realm or receives server credentials. The
validated declarative tree is mounted in trusted DOM through React DOM
(`createRoot`/`flushSync`), so updates preserve element identity, keys, scroll
position, focus, selection and partially entered field values; obsolete DOM and
event handlers are removed by React.

The sandbox coalesces render requests into one microtask per window runtime,
ignores identical merged host-state snapshots, keeps a persistent bounded
`view.Memo` cache and reuses handler ids for identical functions. Handler and
editor registries are bounded (512 entries) with oldest-entry eviction.
Host-side host-state sends are suppressed when the snapshot is unchanged. A
panel that has rendered keeps its last valid DOM through background refresh and
transient runtime/bridge errors; only fatal initialization or package failures
replace it, and a small unobtrusive spinner indicates background validation.

### Window halves

`PluginGuiView`/`PluginGuiDom` run the window entry (`entry`, default `init.js`)
inside the mounted panel view. Opening a panel creates one window runtime;
closing or replacing the panel disposes its iframe, host subscriptions, pending
requests, timers and contributions with `Disposing("window-close")`. Multiple
panels and panel switches do not create application-half runtimes. Runtime
identity is derived only from the installation/connection scope, plugin id,
package revision, half and project/session directory; host state, catalogs,
connection health, events, callbacks, locale and object identity update the
existing runtime rather than recreating it. Window runtimes are recreated from
the package and compiled-module caches on reopen instead of being retained
hidden.

Mission Control panel hosts pass a workspace target even when no chat session
is selected (`session.id` is empty, `directory` is the target project). Global
services use that server/project context rather than fabricating a session id.

### Application halves

`PluginGuiAppRuntime` is mounted once by `WorkspaceProvider` and uses one generic
`usePluginGuiAppRuntime` manager for every enabled connection:

- application instances are keyed by connection/installation plus plugin id,
  with `authRevision` and package `revision` tracked separately;
- each connection can host its own installation, and its `Servers`/`Server`
  services only expose that server context (server-specific state is isolated);
- one instance is created per connected server installation, not per panel,
  tab or chat selection;
- plugin updates/reloads dispose the old runtime (`Disposing("reload")`) and
  start one with the new revision; removal, disable, logout/auth-revision
  changes and connection removal dispose it (`Disposing("disable")`);
- backgrounded applications pause wrapped timers through the app sandbox and
  reschedule them on foreground return; there is no permanent background
  service keeping arbitrary plugin timers alive;
- app runtime failures are captured and surfaced as a persistent host toast,
  while the affected runtime remains isolated from other plugins.

### Context and services

`psychoscriptSandbox` supports `plugin.defineWindow` and `plugin.defineApp`
with separate allowed service sets. `GetService` fails closed with
`unsupported-component` instead of returning a no-op proxy. Signals implement
`Connect`, `Once`, `Wait`, `Fire`, `Version` and connection `Disconnect`; host
signals unsubscribe when their last listener disconnects or the half disposes.
`CreateEditor`, `Context.Disposing`, `FocusChanged` and task timers follow the
documented synchronous/asynchronous contracts (including `task.wait` /
`task.delay` seconds).

Implemented host services and methods used by current packages:

| Service | Implemented | Notes |
| --- | --- | --- |
| `Server` | `RequestAsync`, `RpcAsync`, `OnEvent`, `EncodeUri`, `Version`, `IsLocal`, `IsLive`, `CanWrite`, `Connected`, `PairAsync` | Requests use the scoped connection client, explicit `server`/`directory`, V2 endpoints, capability checks and path-origin validation. Non-GET/HEAD requires `server-write`; RPC requires `server-rpc`/`server-write` and the plugin id namespace. `RpcAsync` delegates to the scoped SDK RPC transport (`{ input }`, or `{}` without arguments) and returns the upstream `ServerResponse` shape (`ok`, `status`, `json`, `text`, `error`) with the `{ output }` envelope intact. |
| `Servers` | `List`, `Current`, `Health`, `Connect`, `Endpoint`, `Changed` | Window halves see enabled mobile connections; app halves see only their owning server installation. `Connect` requires `servers`. |
| `Sessions` | `Get`, `List`, `Routed`, `Open`, `SetOwner`, `Changed`, `RoutedChanged` | Synchronous views come from the existing session catalogs, not fabricated sessions. `Get/List` accept explicit server (`*` for all in window halves) and directory filters. Owner markers merge by plugin id in app state and appear on chat and Mission Control rows. |
| `Toast` | `Show`, `Info`, `Success`, `Error` | Persistent/auto-dismiss toasts, action handlers and dismiss/update handles use the shared mobile host overlay. |
| `Dialog` | `ConfirmAsync`, `AlertAsync`, `PromptAsync`, `SelectAsync` | Mobile modal host; `Open`/plugin-authored dialogs remain unsupported and fail closed. |
| `Tabs` | `List`, `Open`, `Changed` | `Open` navigates to the validated session on its server; tab-strip-only operations fail closed as desktop-only. |
| `Layout` | `OpenPanel`, `TogglePanel`, `ClosePanel`, `PanelState`, `OpenSettings`, `Narrow` | `OpenPanel` routes to the generic plugin screen with the target connection/project/session; desktop pane sizing/focus APIs are desktop-only. |
| `Notifications` | `Notify` | Uses the existing local notification infrastructure and session policies, deduplicates declared ids, carries server/project/session routing and callback identity, respects permission/sound settings, and never includes credentials. Works without an open panel while the app runtime is active. Terminated-app delivery is not claimed. |
| `System` | `OpenExternal`, `CopyText`, `Now`, `UtcOffset`, `RandomId`, `ClipboardTextAsync` | `ClipboardTextAsync` requires `clipboard-read`; file-manager reveal/open-path remain desktop-only. |
| `Console` | `Log`, `Warn`, `Error`, `Lines`, `Clear` | Writes through the plugin console prefix and keeps bounded local lines. `Eval` is desktop/local-only and fails closed. |
| `App` | `Version`, `Channel`, `Platform`, `Locale`, `LocaleChanged`, `Route`, `RouteChanged`, `VisibilityChanged`, `ReducedMotion`, `PluginOptions`, `SetBadge`, `Announce` | Route/visibility/locale updates flow from host state. Desktop data directories and process info remain unavailable on mobile. |
| `Composer` | `Active`, `Directory`, `IsEmpty` | Read-only mobile equivalents from route/session state. |
| `Qr` | `Encode` | Returns a `qr:` icon reference rendered as a real QR matrix in the trusted renderer (byte mode, EC L, versions 1-10). |
| `I18n` | `T`, `Has`, `Locale`, `Direction`, `Plural`, `Number`, `Changed` | Uses package `locales/*.json` and locale fallback; plural categories use `Intl.PluralRules`. |
| `Store` | `Value`, `SessionValue`, `Memory`, `Changed` | Runtime-local reactive values; cross-half/restart SQLite persistence is not claimed. |
| `ctx` | `CreateSignal`, `CreateEditor`, `BindHotState`, `Disposing`, `FocusChanged`, contributions | Panels render; unsupported desktop-only contributions return handles and emit a host console diagnostic instead of crashing the panel. |

UI nodes rendered safely by the declarative DOM renderer include layout/text,
buttons, badges, pills, fields bound to editors, switches/checkboxes/radios,
progress, tabs/segmented controls, selects, collapsible sections, settings
rows/lists, virtual-list row windows, tables, sliders, code/markdown text,
embedded data images, canvas shapes and QR icons. Native/desktop nodes
(`terminalSurface`, `browserSurface`, `codeView`, `diffView`, `fileTree`,
`shader`, `embed`, `perfChart`, `office*`, etc.) remain unsupported and report
`unsupported-component`; remote image URLs are rejected.

## Initialization diagnostics and security

The iframe document inlines `plugin-gui-sandbox-artifact.ts`, a generated
self-contained sandbox artifact produced by `scripts/gen-plugin-sandbox.mjs`.
The artifact carries the whole sandbox closure and a `window.__opencodePsychoscriptBootstrap(cfg)`
initialization interface; the application never serializes functions from its
own compiled bundle. The document also installs bootstrap error/unhandled-
rejection forwarding. The host reports manifest, compile, initialization,
render, bridge and serialization failures with typed `PluginGuiError` codes,
including the failing stage, plugin id/revision, half, error name/message/stack
and app version (sanitized before display). A window remains in loading only
until its first meaningful render; stage-specific bounded timeouts distinguish
bootstrap, panel registration and first render, produce a retryable error
instead of a blank panel, and an empty panel produces an explicit no-panel
state. The renderer mounts as soon as a bundle is available; the loading
spinner is an overlay, never a condition that prevents the renderer from
mounting.

The iframe has an opaque origin, no network access and no credentials. Host
requests are capability-checked in both sandbox and native host, RPC ids are
namespace-checked, server paths must stay on the configured server origin,
extra headers ignore authorization/hop-by-hop names, and server/project context
stays scoped to the owning connection. All subscriptions, timers, callbacks,
session owners, notification callbacks and pending UI requests are disposed
with their owning runtime.

A missing plugin module diagnostic names the importing module, requested path
and plugin revision, and states whether the extension is excluded by upstream
OpenCode 2.6.6 GUI file transfer (`.cjs`/`.mjs` are not transferred). The host
never retrieves arbitrary remote filesystem paths. Upstream's transfer contract
is authoritative; already-transferred `.cjs`/`.mjs` files remain accepted by the
mobile validator.

`features/extensions/model/plugin-gui-diagnostics.ts` keeps lightweight
counters for package retrieval/cache, module compilation/cache, window/app host
creation and disposal, sandbox setup and disposal, host-state messages,
render requests/commits/suppression, first meaningful render, RPC timing and
maximum handler registry size. Tests assert the bounds and scheduling
invariants; counters are also available for device profiling.

## Compatibility profile and known unsupported features

The host is plugin-agnostic: packages and their module graphs are loaded from the
installed server revision at runtime, with no per-plugin code paths or bundled
plugin sources. Contract-1.22 window and optional app halves share the same
generic service, renderer and lifecycle implementation.

Still unsupported or desktop-only (reported rather than silently no-op where a
method/contribution is invoked): desktop pane sizing/focus/tab-strip control,
plugin-authored modal dialogs and popovers, native menus/titlebar/composer
pill/slot surfaces, native terminals/browsers/editors/diff/file-tree views,
shaders/embeds, process spawning/Askpass, workspace file IO, secrets, audio/
video, updater/diagnostics/plugins admin, persistent `Store` across halves or
restarts, cross-window `Contracts`/registries, `Console.Eval` and auxiliary
windows. `Notifications` are local notifications while JS is alive; Android/iOS
terminated delivery and browser/device WebView behavior still require device
verification.

## UI integration

The chat action sheet, deep-link screen, Mission Control workspace and the
global plugin screen retain their existing entry points. Multiple panels use
the shared switcher. The global app runtime host and overlay are mounted once at
the application shell; navigation, retry, close, theme selection and localized
chrome stay in native views. Retry disposes the failed host before creating
another. Session owner badges appear in Chat Library and Mission Control rows,
and `hideFromList` removes the row from the Chat Library.

## Validation

- `features/extensions/__tests__/plugin-gui-package.test.ts`: manifest/path,
  contract, app entry, platform and transfer limits.
- `plugin-gui-service.test.ts`: descriptor classification, revisions, scoped
  cache, transfer errors and cancellation.
- `plugin-gui-app-runtime.test.tsx`: per-server app instances, exactly-once
  creation, revision reloads, connection removal and foreground visibility.
- `plugin-gui-host.test.ts`: server routing/isolation/RPC, subscriptions,
  ownership isolation, notifications, dialogs/toasts, external links and
  diagnostics.
- `plugin-gui-host-state.test.ts`: canonical current-server identity, connection
  reconciliation, explicit directories, session routing and application-half
  scoping.
- `plugin-gui-renderer.test.ts`: safe tree mapping, events, QR, unsupported
  nodes, incremental DOM identity, scroll/focus/selection preservation and last
  valid content retention.
- `plugin-gui-view.test.tsx`: mounts the real `PluginGuiView`, proves the
  renderer mounts while initializing, completes on first render, cancels the
  timeout, retries with a fresh runtime, ignores stale callbacks, keeps cached
  content during background validation and transient failures, and reloads only
  on a changed revision.
- `plugin-gui-dom.test.tsx`, `plugin-gui-window-host.test.tsx`: prove runtime
  identity survives host-state, event, callback, locale, title and object
  identity updates while revision/connection/project changes dispose and replace
  the runtime.
- `plugin-gui-sandbox-artifact.test.ts`: regenerates and compares the checked-in
  artifact (`npm run gen:plugin-sandbox -- --check`), then executes it with no
  application scope for app/window halves, module loading, rendering, host calls,
  disposal, unchanged host-state suppression, signal coalescing, persistent Memo
  reuse, handler bounds and missing-module diagnostics.
- `plugin-gui-service.test.ts`: descriptor classification, revisions, scoped
  bounded cache, concurrent request dedupe, cancellation, retrieval deadline,
  cache-first reads and transfer errors.
- `plugin-gui-real-packages.browser.test.ts` (gated by
  `OPENCODE_REAL_PLUGIN_TEST=1` plus `OPENCODE_FLOWGRAPH_GUI`,
  `OPENCODE_TASKFEED_GUI` and `OPENCODE_CLOUD_LINK_GUI` checkouts): pinned
  FlowGraph, Taskfeed (window and app halves) and Iterchange packages, including
  identical-host-state suppression and first-render timing.
- `features/notifications/__tests__/plugin-notification.test.ts`: dedupe,
  policy/permission/sound handling and click callbacks.
- `plugin-gui-runtime.browser.test.ts` (`OPENCODE_BROWSER_TEST=1`): Chromium
  iframe rendering, host bridge, arbitrary inline module loading and timer
  suspension. Device WebView lifecycle, real OpenCode 2.6.6 servers, Desktop
  Tunnel and Android/iOS release smoke checks still require device validation.
