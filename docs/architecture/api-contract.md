# API Contract

Related ADR: [0003 V2-first protocol boundary](../adr/0003-v2-first-protocol-boundary.md)

## SDK-First Preference Hierarchy

1. Native SDK utilities and capabilities that require no additional request.
2. Native typed SDK methods for server operations.
3. Existing application services and adapters for application-specific behavior.
4. Direct HTTP only when no suitable SDK capability exists, with explicit justification.
5. Custom protocol implementations and shell workarounds only as a last resort.

Reuse cached authoritative Query data and SDK events before adding requests.
Do not duplicate SDK schemas, parsers or serializers. Investigate public upstream
utility exports and their React Native compatibility before writing a local
equivalent; do not add a disproportionate dependency for a small utility. A
protocol change records which SDK utilities and methods it reuses, which
requests it adds and why, which cached data/events it reuses, and any custom
implementation with its justification.

The archive and move work packages are the current examples: the active session
list stays active-only (`archived: false`), the archived list is fetched on
demand with `session.list({ archived: true, parentID: null })`, and move
reconciliation uses `session.get` plus the native inbox rather than a custom
protocol or scheduler. `@opencode/util` is public, but its Node/Effect/npm
dependency tree is disproportionate for the three pure session-mention helpers;
the app keeps a minimal compatible local implementation instead.

## Primary Contract And Compatibility

OpenCode 2 is the primary contract, using the installed `@opencode/client` 2.4.2 SDK and its native `/api` operations. `ScopedOpencodeClient` exposes a typed subset as `api`, with explicit account, OAuth and inbox actions. Native responses, pagination cursors and events are consumed directly; no fabricated v1 response envelopes exist on this path. The experimental routes used by the app (MCP mutations, `fs.write`, session wait/instructions, generate text) first appear in OpenCode 2.3.0; earlier 2.x servers are outside the supported floor for those operations.

OpenCode 1 uses `@opencode-ai/sdk/v2/client` only within `shared/protocol/opencode/compat/v1/`. The `compatibility` extension preserves legacy behavior and v1-only operations. Transcript entries, capability options, session summaries and diagnostics are app-owned presentation models, derived in protocol helpers/services/provider selectors. Screens and components do not parse SDK records.

`buildClient()`, initial provider state, uncertain detection and PTY URLs default to v2. Probing checks `/api/info`, `/api/health` and `/global/health` concurrently. Affirmative 1.x health or path responses win, including known `/api` compatibility routes. Setup distinguishes detected, authentication-required, unknown and unreachable results, with cancellation and five-second probe timeouts. Connection discovery attempts another contract only for missing endpoints (404/405) or malformed protocol responses. Authentication, rate-limit, server and transport failures never trigger alternate-contract attempts.

The existing connection scope, storage keys and persisted DTOs remain unchanged. Hydration restores cached summaries as app summaries rather than claiming they are complete SDK sessions.

### V2-only feature policy

New capabilities that require an API surface outside the existing V1 compatibility layer are implemented for OpenCode 2 only. Until this policy changes, do not add new V1 adapters, endpoint shims, fallbacks, or V1 fake-server handlers for these capabilities. The UI hides or disables them when the active contract is V1.

V1 remains supported for existing behavior and maintenance fixes. Current examples of V2-only capabilities include composer context mentions (`@`), session shell commands (`!`), skill/reference discovery, composer autocomplete suggestions, and the OpenCode auto-model classifier call. On-device auto-routing has no API dependency and can run on either contract.

### Local V2 pairing

