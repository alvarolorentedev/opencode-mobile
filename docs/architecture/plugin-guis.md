# Plugin GUIs

Back to the [architecture index](README.md). Decision:
[ADR 0074](../adr/0074-psychoscript-gui-host.md), superseding
[ADR 0027](../adr/0027-sandboxed-mobile-plugin-gui-host.md).

OpenCode Mobile supports the Psychoscript `./gui-experimental` package contract
introduced in OpenCode 2.6 and used by 2.6.6 remote clients. Legacy CommonJS GUI
bundles and their `MOBILE_GUI_API` profile are no longer supported.

## Transport

1. Extensions lists active plugins whose `features.gui` is true.
2. `plugin.gui({ id, include: "files" })` returns a descriptor with `directory`,
   `manifest`, `revision`, `options` and relative `files`. A cached scoped client
   sends its known `revision`; the server may then omit unchanged files.
3. `plugin-gui-service.ts` rejects legacy `code`, `filesError`, missing files,
   a changed revision without files, and failed requests with typed
   `PluginGuiError` codes.
4. `plugin-gui-package.ts` validates before anything executes:
   - only relative, canonical forward-slash paths, including SVG icons in the
     package icon directory;
   - only source (`.js`, `.jsx`, `.ts`, `.tsx`), documented assets and SVG icons;
   - at most 512 files, 2 MiB per file and 16 MiB total, counted as UTF-8 bytes;
   - a `plugin.toml` manifest, valid contract no newer than 1.22, a present entry
     module, no app half and no desktop/web-only `os` restriction.

Server absolute paths are opaque descriptors and are never opened on the device.
The file cache belongs to one scoped SDK client and plugin id, so changing
server, credentials or project cannot reuse another scope's package.

## Runtime

`plugin-gui-runtime.ts` compiles source with Sucrase, then creates an iframe with
`sandbox="allow-scripts"` and a CSP that permits no network access. The iframe
has an opaque origin and receives no credentials. `plugin-gui-sandbox.ts` runs
inside it:

- resolves only package-relative modules plus the virtual `@opencode/plugin`,
  `@opencode/ui` and `@rune/signal` imports;
- runs `plugin.defineWindow`, collects `ctx.AddPanel` registrations and invokes
  the selected panel's synchronous render callback;
- provides the documented `ui.*` constructors, `view.Memo`, `view.Handler`,
  `ctx.CreateSignal`, local locale catalogs and a scoped memory store;
- serializes a declarative tree, converting event callbacks to handler ids;
- provides `Server.RpcAsync`, current-session reads and session listing through
  the native bridge.

The parent WebView owns `plugin-gui-renderer.ts`, which builds DOM nodes with
text content and allowlisted properties only. It never inserts plugin HTML.
Unsupported nodes fail with `unsupported-component`; external image URLs are
rejected because they would bypass the plugin sandbox.

RPC calls require a declared `server-rpc` or `server-write` capability and an RPC
id in the manifest's namespace. Session reads are restricted to the routed
session. The bridge has no filesystem, process, arbitrary network or
cross-server operation. Closing or replacing the owning view removes the iframe,
listeners and rendered tree; switching panels only sends a selection message.

## Supported profile and diagnostics

The host currently renders layout, text, badges, buttons, fields, toggles,
progress, lists/tabs/selects, collapsible groups, code, plain-text Markdown,
embedded images and declarative canvas shapes. It does not implement desktop
surfaces, native terminals/browsers/editors, shaders, embeds, arbitrary
contributions or host services outside `Server`, `Sessions`, `I18n` and `Store`.
These report `unsupported-component`, `unsupported-capability`,
`unsupported-contract`, `unsupported-platform`, `manifest-invalid`,
`file-transfer-failed`, `runtime-initialization-failed`,
`plugin-execution-failed` or `rpc-connection-failed`. A valid Psychoscript
descriptor is never reported as an empty bundle.

## UI integration

The chat action sheet, deep-link screen and Mission Control retain their existing
entry points. The selected plugin and panel use the shared loader and renderer;
multiple panels use the existing switcher. Session/project navigation, retry,
close, theme selection and localized chrome stay in the native view. A retry
disposes the failed host before creating another.

## Validation

- `features/extensions/__tests__/plugin-gui-package.test.ts`: manifest, paths,
  contract, platform and transfer limits.
- `plugin-gui-service.test.ts`: descriptor classification, legacy rejection,
  revisions, scoped cache, transfer errors and cancellation.
- `plugin-gui-renderer.test.ts`: safe tree mapping, events and unsupported nodes.
- `plugin-gui-runtime.browser.test.ts`: real Chromium iframe, compiled
  TypeScript/ESM plugin, render, handler and signal-driven re-render. It is
  enabled with `OPENCODE_BROWSER_TEST=1` where Chromium is installed.
- The fake OpenCode server serves the 2.6.6 descriptor with `include=files` and
  revision-conditional file omission.

Android/iOS WebView lifecycle, Desktop Tunnel transfer and actual migrated
FlowGraph, Taskfeed and Iterchange packages still require device and real-server
validation; browser coverage does not substitute for them.