Manual connections can also attach per-connection custom HTTP headers, for
example Cloudflare Access service tokens (`CF-Access-Client-Id`,
`CF-Access-Client-Secret`), Authelia/oauth2-proxy cookies, or corporate proxy
credentials. They are merged into every request built for that server: probing,
SDK REST and SSE subscriptions, terminal connect-token requests, and the native
terminal WebSocket upgrade. The generated Basic `Authorization` always wins, and
framing/transport headers cannot be overridden. Header values live in secure
storage with the password; see [persisted data](./state-and-data.md#persisted-data).
Custom headers are manual-only because pairing codes and Cloud Link profiles
cannot carry them.

V2 accepts the fixed Basic-auth username `opencode`; a blank stored username
already resolves to it in the shared transport. The password may be a configured
password or a session token. See [upstream authentication](https://github.com/anomalyco/opencode/blob/v2/packages/server/src/auth.ts).

`shared/protocol/opencode/pairing.ts` accepts current `{code, urls}` QR JSON and HTTP(S)
`/auth/connect/<code>` links, including a proxy path prefix. It redeems a code via
GET with `Accept: application/json`, expects `{token}`, and returns a clean server
URL with that token as the password. It also accepts older `{urls, username:
"opencode", password}` JSON and base64 credential links at `/connect#<data>` or
`/connect?data=<data>`. See [upstream pairing](https://github.com/anomalyco/opencode/blob/v2/packages/app/src/servers/connect/pairing.ts)
and the [server contract](https://github.com/anomalyco/opencode/blob/v2/packages/protocol/src/groups/server.ts).

Payload size, code syntax, credentials and HTTP(S) addresses are validated before
requests. Distinct non-loopback addresses are tried in payload order, with a
five-second timeout per address. Redemption rejects redirects through Expo's
native transport, since React Native's XHR ignores redirect mode.
Invalid/used/expired codes can be replaced by a
new scan; loopback-only and unreachable payloads offer manual/network guidance.
Pairing secrets never become profile metadata or saved URL paths/query/hash.

## Native Client And Scoping

`shared/protocol/opencode/v2/raw.ts` constructs `OpenCode.make` with the authenticated, prefix-preserving transport. The SDK replaces URL path segments with absolute `/api` routes; a configured proxy prefix is rewritten by the shared fetch helper. A trailing `/api` is treated as the API mount, not duplicated. Blank usernames resolve to `opencode`.

Project requests carry `location: { directory }` where the native API supports it. Session/message operations use global session IDs; session listing uses the native `directory` filter and follows every cursor page, because a first page alone hides a project's older chats. The picker renders the server catalog in server order; opening a project only changes the active selection and closing is a no-op because there is no local entry. One last-opened navigation record remembers the selected server, project and optional chat; the server catalog stays the source of project existence and ordering (ADR 0081). On connect the retained placeholder runtime validates the saved target against the server, keeping it while the server still resolves it (including deep links and worktrees) and falling back to the server default location and then the most recently active project only on confirmed absence. Loading, failed and incomplete reads preserve the pending target. Adding a project boots the requested directory with `location.get` — persisting the project in the serve instance — and selects the server-resolved location (the project root for nested input, the worktree directory for a worktree). A repository can have multiple checkout directories (sibling clones and worktrees) that share one project ID; `project.list()` reports only one canonical, so session opening validates a directory through the catalog or `location.get` instead of canonical-path equality. Filesystem/PTY operations and their WebSockets remain scoped to the selected directory.

SDK success responses retain their native shapes. Failed HTTP responses preserve status and server error details for actionable UI errors and mismatch classification. No-op mutation methods are not installed for unsupported features.

## Project And Sessions

Mission Control history uses `experimental.session.stats({ from, to, project,
tools: 'none' })`. Its rolling windows use millisecond timestamps. The endpoint
returns distinct active sessions, token usage and recorded USD cost for the
requested window. See [ADR 0042](../adr/0042-mission-server-aggregates.md).

- Project catalog: `location.get()` and `project.list()`; project views retain ID, canonical path, name, VCS and sandboxes. The picker renders the server catalog in server order, so remote projects are selectable without typing a path; `location.get` still validates a path that is not opened. Stale local state cannot leak in: the server catalog remains the source of project existence and ordering, and the last-opened navigation preference is only a local selection hint validated against it. The normal catalog keeps the server's default `project.list()` behavior, which excludes archived projects. The picker can fetch `project.list({ archived: true })` on demand and keep only `time.archived` entries; this is a read-only server view, not persisted. Restore resolves the archived directory through `location.get`, which clears the marker; no endpoint archives or deletes a project on demand. Add project lists server folders with the existing `file.list` adapter against one stable add-session location and absolute folder paths, so browsing does not boot or register visited folders; V2 starts at the server filesystem root while V1 compatibility keeps its project-scoped start because it cannot list outside the location. Only the confirmed directory is resolved through `location.get`. The worktree inventory is filtered against known project canonicals, because a repository with multiple checkouts can report its own project root as a worktree; those directories cannot be removed or reset through the server.
- Sessions: `session.list()` plus `session.active()`, create/get/update/remove/fork, model/agent selection, instructions and interrupt. Native session listing is cursor-paged, so the service follows `cursor.next` (bounded, deduplicated) until the project's chats are exhausted; reading only the first page silently hides every older chat. Native active sets omit retries, so the provider preserves event-derived retry state across refreshes.
- Fork uses native `before`; revert interrupts any active execution, waits for the server to settle with `session.wait()`, then stages with `session.revert.stage()` and clears with `clear()`. V1 abort releases its session lock synchronously, so no wait endpoint is needed there. Waiting prompt cancellation uses `session.inbox.cancel({ sessionID, inboxID })`; unavailable items are a server-side no-op.
- Messages use the SDK's `message.list({ sessionID, limit: 20, order: 'desc' })` for the newest page and recovery. Each scroll toward the top or tap on **Load earlier messages** requests one older page of up to 20 records with the opaque `cursor` and no `order` override. The adapter clamps requested sizes to the SDK's 200-record maximum. V2 returns a cursor for every non-empty page, so the adapter retains it only when the server fills the requested page. Page anchors preserve durable order and read generations reject responses from before a window rewrite.
- Android reads V2 transcript and turn-diff JSON through Expo's streaming fetch with a 16 MiB decoded body limit. An oversized transcript page retries with a smaller SDK limit at the same cursor. Other failures and oversized single records propagate to the existing error state. Opening a chat waits for the transcript before resolving its turn diff, so the diff reuses the loaded page and adds no transcript request.
- Live V2 turns do not tail the page. `session.message.get({ sessionID, messageID })` reconciles the active assistant message once at turn end; page reads are reserved for open, reconnect, foreground return, rewrites and events the live reducer cannot place. A locally admitted prompt is inserted from the submitted parts, so the stored copy and its inline attachment bytes are not downloaded back. See [ADR 0050](../adr/0050-live-v2-transcript-with-reconciliation.md).
- The V2 `message.list` endpoint accepts `type` as a **single** native record type (`user`, `assistant`, `idle`, `system`, `shell`, `skill`, `synthetic`, `compaction`, `agent-switched`, `model-switched`, `location-switched`), filtered before pagination and repeated with each cursor. The app does not filter the mixed timeline because it needs both user and assistant records; the selected timeline detail decides which activity rows render, without changing what is fetched or retained. Shell records map to a synthetic shell tool detail with command, output, and exit status. Most synthetic records map to a text notice: they are visible in the transcript but are not model output, so they never feed usage accounting or read-aloud/voice playback. Background shell and subagent completions carry `metadata.source` and model-facing `<shell>`/`<subagent>` wrappers: the adapter parses the structured metadata instead of their text, folds a shell completion into the matching shell row by `shellID`, suppresses a user-shell echo when the native shell record is present, and maps a subagent completion onto its launch chip. Those background notices are excluded from pending notices. Internal prompt context (instruction loads and mode reminders) is suppressed instead of rendered. Synthetic inbox items admitted with `resume: false` follow the same rules until the next turn promotes them to a durable message. A plugin may instead post a command report as a user message with `resume: false` and namespaced metadata. The adapter treats non-empty user metadata without the composer's `displayText` marker as a plugin notice: it is excluded from the pending prompt list, included in the notice list, and mapped to an assistant synthetic record with `noticeKind: 'plugin'` when delivered. Plugin notices render with the distinct notice card and never feed usage, read-aloud, fork, revert, or session-preview text. See [ADR 0039](../adr/0039-plugin-command-reports-as-notices.md).
- Turn diffs: `session.diff({ sessionID, from: userMessageID })`; working/branch views use scoped `vcs.diff({ mode: 'working' | 'branch' })`. Native assistant snapshot files provide review navigation and filename-only fallback details. The two contracts describe a turn diff differently: v2 serves `{ file, patch, additions, deletions, status }`, while v1 serves whole-file `{ file, before, after, … }` with no patch. `shared/protocol/opencode/diff.ts` normalizes both shapes at their boundaries and rebuilds a single-hunk patch when the server exposes contents but no patch, so a v1 turn diff renders its changed lines instead of a filename with an empty body.
- Usage and plans accumulate independently of the display window. Updates to the same assistant call replace its usage entry; replay cannot double-count. Todo writes update by message ID and stay chronological when older pages arrive. Plans derive from native `todowrite` input; v1 uses its server todo endpoint.
- Context utilization uses the most recent completed call's input, cache read/write and output, rather than cumulative session totals. Model prices are converted from native USD per million tokens to the app's per-token pricing model, preserving tiers.

## Prompts, Instructions And Inbox

Native prompts use `session.prompt({ id, sessionID, text, files, agents, skills, delivery })`. The app mints one server-schema `msg_` ID per submission and reuses it for every attempt. Preparation (agent, model and the `opencode-mobile.chat-preferences` instruction entry) is a separate call; completed steps are skipped on a retry so a newer selection is never overwritten. `delivery` supports steer at a step boundary and queue/append at a later turn. A definite 4xx is rejected while keeping the input; 502, 503, 504, timeouts and transport failures are ambiguous and stay `uncertain` without automatic replay, because the server keeps no cancellation tombstone. `session.inbox.cancelled` IDs are matched to local entries and tombstoned, so a late admission cannot resurrect a cancelled prompt. A different server-returned ID is adopted but treated as a compatibility anomaly. Composer context resolves selected `@` tokens into the native `files`, `agents`, and `skills` arrays with `{ start, end, text }` mention ranges; files are server paths, not uploaded attachment bytes. File mentions are omitted from the rendered attachment tiles because their text already carries the context. See [ADR 0057](../adr/0057-stable-prompt-ids.md).

The native admission record identifies the accepted input. Completion is observed through live V2 events; the assistant message is reconciled with one read at turn end. `delivery` supports steer at a step boundary and queue/append at a later turn. Native inbox list/update/cancel operations preserve message identity, attachment bytes and pending state. Inbox transitions read only the inbox, not the transcript. V1 retains `session.promptAsync` with text/file parts and its `system` field and keeps the invalidation-and-refetch transcript path.

Attachment capability checks, 10 MB local-file limits, temporary-file cleanup and URI/base64 preparation remain app-owned. File-only messages retain attachment details. Commands use native `session.command({ name, text, files, agents, skills })` after model/agent selection; v1 receives its legacy command/arguments fields. A leading `!` uses `session.shell({ sessionID, command })` and renders the native `shell` timeline record as the existing shell activity row when the selected timeline detail includes tools. Abort uses native `session.interrupt`; title summarization is v1-only.

Native clients opt into stored media refs with the SDK's `withMediaRefs` capability header on message and inbox reads ([ADR 0065](../adr/0065-native-media-references-and-trusted-attachments.md)). When the location enables `experimental.media_blob`, those reads return `media:<sha256>` refs instead of inline bytes. A ref stays a ref in transcript state, drafts, inbox and prompt admission: the server re-admits the stored blob, and `experimental.media.get({ hash })` reads bytes only for a preview, save, share or playback. Optional upstream `bytes`, `width` and `height` fields survive normalization; known media above 25 MB is rejected before retrieval, and the buffered response is checked again afterward. Ordinary attachment admission keeps its 10 MB limit. Browsers keep inline bytes because the header forces a CORS preflight. The app never enables the server flag.

Artifacts use `experimental.artifacts.list({ sessionID })` for metadata and are read-only: `get({ artifactID })` decodes files as UTF-8 for plain-text inspection, `view({ artifactID, path })` returns sandbox-CSP bytes for a future viewer, and `artifact.updated` invalidates the project-scoped list. Only the explicit upstream disabled-config message maps to `disabled`; generic `403` is forbidden, `401` is authentication, structured missing resources stay distinct, and an unstructured missing list route means unsupported. `ArtifactInfo.url` has no provider-ownership contract, so absolute HTTP(S) links are untrusted external destinations: they require confirmation and open without connection credentials. The 200-file/200,000-character inspection limits apply after retrieval.

Session transfer uses `experimental.session.export({ sessionID, sanitize })` and `experimental.session.import({ info, messages, location })` ([ADR 0066](../adr/0066-native-session-transfer-safety.md)). The export is the native `{ info, messages }` object serialized as JSON; `sanitize` is upstream placeholder redaction. Import is V2-only, bounded to 25 MB and 5000 messages, strips permission rules, session metadata and a staged revert, accepts root sessions only, and never replaces, replays or retries automatically. Conflict (`409`) and missing-parent (`404`) results are reported to the user; transport/5xx uncertainty discards the candidate and asks the user to check the catalog. Destination identity is revalidated after admission and before navigation, so a completed import on a previous connection is reported without opening the new one. Unredacted export requires a second explicit confirmation.

## Server Plugin Commands

Related: [ADR 0025](../adr/0025-server-exposed-plugin-commands.md).

`command.list({ location: { directory } })` is the effective command catalog for
the selected server and project. It includes project/global configuration and
server plugin registrations through `ctx.command.transform()`. Names and
descriptions pass through unchanged. OpenCode resolves exact-name overrides in
registration order; Mobile neither merges source definitions nor folds names by
case. See the [upstream registry](https://github.com/anomalyco/opencode/blob/v2/packages/core/src/command.ts)
and [plugin API](https://github.com/anomalyco/opencode/blob/v2/packages/plugin/src/promise/command.ts).

Commands use the existing scoped Query partition with zero freshness, so demand
activation, foreground return and reconnection revalidate even recently read
catalogs. The connection event owner coalesces `command.updated`, config/plugin
updates and stream reconnection into scoped invalidations. Retained background
projects stay unsubscribed, and no command polling timer is added. Servers that
omit update events refresh on the next activation/resume/reconnect.

On V2 every named slash submission goes to `session.command`, even when absent
from autocomplete. Matching is server-side and case-sensitive. The name is
unchanged; argument bytes after the first whitespace separator retain quotes,
newlines and trailing spaces. Files use the existing local-file preparation and
size limit; selected mentions resolve relative to the argument text. Explicit
model/agent choices are applied before execution. Commands execute in the
session's server-side location, and plugin hooks run on that server. Rejection
restores the composer through its existing snapshot guard, with no prompt
fallback or automatic mutation retry. V1 keeps its existing known-command and
attachment prompt behavior.

Compatibility covers server-exposed plugin commands, agents, skills and tools
through their existing server capabilities, plus server-side hooks. It does not
automatically cover TUI command handlers/dialogs, desktop GUI components, or
features without a server API. Mobile loads no plugin code and promises no
universal plugin or TUI command parity. See the
[real-server fixture](../engineering/validation/server-plugins.md) for evidence
and its limits.

## Session Built-in Commands

Two client-side built-ins are available on V2: `/compact` and `/btw`. They are
not part of `command.list`; the app dispatches them before `session.command`, so
they never become ordinary prompts. A same-named server command wins, preserving
user configuration.

- `/compact` calls `session.compact({ sessionID })`. The server owns the
  compaction and emits the existing compaction events, which rebuild the
  transcript window.
- `/btw <question>` calls `session.generate({ sessionID, prompt })` with the
  TUI side-question instructions. The server answers transiently from the
  session's canonical context without tools, history mutation or a queue entry.
  OpenCode renders the answer in a local sheet; closing it discards the answer.
- Empty `/btw` input and attachments are rejected with a localized composer
  error. V1 keeps its existing behavior; no V1 adapter is added.

## Background Work, Usage And Automations

All three surfaces are V2-only and experimental. They use native SDK methods; no
raw HTTP or duplicate schemas were added.

- Background work: `experimental.job.list({ sessionID?, kind?, status?,
  descendants? })` → `JobInfo[]`; `experimental.job.cancel({ id })`; `session.background({ sessionID })`;
  `shell.output({ id, location, cursor, limit })`. `job.list` is server-wide and
  is read once per connection by the `server/jobs` Query shared by Mission
  Control and chat. The chat filters locally by the focused session family.
  `job.cancel` is native from 2.4.0; 2.3.0 exposes the inventory only. The list
  is reconciled on reconnect and foreground return, and `experimental.job.updated`
  (2.4.0+) updates the cached row in place. A shell job's cancel teardown stops the
  process; `shell.remove` is not used. Output is read on demand in bounded pages
  with the owner session's directory. See [ADR 0061](../adr/0061-background-work-ownership.md).
- Viewed receipts and Catch Up: `session.view({ sessionID, idle })` remains the
  only read-receipt mutation. Mission rows add `unread`, `archived`, `parentID`
  and `idle` from the existing session; Catch Up is a pure view over them. The
  server ignores an idle that is unknown, newer, or already viewed, so stale
  receipts are safe. See [ADR 0062](../adr/0062-catch-up-over-viewed-receipts.md).
- Usage: `experimental.usage.limits({ location? })` → `{ location, data:
  UsageLimitsInfo | null }` in 2.3.0. `null` means not signed in; the response's
  Go meters are used percent/limited/reset and its budgets are USD limits with
  scope, per, coverage and reset. The card and details share one Query per
  connection, authentication revision and location. Reads are gated on focused,
  foreground Mission with one eligible server. Credential, integration, config
  and reconnect events invalidate it. See [ADR 0069](../adr/0069-foreground-mission-usage-and-automations.md).
- Plugins: `plugin.check({ target? })` → `{ location, data: PluginInfo[] }` and
  `plugin.update({ targets })` → `void` in 2.3.0. The check response replaces the
  existing plugins Query; updates run through the extension mutex and refresh
  through `plugin.updated`. Package targets only; local plugins are never
  updated through this route.
- Automations: `experimental.automation.list/create/get/pause/resume/delete` in
  2.4.0+. Mission reads one inventory per eligible scoped server, reuses it for
  counts and rows, and refreshes it at 30-second intervals while focused and in
  the foreground. Details use an on-demand `get` in the same connection-owned
  Query cache; create, pause and resume reconcile the returned SDK record, and
  delete removes it from that inventory. The server provides no automation
  events. A `403` can mean automations are disabled or native authorization was
  not granted; stateless HTTP creation cannot answer an interactive permission
  ask. The UI shows the server error and never grants permission. Event-watch
  creation remains an authorized local-agent operation. Released SDKs do not
  expose automation update or immediate-run operations. `404/405` means the
  release does not provide automations.
- Native push and additional live activities are deferred; see
  [ADR 0064](../adr/0064-native-push-and-live-activities-deferred.md).

Failure classification is operation-specific: a job-cancel `404` on a supported
server means the job is gone, while a `404` on 2.3.0 means the route is absent; a
shell-output `404` means the output is gone; an automations `403` means disabled.
`401`/`403` authentication failures stay distinct from unavailable resources.
No new minimum server version was introduced; cancel and automations are gated
on 2.4.0 and hide on older releases.

## Auto Model Classifier

Auto model routing can use the V2 experimental classifier endpoint:

```text
POST /api/experimental/generate/text
{ prompt, model: { id, providerID, variant? } }
→ { data: { text } }
```

The app sends a constrained routing prompt and accepts only `simple`,
`standard`, or `complex`. The endpoint is V2-only and experimental, so the
OpenCode classifier option is gated by a probe. `404`/`405` marks the endpoint
unsupported; `401`/`403` marks authentication required; transport and `503`
failures remain retryable. A send-time failure leaves the prompt on the normal
default model. No V1 adapter is added. On-device routing uses the pinned GGUF
pack through `llama.rn` and is separate from this endpoint.

## Capabilities And Provider Authentication

Native discovery combines config documents, providers, models, agents and integrations. Integration catalogs keep unconnected providers addable while excluding MCP integrations. `activation: auto` is catalog policy, not proof of a connected account. Connection state derives from credentials/environment connections or enabled models. Provider models retain native IDs, including distinct variants sharing a modelID. Model reasoning support derives from compatibility and variant settings.

Native integration methods expose key/OAuth authentication and optional rich forms. The app prompt model preserves string/select/number/integer/boolean/multiselect/external fields, defaults and conditions. Environment/command methods never masquerade as key entry. Shared Console integrations may serve OAuth while the provider's direct integration accepts its API key.

`integration.connect.key`, `integration.oauth.connect/complete/status/cancel` and credential activate/remove operations own authentication. OAuth start carries automatic or code mode; automatic completion polls the server's pending/complete/failed/expired attempt state, with a fifteen-minute timeout. Cancellation invalidates in-flight reads and cancels attempts that arrive late. Connection changes reject stale results.

Account discovery uses the typed `credential.list()` operation and maps only `{ id, integrationID, label, active, value.type }` into the app account model. Credential secrets never enter the app store, Query cache, capabilities snapshot, telemetry or diagnostics; failures keep only the HTTP status. A missing credential endpoint yields no accounts. Native `config.update` only patches the global `shell` field, so provider changes still use integration operations and a capability refresh; connecting a provider refreshes actual server state.

## Extensions And Config Files

Extension management is V2-only. `config.get` supplies the project and user-global config documents and discovery directories. The app reads raw JSONC with `file.read` for project files and a fixed, path-escaped `cat` shell read for global files, applies minimal JSONC edits, and writes through `file.write`. Project config reads append a per-request cache-busting parameter so a cached pre-create 404 cannot be revalidated as a `304` against the renamed temp file's older mtime. MCP and plugin changes live in the selected `opencode.json(c)` rather than the runtime-only MCP add/remove endpoints.

Agents and commands follow the V2 loaders. New definitions default to Markdown in `.opencode/agents` / `.opencode/commands` or the global `agents` / `commands` directories. The app discovers the canonical directories plus the supported `agent` and `command` aliases (and lists `mode`/`modes` agents read-only). `agent.list` and `command.list` provide effective names and metadata but no paths, so Markdown files are discovered with a bounded, path-escaped `find` through the server shell. Existing JSONC `agents` and `commands` entries remain JSONC and are never migrated automatically. When both formats define one name, the Markdown directory entry is effective because V2 loads directory sources after config documents; the JSONC row is surfaced as overridden and edit-disabled. New names are rejected across both formats and scopes.

Every config or Markdown mutation is transactional: schema/frontmatter validation, backup, same-directory temp file, byte verification, exact previous-content check, atomic rename, read-back, and a `config.get`/`agent.list`/`command.list` reload poll. A failed replace or reload restores the backup; removed Markdown files move to a hidden `.opencode-mobile-trash` directory and are restored when reload verification fails. System/MDM config, symlinks, ambiguous global roots, missing shell support, Windows servers, and unreadable/invalid files are read-only. V2 exposes no command body, so body-only command edits are confirmed by exact file read-back and server name presence; agent instructions are confirmed through the effective `system` field. No config validation endpoint exists in V2, so validation is local YAML/JSONC/shape checking plus the post-write server reload check.

Structured extension editors serialize into the existing drafts and mutation interfaces; no endpoint or compatibility path is added. Skill edits use the YAML document codec to preserve unknown frontmatter and comments. Permission rows preserve V2 rule order and serialize to the row’s JSON/YAML format; legacy and custom shapes stay in source mode. Unchanged JSONC object models retain their original object and variant. See [ADR 0023](../adr/0023-focused-extension-editors.md).

Extension readers bind to the focused or explicit workspace through the app
core. The mutation guard checks the workspace and credential partition again
after cancelling outstanding reads and before writing extension files.

## Approvals And Forms

Native permission requests use `permission.request.list`, preserving session ID, action/resources/save, metadata and tool source. Replies use `permission.reply({ sessionID, requestID, decision })`. Saved always-allow rules use `permission.saved.list/remove`.

Unattended uses the existing V2 `session.update` with `permissions` and `metadata`. Switching it on writes one canonical allow rule and a versioned previous-rules baseline under an app-namespaced metadata key. Switching it off restores that baseline, or clears the session rules when no usable baseline exists, only while a fresh read still shows the canonical rule; if another client already changed the rules, the actual server state is left unchanged. The previous permission and metadata objects are replaced as the native API specifies, with no conditional update or field-level metadata patch, so a concurrent write in the final read-to-write window remains last-writer-wins. New Chat stages the same mode and applies it atomically in the single `session.create` call: a generated `ses_` ID, the canonical permissions and baseline metadata for that ID are sent together, and the response must confirm all three before the session is published or used for its first prompt or command. The client does not add an endpoint, evaluate policy, or modify saved permission grants. Device Auto-approve reads the same session permission data and skips exact Unattended sessions. See [ADR 0079](../adr/0079-server-side-unattended-permissions.md) and [ADR 0080](../adr/0080-three-mode-approvals-selector.md).

Native forms use `form.list` and `session.form.reply/cancel`. Global forms use the scoped project's location for listing and an encoded `x-opencode-directory` request header for reply and cancellation, matching the SDK data layer; ordinary forms retain session routing. MCP elicitation messages are shown in the question view and submission is blocked if the message is unavailable. The app question view preserves native keys, option values, conditional fields, custom answers, defaults and typed values; reply helpers convert UI answers into native `FormAnswer` values. Successful replies remove cached requests; failures retain answers for retry. Nested-session approvals retain provenance in the active chat. Activity completion requires both permission and form reads to succeed. This reuses SDK methods and existing form events and adds no requests.

## File Editing And Worktrees

Native filesystem APIs support find/list/read, with text decoding that rejects binary and malformed UTF-8. `file.read` returns raw bytes, which the project browser retains for raster-image, audio and video previews (bounded at 25 MB) and never stores as text. `file.write({ location, path, payload: Uint8Array })` saves text bytes. Downloads use the authenticated V2 `/api/fs/read/<path>?location[directory]=...` route so large archives and installers stream instead of loading into JS memory; headers carry the connection's Basic auth and gateway headers. OpenID Connect downloads use the connection transport for token renewal, redirect rejection and custom CA trust, and stream directly to a file on native. The V1 `/file/content` response has no binary bytes, so V1 binary preview/download is unavailable. Provider actions validate paths, compare current server content with the editor baseline, reject known conflicts, write and verify the exact saved text. Failure retains the editor draft and original baseline. Successful saves refresh file/VCS state; stale responses cannot replace a different connection or selected file.

The pre-read cannot prevent a concurrent edit between comparison and write: native v2 has no atomic conditional-write API. V1 retains conflict-checked VCS patch application.

Native worktree list/create/remove uses the owning project ID, while the selected location remains the worktree directory. Reset is v1-only.

Project entry rename/copy/move is V2-only and uses the existing scoped server
shell, with a fixed POSIX program and quoted positional arguments. The adapter
probes required utilities, validates each root-relative path, rejects symlink
traversal/symlink-containing trees, and stages and verifies copies. File
replacement requires a revalidated destination fingerprint; folder collisions
are rejected. Cut deletes the source only after destination verification. The
existing shell timeout applies; uncertain outcomes are never retried. See
[ADR 0012](../adr/0012-shell-mediated-project-file-actions.md) for publication
limits, including partial new directory copies and concurrent external edits.

## MCP Authentication And Runtime Lifecycle

Native MCP list/add/connect/disconnect operations use the selected location. Runtime additions remain runtime-only; the Extensions surface writes durable MCP entries to the selected project or user-global config and keeps connect/disconnect/OAuth as runtime controls. Persistent enable/disable is not exposed in the extension editor yet.

MCP controls and saved permission rules read their scoped Query entries directly.
The core records an authorization prompt with the originating workspace and its
credential partition. A connected status for that MCP server in the same
partition clears the prompt.

OAuth resolves each MCP server's exposed `integrationID`, then reads that integration's methods and invokes native OAuth connect/complete/status/cancel. The relationship is defined by the [upstream MCP implementation](https://github.com/anomalyco/opencode/blob/dev/packages/core/src/mcp/index.ts); it is never inferred from a server name.

The provider exposes grouped `mcpOAuth.methods/start/complete/wait/cancel` actions carrying the authorization mode. Settings reuses the provider authentication form dialog, supports automatic completion/code entry, cancels on dismissal or connection changes, and guards late results. Native OAuth controls appear only when the server exposes an integration ID. V1 retains remote MCP authorization URLs and code callbacks, plus its browser-open-failure alert.

## Native Client MCP Tools

Mobile exposes its opt-in `screenshot`, `speak`, and `notify` tools through
`connectClientMcp` from the installed `@opencode/client/mcp` SDK. The SDK owns
the MCP handshake, message encoding, tool listing, and reconnect backoff. It
connects to `/api/experimental/client-mcp` under the configured proxy prefix,
keeps URL query parameters, and receives `location[directory]` from the active
workspace. The app supplies native upgrade headers through the shared
`openOpenCodeWebSocket` helper and rejects redirects. OIDC refresh updates the
socket headers through the existing auth-session subscription.

This is V2-only and is enabled only for servers at version 2.1.4 or newer. An
unknown server version does not open the socket. Readiness is reported after
the server sends `notifications/initialized`; an uninitialized connection is
closed after 35 seconds. The provider runs only while the app is foregrounded
and the focused connection is online. Web does not expose Client MCP.

The feature adds no REST request and no server-state query. Screenshot session
titles use the existing connection catalog; mute rules use the existing app
store preference. Tool schemas are app-defined and bounded: screenshots need
per-call approval and are limited to eligible app routes, a 1280-pixel edge,
and 512 KiB; speech is limited to 500 characters and cannot interrupt active
conversation audio or fall back from the selected engine; local notifications
use the existing permission and per-session attention policy. The native
view-shot package is loaded only when capture is approved. These client-side
actions are not server push, and no server capability endpoint is added.
The SDK's tool context exposes the session ID but has no per-call abort signal;
the app cancels pending work when the connection runtime closes and bounds
approval and speech-start waits.

Client MCP consent and capability switches are connection-scoped workspace
preferences and default off. A manual server or credential change clears them;
a same-machine Cloud Link device-credential renewal preserves them. See
[ADR 0067](../adr/0067-native-client-mcp-tools.md) and the
[Client MCP settings behavior](../product/functional-spec.md#client-mcp-section).

## Terminals And Diagnostics

Native PTY list/create/update/remove and `pty.connect.token` use the project location. WebSocket URLs default to `/api/pty/:id/connect`, preserving ticket, cursor and `location[directory]`; v1 uses its legacy route and directory query. Browser/native socket handling, reconnection cursor resume, output buffering and input state remain shared.

Native diagnostics load server.info and MCP status. LSP and formatter diagnostics are not part of the supported V1∩V2 surface.

## Realtime And Polling

Native events are dispatched directly. Execution/legacy-native status events maintain busy/idle/retry state; message/text/reasoning/tool/inbox events schedule transcript reads; compaction/revert reconciles full windows. Capability, project, filesystem/VCS, worktree, MCP and PTY events refresh their provider-owned domains.

V1 translates events with matching semantics at `shared/protocol/opencode/compat/v1/events.ts`. Legacy message deltas, question metadata, configuration and diagnostic events retain explicit compatibility extensions. The native path never converts events to v1.

SSE reconnects with bounded backoff and reconciles sessions, pending interactions and active transcript state after recovery. Polling continues when SSE is unavailable and while busy even with a connected stream, so missed events cannot strand a prompt. Retry state keeps safety polling alive until execution resumes or completes. Completion notifications, review selections and conversation mode use app state on both contracts.

## Connector Service Management (Cloud Link)

A paired device manages the connector's exposed services directly over the tunnel, on the `server_url` origin (never a service port), using the same HTTP Basic credential as OpenCode traffic (`username = device_id`, `password = device_secret`). The control plane is not involved.

- `GET /_cloudlink/services` → `{ services: [Service, ...], server_time }` (`server_time` from revision 4)
- `PUT /_cloudlink/services/{id}` → `201` created / `200` replaced, body is the bare `Service` (`port` and `target` required when `api >= 2`), response `{ service: Service }` with stored canonical values
- `DELETE /_cloudlink/services/{id}` → `204`
- `POST /_cloudlink/services/{id}/revoke` → `200` `{ service: Service }`, clears the share and keeps the service enabled (revision 4)
- `GET /_cloudlink/version` → `{ version, api, service_ports, components?, capabilities? }`; every authenticated `/_cloudlink` reply also stamps the connector version in `x-cloudlink-connector-version`

Management API revision 3 adds the additive `components` object (`opencode` and
`cloudflared` versions). Clients gate on `api >= 2` for ports and root services
and ignore unknown additive fields. On `api >= 2` `Service` is `{ id, name, port, path: string | null, target, enabled, access: 'private' | 'public', strip_prefix }`. A service with no `path` owns its port root, so apps that emit absolute URLs, cookies, redirects and WebSockets work untouched; services with a `path` share a port and keep prefix stripping plus path-absolute redirect re-prefixing. `port` must be one of `service_ports`; a root service needs a fully free port, a path service may share only a root-free port, `port`/`path` pairs are unique, and at most 16 services exist. Omitted PUT fields default to `name = id`, `path = null`, `enabled = false`, `access = 'private'`, `strip_prefix = true`. Links are `https://<host>:<port>/` for root services and `https://<host>:<port><path>/` for path services.

Management API revision 4 (connector 0.20.0) adds connector-enforced sharing and
is gated on `capabilities` containing `service-access-v1`, never on the release
string ([ADR 0041](../adr/0041-connector-enforced-service-access.md)):

- `version` reports `"api": 4` and `"capabilities": ["service-access-v1"]`.
- A service may carry `access_policy: { mode: 'private' | 'public' | 'password', expires_at: Unix seconds | null, expired: boolean, password_set: boolean, share_token: string | null, revision: number }`. It is omitted for legacy services, where `access` stays the source of truth; where it exists, `access` is only a legacy projection (`private` stays `private`, `public`/`password` report `public`) and the real mode comes from `mode`.
- `GET /_cloudlink/services` adds `server_time` in Unix seconds. Countdowns and computed deadlines anchor on it, advanced by the local time since the list arrived, not on the phone clock.
- `PUT` accepts an optional `access_policy: { mode, expires_at?, password? }`. `expires_at` is absolute Unix seconds; `null`/omitted means no expiration and it is only valid for `public`/`password`. `password` is write-only: omit it to keep the stored password, include it to replace it, and selecting `private`/`public` removes protection. `share_token`, `revision`, `expired` and `password_set` are connector-managed and ignored if sent. Passwords are never returned by any response.
- A `409` `{ "error": "connector_update_required", "message": ... }` means a client without the capability tried to edit a protected service; the app shows the connector message and does not retry without a policy.
- `POST /_cloudlink/services/{id}/revoke` clears password, expiration and share token, sets `mode` to `private`, keeps `enabled` and the target, and is idempotent.
- Share URLs are the service link plus `?cl_share=<share_token>`; the connector validates it, strips it before forwarding and exchanges it for a session cookie. Existing links keep working across an extension and stop permanently after revocation.

The app never sends `access_policy` to a connector without the capability, and
never rewrites a stored policy with a legacy body: that is exactly what would
silently clear a password, deadline or token. Older connectors keep the
pre-policy contract unchanged — `{ services }` without `server_time`, no
`capabilities`, `access` authoritative — so a legacy service edited by name or
target stays legacy and never mints a token.

Management API revision 1 and pre-version connectors keep the legacy path-only surface on `:8443`: listed services carry an implicit `port`, links stay `https://<host>:8443<path>/`, and the PUT body omits `port`. A `404` on the version endpoint without the version header means an unknown older connector: the app warns and stays in legacy mode. Root services and the port picker require `api >= 2` and otherwise show a non-blocking update hint. Errors are `400` invalid, `401` unauthorized, `404` unknown id, `405` method, `409` protected-service conflict, `413` too large, `415` wrong content type and `429` rate limited; the app shows the connector's message and never branches on its wording. The list reflects connector-side (tray/CLI) edits, so the Settings surface re-fetches on open.

Client code and the validation mirror live in `shared/contracts/service-management.ts` and `shared/contracts/service-access.ts`; the provider exposes it through the connection domain (`useConnection().services`). The provider resolves the target machine from the active Cloud Link connection or a saved Cloud Link profile, so management keeps working while another connection is active and links use the target machine's own origin. See the connector repository's frozen service-management protocol documentation → "Service management API (device-authenticated)".

## Cloud Link Sessions and Device Credentials

The control plane classifies sessions server-side as `web`, `mobile` or
`legacy`; the app never sends a kind. `POST /v1/pairings/:id/claim` and
`POST /v1/machines/:id/access` return the connection profile. A claim may omit
`device_id`, `device_secret` and `expires_at`; that is valid and the app must
recover through the store proof and machine access. Access always returns a
rotated device credential and the same profile shape.

`POST /v1/machines/:id/access` accepts either the session bearer or HTTP Basic
`device_id:device_secret`. Basic always works with a valid stored credential.
A Bearer request from a legacy session may return:

```json
{ "error": "legacy session requires device credential step-up", "code": "legacy_session_step_up_required" }
```

The app retries that request once with Basic. A missing credential falls back to
the session bearer. A rejected `401` device credential, or a session that cannot
renew access, silently claims the stored store proof at
`POST /v1/subscriptions/claim` and retries access with the resulting mobile
session. `503` and transient `409` responses use bounded backoff. Deployment
deadlines are control-plane configuration; the client handles the runtime code
and hardcodes no dates.

A response may carry a replacement `machine_id`, `server_url` or hostname when an
old connector cannot prove tunnel ownership. The app persists the replacement
atomically and removes the retired profile. The old `machine_id` is not required
to match for access, and a changed hostname is not rejected.


Claim and machine-access responses may include an optional `activation` object:

```json
{
  "state": "pending_approval | tunnel_starting | ready",
  "retry_after_ms": 2000,
  "expires_at": "RFC3339",
  "ready_at": "RFC3339"
}
```

`expires_at` and `ready_at` are optional; `expires_at` is used for pairing
approval deadlines and `ready_at` is present when ready. Older control planes and
connectors omit the field entirely, and the app keeps the pre-existing 1033
activation path. The app must not require it or add request headers.

Read-only polling endpoints, authenticated with the CloudLink user bearer:

- `GET /v1/pairings/:id/activation`
- `GET /v1/machines/:id/activation`

Both return the activation object with `200`; optional `?wait_ms=20000` holds the
request until the state changes or the wait expires. Errors are `401` invalid
session, `403` exact `no active subscription`, `404` unknown/other owner, `409`
expired/declined/being provisioned/unsupported, and `429` rate limited. Polling
never rotates the device credential; the app must not poll machine access for
activation.

The connector-only `POST /v1/machines/:id/ready` reports readiness with the
machine tunnel token. The app must never call it.

The machine DNS record is created and awaited before claim/access returns
`server_url`, including access on an already-active machine. A hostname resolved
before provisioning can be cached as NXDOMAIN for the zone SOA minimum; the app
must not resolve it before claim/access exposes it. See
[Cloud Link](../product/cloud-link.md#connector-and-control-plane-dependencies).

## Compatibility-only Features And Validation

Sharing, archive/restore, title summarization, general config writes, persistent MCP enablement, worktree reset, and LSP/formatter diagnostics are not supported on V1 because they have no V2 equivalent.

The default fake server and Playwright backend are native v2. Canonical native fixtures are translated/extended at the v1 fake boundary; filesystem and terminal infrastructure is version-neutral. Static architecture checks prohibit production v1 SDK imports outside compatibility. CI runs `test:ci:static`, `test:fake-server:self` and critical smoke on every push; the tag release runs the full `test:e2e:web` suite plus native artifact verification. Android development and real-server/device acceptance cover editing, OAuth, reconnects and terminals. Changed fake-server/E2E contracts require explicit human validation under AGENTS.md.

## Agent selection

The normalized catalog and `AgentOption` preserve optional mode/hidden metadata
without inventing defaults. Primary selection requires explicit `primary`/`all`
and `hidden !== true`, following OpenCode V2's effective registry semantics.
Disabled agents are removed upstream before listing; there is no runtime disabled
field to reconstruct. The full catalog remains available for server-owned work;
mention suggestions hide hidden agents but retain visible subagents.

`default_agent` is typed and retained through V2 configuration normalization
(last explicit document value) and cached capability snapshots. Prompt and slash
command actions resolve the eligible selection before execution; an empty or
unverifiable catalog blocks execution without discarding the draft. Old V1
servers omitting mode cannot establish eligibility; no name-based inference or
new compatibility adapter is used. See [ADR 0026](../adr/0026-metadata-driven-agent-selection.md).
