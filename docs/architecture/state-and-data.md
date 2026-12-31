# State And Data Model

Implementation locations follow [feature boundaries](feature-boundaries.md) and [ADR 0052](../adr/0052-explicit-overlay-dependencies.md). `runtime/` owns cross-feature state and lifecycle composition; Settings and Onboarding compose public feature UI.

Related ADRs: [0014 scoped server data and lifecycles](../adr/0014-server-data-and-explicit-lifecycles.md), [0051 app core state tiers](../adr/0051-app-core-state-tiers.md), [0052 feature ownership and overlay dependencies](../adr/0052-explicit-overlay-dependencies.md)

## Read by task

| Task | Read |
| --- | --- |
| Understand ownership | [State Ownership Overview](#state-ownership-overview) |
| Change connection or preferences | [Connection And Environment State](#connection-and-environment-state), [Capabilities And Preferences State](#capabilities-and-preferences-state), [Persisted Data](#persisted-data) |
| Change projects or sessions | [Project And Session Identity State](#project-and-session-identity-state), [Session Content Caches](#session-content-caches) |
| Change transcript shaping | [Message And Transcript Transformation](#message-and-transcript-transformation), [Derived Data](#derived-data) |
| Change terminal or conversation mode | [Terminal State](#terminal-state), [Conversation State](#conversation-state) |
| Change realtime recovery | [Realtime Recovery Ownership](#realtime-recovery-ownership) |
| Check invariants | [Important Data Invariants](#important-data-invariants) |

## State Ownership Overview

The app store owns the connection registry, focus and preferences.
`WorkspaceProvider` coordinates persistence and route demand. The app core
starts one manager per enabled connection for probing, recovery, credential
renewal and the shared event stream. Connection presentation reads settings
from the app store and lifecycle state from the manager. The app shell supplies
the shared profile, setup and service controls once. Query owns the shared
session catalog and routine server responses. Feature hooks select scoped
facts from Query and the app store. The core binds commands and reconciliation
for each retained project key to the connection manager's realtime scopes.
Catalog projections are published once per connection revision through the
app store's catalog action; the root selects only entries matching the current
connection revision. There is no provider-local publication state.

The workspace commands in `runtime/core/commands/workspace.ts` register project
demand and wait for a matching realtime binding before opening a chat. They
own navigation cancellation, chat and worktree creation, and independent
terminal and inspection targets. A newer navigation cancels an older external
link before it can change focus.

Worktree mutations use the owning project service. Creating a worktree chat
gets the guarded root client from the connection manager, creates the worktree,
then creates and opens the chat in the returned checkout.

Project headers and pickers derive their rows from the scoped location,
connection catalog, worktree and VCS Query entries. The app store supplies
the selected directory and the connection manager supplies its lifecycle.
The worktree picker binds its refresh and remove actions to the same scoped
client as its Query reads.
One app-core clipboard controller follows the connection registry, serializes
file mutations per connection, and clears staged entries when their settings
change or the connection is disabled.
The Projects screen reads file and VCS results from its scoped Query entries.
Browser and preview state belong to the scoped client, and each file open
has a request token. Clipboard writes invalidate reads for detached roots.
Catalog location and add-project actions run in the Projects service. A change
to the workspace generation invalidates an outstanding location result. File
and project status refreshes bind directly to the scoped Query keys.

Navigation, the share picker and Chat Library read project and session
selection from the app store. Session presentation selects the active row
from the scoped Query list, and library polling reads visibility from the store.
Navigation waits for the action binding to match the selected directory and
credential revision before opening a session.
Session navigation checks the catalog and project lists in the current
credential partition. Library and share views consume the connection catalog
once per server.
Chat and plugin session views select the scoped lists from Query. Library
edits call the scoped session commands and favorites update the app store
using the owning connection scope.
The workspace picker and library enumerate the same connected project
partitions. The library and share picker passively observe cached project lists.
Session opening and creation bind directly to the core commands. The library
sets its visibility on the selected workspace so connection catalog polling
runs while the library is open and the route is foregrounded.

Session selection and startup bootstrap use the scoped app-core command in
`runtime/core/commands/session-navigation.ts`. Explicit selection commits
before transcript hydration and cancels any in-flight bootstrap for that
workspace.

State is split into seven practical domains:

1. connection and environment state
2. project and session identity state
3. session content caches
4. capability and preference state
5. conversation mode state
6. notification tracking support state
7. terminal state

## State tiers

[ADR 0051](../adr/0051-app-core-state-tiers.md) splits ownership by source of truth:

- **Server facts live in TanStack Query only.** A response must not be mirrored
  into another store. Session lists and statuses are Query resources: a project
  list is keyed by directory, and the status map is connection-wide. The status
  map has one writer; project views select from it instead of keeping a copy.
- **Device facts live in the app store** (`runtime/core/store.ts`): connection
  records and focus, selection, preferences, favorites, hidden projects, drafts
  and scroll, prompt admission, conversation and terminal state. One store
  instance per app core; commands are plain functions and React reads selectors.
- `runtime/core/create-app-core.ts` is the only app composition root. A
  workspace is a key, not a React provider subtree. Feature hooks select the
  focused or scoped values from the core; there is no per-domain context tree.

Do not add a third store, a DI container, Redux or XState. Redux, Redux Toolkit
and XState remain retired dependencies.

## Routine server reads

`shared/server-data/` defines the canonical Query options. Do not mirror these
responses into React state or add another cache in a service:

| Data | Query resource / owner |
| --- | --- |
| Project catalog | Connection-wide `projects`, project `location`; pure combined view |
| Provider/model/auth discovery | Project `capabilities`; one provider/integration discovery read |
| Config and agents | `configuration`, `agents` |
| Skills, references, commands, plugins | `skills`, `references`, `commands`, `plugins` |
| Extension inspection | `extension-inspection`; reuses canonical configuration |
| Files and VCS | `directory(path)`, `search(query)`, `preview(path)`, `file-status`, `vcs`, `worktrees` |
| Diagnostics and MCP | `diagnostics` health plus shared `mcp` status |
| Saved permission grants | Connection-wide `saved-permissions` |
| Pending permission and question requests | Project-scoped `pending-interactions`, with server-wide Settings selections |
| Cloud Link HTTP catalogs | Trusted environment/store catalog and authenticated machine list |
| Connector services | Target scope/auth revision plus `list` and `version` |

OpenCode keys are `['opencode', connectionId, connectionScope, authRevision,
contract, 'project', directory, resource, ...parameters]`; connection-wide reads
use `'server', resource` after the contract. Credentials never appear in keys.
Credential changes cancel/remove the old partition. Same-machine Cloud Link
renewal copies only existing data with original timestamps into the replacement
partition, retaining stable presentation and workflow identity. Model classifier
probes are specific to the credential generation and run again after renewal.
Preference controls read device settings and the selected connection's model
preferences from the app store. The preference command applies model selection
rules using the current project's exact credential-partitioned Query data.
Automatic approval observes pending-interaction writes and connection state in
the app core. It checks the enabled connection's V2 policy and current credential
partition before submitting a reply. Settings reads the same Query entries and
binds replies to the project that owns the request.

The default freshness is 60 seconds and unused data is collected after five
minutes; previews use zero retention. Commands use zero freshness so every
active project/resume/reconnect reads the current effective server catalog;
`command.updated` and existing config/plugin events invalidate its scoped entry.
See [server plugin commands](api-contract.md#server-plugin-commands).
There are no query polling intervals,
automatic query retries or mutation replay. Existing transport retry/deadline
policy remains authoritative. Explicit user refreshes and mutations invalidate
canonical entries. Native store eligibility, purchases, claim checkpoints and
entitlement recovery remain transactional Cloud Link state, outside Query.

Only the currently visible Chat/Project, Settings inspection or Terminal target
provides query demand; remembering a target does not keep it subscribed.
Project selectors pass the credential revision and identity to the owning hooks.
The app shell sets route demand for the connection and project lifecycle. Foreground subscribers read the Query focus
manager directly. The app uses one Query provider for all scopes.
Retained/background workspaces give `useQueries` an empty query list. This
destroys observers and releases their held results; disabling a retained observer
alone would still hold its last response. Optional surfaces subscribe after demand. AppState gates foreground reads;
the shell's single NetInfo monitor updates Query online state. Foreground/online
return refetches stale active entries, without waking inactive workspaces.
One shared SSE transport per connection coalesces routine invalidation; scoped
events affect the matching project and global catalog. Capabilities discovery
serializes reads for the same query, so an invalidation received while a request
is active runs as one trailing refresh after it settles; inactive queries are
only marked stale. Each project independently reconciles sessions, prompts,
transcripts, diffs and approvals through the existing SSE/polling workflow.
`server-data-events.ts` maps resources without owning data.

Capability disk snapshots seed only empty entries with their original update
timestamps, and cannot overwrite a newer network response. Configuration snapshots
keep selection fields, never provider secrets. Native purchase proof, voice,
terminal transports and streaming content are never ordinary catalog queries.

## Connection And Environment State

Primary fields:

- `settings`
- `connection`
- `serverContract`
- `currentProjectPath`
- `serverRootPath`
- `eventStreamStatus`

Meaning:

- `settings` are user-entered connection parameters
- `connection` is the user-facing connection state machine
- `serverContract` is the resolved server API contract (`v1` or `v2`), defaults to `v2`, is resolved by probing during `connect()`, and selects native operations or the isolated v1 compatibility implementation
- `currentProjectPath` is the server's notion of current project
- `serverRootPath` is the root directory reported by the server
- `eventStreamStatus` tracks real-time subscription health independently of connection state
- `network` is the normalized reachability snapshot (online, type, metered,
  constrained, generation) sampled once by `WorkspaceProvider` and passed into
  every retained runtime. NetInfo is not configured per project.
- `reconnect` tracks the bounded connect-retry attempt and next retry time
- the connection domain also exposes `services`, the Cloud Link connector's remote service-management state with its connector-reported management revision and port pool. The provider resolves the target machine from the active Cloud Link connection or a saved Cloud Link profile (so it works while another connection is active), exposes the target/machine list and unavailable reason, and keeps the list keyed by that target scope; see [api-contract.md](./api-contract.md#connector-service-management-cloud-link)
- failures carry a machine-readable `kind` (`timeout`, `offline`, `auth`, `entitlement`, `tunnel-startup`, `server-incompatible`, `unknown`) alongside the display message; `retryableStartup` remains for Cloud Link activation compatibility

## Project And Session Identity State

Primary fields:

- `activeProjectPath`
- `serverProjects`
- `sessions`
- `sessionStatuses`
- `currentSessionId`

Meaning:

- `activeProjectPath` is the app-selected project context, stored per workspace
  key in the app store alongside the selected session
- `serverProjects` are raw projects returned by the server
- `sessions` are the current project's sessions sorted newest-first. The list is
  a Query resource keyed by the project directory; native reads follow distinct
  cursors until the catalog ends. External OpenCode 2 links fetch the session by
  ID and verify its project before opening it.
- `sessionStatuses` is the connection-wide status map, also owned by Query. The
  connection catalog writes it; project views and the Chat Library select from
  it. Do not keep a per-project status copy.
- `currentSessionId` is the selected/open session, stored per workspace key in
  the app store so navigation does not wait for a React render. Selection
  persists across tab switches for a retained workspace.
- V2 unread is derived from each session's server-owned `time.idle` and
  `time.viewed` watermarks in Query. A focused, foreground chat reports
  `session.view`; no separate local read store is kept.
- an explicit selection stays selected while the project session list catches up with a catalog row; once the list includes it, normal reconciliation handles later removal
- opening a project with no explicit selection restores the chat that was last open in that workspace; a session the catalog no longer has falls back to the newest session in the server list

## Session Content Caches

Primary fields:

- canonical transcript pages per session and their derived `messagesBySession` view
- `diffsBySession`
- `todosBySession`
- `pendingPermissionsBySession`
- `pendingQuestionsBySession`

Approvals are project-scoped Query data. The session refresh command writes one
`pending-interactions` entry per project and the runtime selects it. They are
listed here because the action layer still calls the grouped maps "session
caches"; there is no second React copy.

The app core's session commands reply to permissions and questions through
the owning connection and project. A pending permission mutation suppresses
that request during reconciliation. An ambiguous response triggers a fresh
read before restoring the card, and an old credential generation cannot
write back into the approvals cache. The connection manager reuses each
project client for these reads until settings, credentials or the contract
change.

Each session owns one infinite transcript query in its connection, credential
and project partition. The pages hold canonical records and their server
cursors. A bounded tail or an assistant detail updates the held pages while
preserving their boundaries. Loaded session queries have a 45-minute retention window and the
project's keep set bounds recent inactive histories. Diffs, todos and VCS diffs
remain Query data. The `transcript-metadata` project entry holds the usage and
plan ledgers. The app store holds transcript request flags, the streamed
overlay, optimistic user records and local send timestamps.
The displayed transcript combines these sources at paint time. Live deltas
update the store buffer synchronously and publish a revision at most once per
50 ms batch. Query holds canonical message records throughout streaming.

OpenCode 2 pending prompts and notices share a project-scoped `prompt-inbox`
Query entry. Inbox reads, confirmed admissions and confirmed cancellations update
that entry. The in-memory app store owns local sending, uncertain and rejected
entries, the ordered offline outbox, preparation progress and failed-cancel
markers. The pending stack combines those sources for the selected session.
Credential rotation follows the Query partition policy above, and removing a
connection discards its outbox.

The prompt command tracks the current submission separately from the visible
sending indicator so a late completion can clear only its own operation.
Attachment preparation and notification bookkeeping preserve the captured
connection scope while the project is still current.

`diffsBySession` holds normalized `FileDiff` entries. Both contracts pass through `shared/protocol/opencode/diff.ts` before they are stored, so a v1 `before`/`after` pair arrives with a rebuilt unified `patch` and the viewer renders the same line preview for either contract.

Diff scope state:

- `diffScopeBySession` records the selected Files Changed scope (`turn`, `uncommitted`, `branch`) per session; it defaults to `turn`
- `selectedDiffMessageBySession` records which user turn the `turn` scope is pinned to; it is cleared when a new prompt is sent
- `selectedDiffMessageId` and the diff request both resolve through `resolveDiffTurn(messages, pinnedTurnId)` in `shared/presentation/transcript.ts`: a still-valid pin wins, then the newest turn that recorded a change, then the newest user message for a turn still running before its first snapshot. Display and fetch therefore never drift onto different turns.
- `vcsDiffsByScope` caches the project-scoped `uncommitted`/`branch` diffs, which are not keyed by session
- `currentDiffs` resolves to the active scope's diff; VCS scopes have no SSE event, so they refresh on a scope change or a project file save while active

Important behavior:

- data is fetched lazily when a session is opened or refreshed
- selecting a chat, or returning to a chat that stayed selected, reads that session's summary, status, inbox, newest transcript page, diff, todos and pending interactions; the explicit open and the focus effect that follows it are deduplicated
- opening a transcript loads up to 20 newest records. Older pages load on demand through the server cursor
- message/diff/todo caches are updated by explicit refreshes, SSE events, and polling fallback
- an incoming `session.diff` event only overwrites the turn diff when the surface is not pinned to an earlier turn
- on V2 the server has no todo endpoint, so `currentTodos` derives from the accumulated `todowrite` tool records (`deriveTodosFromMessages`), not just the loaded window; V1 stays server-authoritative
- permission and question entries are updated by SSE events, replies, and server list refreshes
- current-session selectors only read the active or relevant session from these maps

## Capabilities And Preferences State

V2 lists active providers through `/api/provider`; `/api/integration` supplies
the connectable catalog. The adapter merges integration-only entries (without
models until connected) into the provider picker and excludes MCP integrations.
For V2, `activation: auto` describes catalog policy, not a connected account.
The adapter derives connected providers from integration connections or
server-enabled models, excluding explicitly disabled providers. Unconnected
entries remain available in Add provider when they expose a key/OAuth method;
providers with only environment/command methods are omitted from the picker.
Only key and OAuth integration methods map to interactive login;
environment/command methods are not API-key methods. V1 catalog providers offer API-key entry alongside auth metadata,
except known OAuth-only providers. Credentials are written through the existing
provider action and V2 integration key endpoint, then capabilities are refreshed.
Catalog and login requests carry the active project location. Go keys prefer
the direct Go integration even when the active provider uses Console for OAuth.
A catalog entry carries `integrationIds` (the provider id plus any linked Console
integration) so credentials can be associated with every provider whose login
method that integration serves. On V2, stored credentials are surfaced per
provider as `accounts` (`{id,label,method,active}`), read from `/api/credential`;
exactly one account is active per integration and the provider is configured when
it has at least one account. V1 providers expose no account list.
Provider auth methods are normalized into one prompt model (text/select/number/
integer/boolean/multiselect/external with `when` conditions); V2 integration
`form` fields and V1 auth metadata both map into it.

Primary fields:

- `currentConfig`
- `availableProviders`
- `providerAuthMethodsById`
- `availableModels`
- `availableAgents`
- `commands`
- `browser` (relative path, directory entries, search results/query, loading/error state, and listing/search actions)
- `projectFileStatuses`
- `projectFile` (selected file plus open/save/close/download actions)
- `vcsInfo`
- `worktrees`
- `mcpStatuses`
- `extensions` (in-memory scoped extension snapshot: target config paths, Markdown targets, safety state, MCP/plugin/agent/skill/command rows, and shared items)
- `diagnostics`
- `chatPreferences`

### `chatPreferences`

Current fields:

- `mode`
- `themeMode` (`system` by default; `light` and `dark` override the OS appearance)
- `accentColor` (`green` default, plus `blue`, `red`, `purple`, `pink`, and `gray`; each value selects a full light/dark palette)
- `transcriptFontSize` (global chat message text size in pixels; defaults to 16 and is clamped to 12–24)
- `timelineDetail` (`messages`, `reasoning`, or `everything`; defaults to `everything`. It controls rendered activity only, not which transcript records are fetched or retained)
- `flatTranscript` (renders the transcript full-width without bubble chrome; defaults to `false`)
- `language` (optional; `undefined` follows the OS locale)
- `enabledModelIds`
- `knownModelIds` and `autoEnableNewModels` (whether newly discovered models are enabled by default; true by default)
- `recentModelIds`
- `autoModel` (enabled, classifier mode, classifier model, per-tier `auto` or
  model ID, optional per-tier thinking level, and long-chat cache protection)
- `reasoning`
- `autoApprove`
- `autoPlayAssistantReplies`
- `preferOnDeviceRecognition`
- `confirmVoiceCommands` (default true; conversation-mode submission gate)
- `conversationWakePhrase`
- `wakePhraseRequired` (default true; when false conversation mode listens
  immediately and re-arms after each reply)
- `voiceWakeMode` (`phrase` or on-device `local`)
- `localWakePhrase`, `localCommandModel`, `localSpeakerVerification`,
  `localSpeakerThreshold`
- `readInterimAssistantReplies`
- `speechLocale`
- `speechRate`
- `speechVoiceId` (system engine only)
- `ttsEngine` (`system` default, or `local`)
- `localTtsVoiceId` (explicitly selected fixed voice; no default)
- `localTtsPackId` and `localTtsSpeakerId` (legacy Piper/Kokoro selections,
  preserved across upgrades and never auto-deleted)
- `workingSoundEnabled`
- `workingSoundVariant`
- `workingSoundVolume`
- `responseScope`
- `includeNextActions`
- `hideSubagentChats`

`themeMode` and `accentColor` are app-global appearance settings stored with the chat preferences shell. They are deliberately excluded from `serverPreferences`, so switching connections never changes the theme. `shared/ui/theme/appearance-context.tsx` combines them with the OS scheme for `shared/ui/theme/use-color-scheme.ts` and `shared/ui/theme/use-palette.ts`.

The TTS engine, pack, and speaker are device-local and also excluded from `serverPreferences`. Downloaded voice models live under `opencode-tts/<packId>/` in the document directory and are not represented in preferences; Settings derives their status from the filesystem. Removing a pack deletes that directory, releases the native TTS model, and switches to the system engine when it was active. Temporary synthesis WAVs live in the cache directory and are deleted after playback, on cancel, and on the next Settings visit.

These values combine application behavior settings and output-style preferences that are sent to the model as prompt instructions. An explicit model and variant belong to `Session.model` and an explicit agent belongs to `Session.agent`. The composer changes them with the V2 `session.switchModel` and `session.switchAgent` operations through one optimistic path: it echoes the choice in the project session list before the server confirms it, restores the previous choice when the switch is rejected and the field still holds the optimistic value, then refreshes sessions in the background. Session refresh/event updates restore each choice when switching sessions. Session `agent` and model/variant are the first source for an open chat, with the newest user message as a field-level fallback. A new session is created with the newest same-project root session's agent, model/variant and, unless auto-approve is on or the source is Unattended, its V2 permission ruleset. Legacy app-level model/provider/variant selections are ignored during preference hydration; they are not migrated because one old value cannot determine choices for multiple sessions. See [ADR 0054](../adr/0054-session-chat-configuration-inheritance.md) and [ADR 0079](../adr/0079-server-side-unattended-permissions.md).

`autoModel` is server-scoped with the rest of the catalog and routing preferences. Its tier
values are `auto` or a model ID; `tierVariants` adds an optional thinking level
per tier, and an unsupported value falls back without blocking routing.
Unavailable IDs are retained and treated as unavailable at send time rather than
erased during a slow capability refresh.
On-device routing requires the pinned GGUF pack; OpenCode routing requires a
successful `generate.text` probe. Neither mode falls back to a heuristic
classifier. Availability is derived at send time: an empty or slow catalog, an
offline connection, a pending probe, or a missing pack never rewrites the stored
`enabled` or `classifier` values; only explicit user actions do. See
[auto model routing](../product/auto-model-routing.md).

`browser`, selected file content, worktree inventory/owning project identity, and MCP status/config are server-derived and not persisted. Text edits remain local to `FilePreview` until the provider compares the current server content with the original editor baseline, writes through native v2 `file.write` (or a v1 VCS patch), and verifies the saved text. Failed comparison, write or verification retains the draft. Listing, search and file-open commits check the current client identity and request order; saves check client identity before writing and only update the selected file if that selection is still current. Identical directory paths on different servers do not make a response current.

The Extensions snapshot is also server-derived and not persisted. It is keyed to the client and project that produced it, so a connection or project switch immediately hides the previous snapshot. Writes are serialized by the provider. Config mutations read the raw JSONC, create a backup, write a same-directory temporary file, verify its bytes and the server-reloaded document, and atomically rename it over the target; a failed replace or server load restores the backup. Global config reads and atomic moves use fixed shell commands with validated absolute paths, while project files use the normal file API. No config contents are stored locally or logged. Removed skills move to `.opencode-mobile-trash` under their scope rather than being deleted.

The app store retains each workspace's file and directory selection, requested
surfaces, extension write status and selected GUI plugin. File data and extension
catalogs stay in Query. The store tracks the selected classifier probe and its
pending state, and Query holds the result for the credential and model that
produced it. Local classifier readiness is app-wide device state.

## Terminal State

Primary fields:

- `terminals`
- `activeTerminalId`
- `terminalRuntime` (scope, opened instances, renderer registration, resize)
- `terminalConnection`

The terminal list is server data in the project-scoped `terminals` Query
entry. The app store owns the active PTY, opened instances and renderer
scope generation for each workspace. PTY transports publish their status to
that store and retain their sockets, renderer registrations and replay cursors.

The provider retains one WebSocket per opened PTY in the current connection/project
scope. Each instance reports `connecting`, `connected`, `reconnecting`, `idle`,
`exited`, or `error`, plus its connection generation and optional error. Switching
PTYs changes selection without clearing their xterm displays or closing streams.

Renderer registration starts ticket acquisition. Raw ANSI/VT output is decoded
in arrival order, including asynchronous Blob reads and fragmented UTF-8.
NUL-prefixed cursor metadata is validated and never displayed. Output batches
are acknowledged after xterm parses them; subsequent cursor increments count
UTF-16 characters, matching the server. A replacement renderer resets its cursor
and requests fresh replay. xterm retains 10,000 scrollback lines; the pending
output queue has a 2 MiB limit and fails visibly instead of dropping data.

Unexpected disconnects retry after jittered 1/2/4/8/15-second delays with fresh
tickets. Backgrounding suspends retries and closes transports; foregrounding
reconnects. Authentication/removal failures and clean PTY exit stop automatic
retry. Input requires a connected transport and matching scope/generation, and is
never replayed after reconnect. Visible dimensions update the PTY immediately on
first measurement and then with a deduplicated 100 ms debounce. A same-machine
Cloud Link credential rotation also reconnects retained transports with the
rotated credentials instead of disposing them, so the acknowledged cursor and
the renderer surface survive (see the rotation note under connection state).

Exit retains the final display with input disabled. Explicit termination removes
local state only after the server accepts deletion; failure preserves it.
Connection/project reset disposes all transports and renderers. State is retained
only during the app process, with no terminal output or history written to disk.
The server replay buffer is finite: renderer loss cannot guarantee recovery of
output older than that buffer.

## Conversation State

Primary fields:

- `conversationPhase` (input: `off`, `armed`, `listening`, `submitting`)
- `conversationReadbackPhase` (`idle`, `waiting`, `speaking`)
- `conversationSessionId`
- `queuedConversationPrompt`
- `queuedConversationTarget` (the resolved session ID and title for one confirmed
  delegated turn)
- `pendingConversationTurn`
- `conversationFeedback`
- `conversationFeedbackAction`
- `conversationLatestHeardText`

The app store owns these fields, the turn sequence and the wake sensor for
each workspace. Native recognition and playback callbacks read the current
input and readback phases directly from the store. The device session is cleared
when its workspace runtime unmounts. The same scope holds the pending
confirmation and scheduled readback utterances.

Session-supervision commands use this same process-local conversation state.
Only the selected target is held while confirmation or prompt admission is in
flight; session messages remain in the existing OpenCode transcript cache and
no additional voice history is persisted.

Input and readback are independent. Submitting a turn immediately returns input
to `armed`, so a steer or queued command can arrive while the assistant is
working. A separate readback watcher waits for the settled assistant reply and
then reads the final bubble aloud. Wake detection is paused only while TTS owns
the audio session and resumes when readback finishes.

Supporting refs and timers hold important transient control state for:

- whether cancellation was requested
- whether a submission is in flight
- pending transcript waiting to be flushed; results accumulate onto it across
  recognizer segments and listening restarts instead of replacing it
- assistant-reply baseline tracking
- final-result settle timeout
- listening-restart timeout

Chat dictation and conversation mode share `shared/platform/voice/transcript-accumulate.ts`.
Interims replace only the current segment; finals commit it. A recognition `end`
checkpoints any unfinished interim before a native, network-fallback, or provider
restart. Android before API 33 has no segmented continuous finals and can restart
partials after a pause inside one session; dictation checkpoints the unfinished
interim on the recovered `speechstart` after `speechend` before the new utterance
appends. New segments append verbatim: Unicode letters, combining marks, numbers,
punctuation and intentional repeated words are preserved. Text overlap alone is
not evidence of replay, so it never removes words.

Conversation submission waits 2200ms after a final result or recognition end.
Speech onset or an interim cancels that timer until the next final/end, preventing
a previous finalized segment from submitting while the user continues speaking.
Restarts preserve the accumulated turn; submission, cancellation and new turns
reset it. Native events and stop/abort calls belong only to the speech hook that
started recognition, keeping chat dictation and conversation mode isolated. A
competing start is rejected until the current session (including a pending
network retry) ends, so ownership cannot strand the previous listening surface.
Abort retains a live session until native `end` drains its delayed events.
Permission-only starts and retry gaps cancel immediately. A per-session terminal
listener survives hook unmount to release ownership even after its UI disappears.
Permission-dialog `inactive` transitions do not cancel a start. Actual
backgrounding stops conversation mode, clears its unsent turn/timers and blocks
recognition starts; returning foreground requires explicitly starting a new turn.

This means conversation mode is partly state-driven and partly timer/ref-driven.

## Refresh / Loading State

Primary flags:

- `isRefreshingMessages`
- `isRefreshingDiffs`
- `isRefreshingProjectCatalog`
- `isBootstrappingChat`
- `hydratingSessionIds` (transcript-hook state, not a context member)
- `sendingState`

These flags drive loading indicators and control decisions such as whether conversation mode may start.

Session selection is local-first. `ensureActiveSession()` and `openSession()`
commit `currentSessionId` as soon as the target is known; transcript, diff,
todo, interaction, capability, server-feature, and diagnostic reads continue in
the background. `isBootstrappingChat` covers target resolution, while the
per-session `hydratingSessionIds` map covers the first transcript read (and the
prompt-inbox read that precedes it) so a slow read for an older chat cannot
clear the current chat's skeleton. Only explicit opens and the first bootstrap
read, which are non-silent, raise it; silent SSE and poll refreshes never toggle
the skeleton. `openSession()` marks the selected session as hydrating before
starting either read, so the skeleton appears immediately. The
composer and chat header are usable during hydration; transcript content fills
in as it arrives.

Cold transcript read failures are tracked separately by
`useTranscriptReadErrors`, keyed by session and tagged with the client that
issued the read. A non-silent failure stays visible until a later successful
read clears it, and reconnecting or switching servers hides the old client's
errors. This lets Chat distinguish "the read failed" from "the session is
empty" without introducing a second transcript store or changing the paging
window.

An explicit `openSession()` invalidates any in-flight initial bootstrap and
writes `currentSessionIdRef` synchronously, so a render-delayed bootstrap cannot
override the chat the user just created or opened.
`explicitSessionSelectionRef` bridges the render gap until the new session is in
the live `sessionsRef`; pending deep-link targets still validate against the
server.

In-app navigation uses the workspace registry's `navigate(target)`: it prepares
the owning workspace runtime, calls that runtime's local `openSession()`, then
moves focus. It never reads or validates the server session list, so a slow
remote link cannot turn a rendered chat tap into a "not found" error. A stale
favorite that is absent from every loaded runtime catalog triggers one catalog
refresh. Its fallback row is shown only until active-catalog completeness is
established; a complete active catalog hides favorites it does not contain
(archived, deleted or unavailable) rather than offering a chat that cannot open.
Rows rendered from a catalog or project list never wait on a list read. External entry points (notifications, widgets, quick
actions, and OS links) keep using `openDeepLinkSession()` from
`features/sessions/ui/session-link-screen.tsx`, which resolves the connection and validates the target
before switching.

The app-core session commands publish the server's created or forked session
immediately. Query retains the mutation's session ID for up to ten seconds so
an older list response cannot drop the new chat before the catalog catches up.
The project list remains the single cached session record.
The same command path serializes title changes per session. A deletion removes
the session's row, catalog entry, status and favorite pin locally as soon as it
is chosen, then clears its selection, approvals and cached content when the
server confirms it. A rejected delete restores the row, catalog entry, status
and pin. Reverting waits for execution to settle and
then reloads the session's message window and diff. The staged
`session.revert.messageID` stays the authoritative visibility boundary: the
presentation projects the retained transcript up to that record, without
deleting or rewriting cached messages, so clearing the revert restores the
timeline from the same cache.
Session-list workflow refreshes and connection-owned routine Query invalidations are
coalesced independently; `session.deleted` removes its row immediately before reconciliation.
The focused workspace's overridden domains are memoized independently, so a
transcript update cannot invalidate connection, project, or onboarding
contexts.

An optimistic permission reply removes the card immediately and records its ID
in `suppressedPendingRequestIdsRef` until the server accepts or rejects it. A
polling/interaction refresh ignores suppressed IDs so the card cannot flicker
back. A failed reply restores the card and clears the suppression. Question
replies stay blocking because the question flow owns draft answers and inline
retry state.

## Persisted Data

AsyncStorage keys are defined in `shared/storage/keys.ts`. Secrets use platform
secure storage, never AsyncStorage (see below).

The storage rule for multi-server support is:

```text
credentials
    -> SecureStore (connection password, per-profile passwords, custom gateway headers)
    -> larger encrypted secrets (custom CA, OpenID Connect tokens) stay as
       AsyncStorage ciphertext with their AES key in SecureStore

connection profile metadata and chat preferences
    -> AsyncStorage (never credentials)

server-derived persisted state
    -> connection scope + project scope
```

One local file sits outside AsyncStorage and secure storage: `shared/platform/error-reporting.ts`
records the last JS error to `LAST_JS_ERROR_FILENAME` in the app's documents
directory, and `readLastJsError()` parses it for Settings → Diagnostics. It never
leaves the device; there is no remote reporter.

The connection scope is the canonical, password-free identity from
`shared/contracts/connection-scope.ts`: normalized server URL (case-insensitive
scheme/host, case-preserving path and query) plus username. It is the only
supported key for anything that belongs to one server. `getConnectionScope()`
is deterministic and encoded so it can be concatenated into storage keys; do
not re-derive connection keys anywhere else.

Zustand persist projects chat preferences, the trusted control-plane choice,
favorites, hidden projects and onboarding completion. It reads and upgrades the
existing per-field records and records the schema version separately. Headless
consumers can read the same records. The favorites scope migration uses the
same writer and awaits it before the profile save. The workspace shell waits
for this hydration and the secure connection settings, after Query restoration.

Persisted values:

- `opencode-mobile.preferences-version` (schema version for the device preference records)
- `opencode-mobile.settings` (connection URL and username; the password and custom gateway headers live in secure storage)
- `opencode-mobile.connect-control-plane` (last automatically resolved Cloud Link environment; defaults to production, accepts only production/staging, hydrated before pairing/Cloud Link startup)
- `opencode-mobile.connection-profiles` (saved connections with name and optional server-scoped catalog filtering, model recents, agent mode, auto-approve, and auto-routing preferences; passwords and custom gateway headers live in secure storage)
- `opencode-mobile.chat-preferences` (chat preferences, including the global UI `language`; not connection-scoped)
- `opencode-mobile.onboarding-version` (completion-only first-run marker; see below)
- `opencode-mobile.pending-notification-sessions` (non-secret connection references, keyed by connection scope + session ID)
- `opencode-mobile.widget-snapshot` (bounded Android replies, awaiting-action and plan snapshot: connection scope, language/privacy preference, per-surface observation times, three rows/steps, counts, validated links and optional 160-character previews; no authentication credentials, raw request metadata or tool output)
- `opencode-mobile.query-cache.v1` (persisted TanStack Query cache for session and project catalogs; 24-hour max age; messages, diffs, todos, inbox and notices are never persisted)
- `opencode-mobile.transcript.<connectionScope>.<projectPath>.<sessionId>` (bounded newest transcript tail: 24 records, 200k-character cap, 7-day TTL, 64 snapshots across connections)
- `opencode-mobile.capabilities.<connectionScope>.<projectPath>` (last-known config/runtime/models/agents/auth methods, 300k-character cap, 7-day TTL)
- `opencode-mobile.favorite-sessions` (cross-project favorites, each carrying its connection scope)
- `opencode-mobile.hidden-projects` (device-local archived project paths per connection scope; only hides matching server catalog rows and never archives on the server)

### Query cache persistence

The app persists only successful `sessions` and `server/projects` Query entries.
The dehydrated cache is keyed by connection, scope, auth revision and contract,
so a credential rotation cannot expose another server's rows. Session data is
already normalized by the transport adapter; the cache never adds fields.
Messages, diffs, todos, inbox and notices are excluded because they carry inline
media or are regenerated. Entries older than 24 hours are discarded.

### Favorites DTO

Favorites use the explicit `FavoriteSession` model
(`features/sessions/model/types.ts`): `sessionId`, `connectionScope`,
`projectPath`, optional `title`, and `favoritedAt`. The connection scope makes
identical session IDs or project paths on two servers independent, and opening
a favorite switches to the connection that owns it before running the
deep-link flow. The project label is derived from `projectPath` at render time
and is not persisted. Hydration (`features/sessions/services/favorites-storage.ts`) validates
every field, drops malformed entries individually, drops entries written before
connection scopes existed (they cannot be safely attributed to a server), and
enforces `FAVORITE_SESSIONS_MAX` so a corrupt value cannot hydrate an unbounded
list.

Hydration rules:

- persisted settings validate known string fields and Cloud Link identity before merging over defaults
- persisted DTOs use `zod` schemas at their storage boundary (session, transcript, capabilities, favorites, onboarding, updates, notifications, connection settings, and chat preferences). Schema parsing strips unknown fields, drops invalid individual entries where the prior parser did, and clears a malformed envelope. Widget snapshots and connection headers remain manual because they enforce bounded projection/redaction and RFC 7230 header rules rather than a record shape.
- persisted chat preferences validate individual strings, booleans, arrays, maps, and enum values; numeric controls are clamped to their supported ranges before merging over defaults and current preferences
- saved connection profiles are hydrated on demand and fully validated, including `modelPreferences`. Changing a profile’s server identity stages its credentials under a new ID before committing metadata. Session links activate saved profiles using their stored credentials.
- one last-opened navigation record holds the selected server and project through its workspace scope plus an optional chat. It is a local navigation preference, not a project registry. On connect the server catalog resolves and validates it; an unavailable target stays selected while the existing connection lifecycle reconnects, and only confirmed absence uses the server-derived fallback. The retained legacy opened-project and last-session map keys are removed once on hydrate
- hidden-project markers are not project identity: each connection-scoped path list is trimmed, deduped, and capped at 50. A path only hides a matching server catalog row, and a stale path renders nothing rather than hiding a different project or creating a local row
- the navigation record restores the remembered chat as selection only, never with explicit, deep-link or bootstrap markers. Only focused foreground navigation updates it; non-explicit selections must exist in the complete active session catalogue. Loading, failed and background reads preserve it, and confirmed absence falls back through the newest-session rule
- each persisted key hydrates independently; a storage or credential read failure preserves the unread key and suppresses unchanged default write-back until the user changes that value or relaunches. Malformed or invalid JSON is removed without blocking other keys
- write-back is ordered per key and skips identical successful writes. Errors are reported and failed writes remain retryable. Secure credential writes finish before active connection metadata is written
- persisted session and project catalogs restore through Query persistence before the workspace renders; they are written only from confirmed fetch results, so a restored empty list means the server reported no sessions for that project. A late restore cannot overwrite a fresh network response because Query applies the newer update timestamp.
- the transcript tail hydrates when a session opens with no in-memory window. It is validated, TTL-bound, and never overwrites a live refresh that painted first. Writes are debounced and bounded so streaming part events cannot cause one storage write per page; a record carrying inline media above the cache budget is dropped before serialization.
- the visible V2 transcript is owned by live stream events (`features/chat/model/live-transcript.ts`). It paints text, reasoning, tools, steps and retries without a read, appends a locally admitted prompt from the submitted parts, and reconciles one assistant message at turn end. Page reads are reserved for open, reconnect, foreground return, rewrites and unmodelled events. Background sessions update only their status row until opened.
- the capabilities cache hydrates in parallel with the first capability refresh and is ignored once a fresh response has been applied. It keeps the composer's model/agent choices usable while a slow link answers.
- connection credential rotation partitions the Query cache to the rotated scope and migrates the transcript, capabilities and mission-stat caches.
- onboarding completion is resolved last, so `isHydrated` already implies the assistant's visibility is known. When the marker is absent, an installation that already has a stored settings key, saved profile metadata, or an active project is treated as completed (existing users never see onboarding); a fresh installation starts the assistant. The resolved marker (version 0 when onboarding should run, `CURRENT_ONBOARDING_VERSION` when it should not) is written back by the persistence write-back effect, which makes the decision sticky and stops the settings write effect from later re-triggering migration. Storage read failures report completed, so an unreadable store can never gate an existing user.

Credentials:

- Cloud Link profiles and active settings carry non-secret metadata (control-plane
  URL, machine ID/name, device ID, expiry). Secrets and environment/store-scoped subscription
  sessions use SecureStore. Expired/missing Cloud Link credentials never fall back to
  active passwords; expiry stops streams/sockets. Development web E2E substitutes
  memory only. See [Cloud Link pilot](../product/cloud-link.md).
- Cloud Link setup exposes initialization readiness separately from operation phase.
  Provider-owned `pairLink` securely accepts scanned/deep-linked QR data and
  automatically claims after initialization settles and entitlement is verified.
  Subscription recovery and automatic pairing use the existing operation lock;
  failed claims require explicit Retry or a replacement QR.
- First post-claim activation adds `waitingForApproval` and `delayed` phases.
  Its in-memory provider checkpoint retains the saved profile and a cancellable
  wait, not the redeemed QR. `ConnectionState.retryableStartup` classifies raw
  transport failures before display formatting. One 120-second budget includes
  request time, pauses attempts in background and survives foreground return;
  delayed retries are explicit. Valid credentials are reused without near-expiry
  rotation during startup; actual credential expiry remains blocking. This wait
  does not apply to normal reconnects. See [Cloud Link](../product/cloud-link.md).
- `connectSetup.subscriptionExpiresAt` exposes only the verified session's
  paid-through timestamp, not its bearer token or a renewal prediction.
  `manageSubscription()` uses the existing operation lock and refuses to open
  store management during initialization or a pending purchase. Platform store
  handoff belongs to `shared/platform/billing/connect-store.ts`; Settings owns only presentation.
- `connectSetup.storeInstall` resolves through `shared/platform/install-identity.ts` before
  Settings may offer the section: the iOS App Store release type, or a Play
  Install Referrer response on Android. Directly installed APKs, F-Droid/FOSS
  and non-store iOS builds resolve false. It is a visibility flag only;
  existing Cloud Link profiles, pairing and deep links keep working on any
  install.
- Failed subscription operations return to an idle phase while retaining their
  provider checkpoint. Purchase environment routing automatically switches scope
  after the operation releases its lock, retaining the same native transaction
  and a matching secure QR. Only production and staging are trusted. A verified
  session awaiting secure save or store finalization blocks switching environments.
  The provider exposes `canPurchase` so the UI cannot offer another subscription
  while that checkpoint still needs recovery or store approval is pending.
- Cloud Link uses a default phone name and backend-issued device credentials.
  Native purchase/Restore verifies ownership, securely saves the issued session,
  then finalizes the store transaction. Pending QR continuation is secure;
  subscription expiry preserves profiles, and access refresh keeps machine/profile
  identity while migrating credential-scoped remembered state.
- Automatic Cloud Link recovery waits for store initialization and unfinished
  subscription finalization, then rereads saved credentials. Requests for the
  same environment/machine share one access/save operation; different machine
  saves are ordered because they share the secure-save checkpoint. A late
  recovery cannot replace a connection selected while it was in flight.
- Foreground return schedules recovery even after credential expiry or loss.
  Failed automatic recovery retries after 60 seconds while active; backgrounding
  cancels retry timers. A pre-expiry access refresh that fails while the saved
  credential is still valid keeps that credential and entitlement; only expiry or
  a missing credential starts store recovery. Renewal timers are jittered per
  device. Same-machine renewal keeps the project selection. Purchase/Restore
  refreshes the focused Cloud Link machine; with another connection active it
  recovers the saved Cloud Link machines. Provider-owned profile state refreshes
  when the Cloud Link profile snapshot changes, including renewal of inactive
  saved machines.
- Optional claim/access activation is transient provider state; it is never
  persisted with the profile. The first activation polls the read-only pairing or
  machine activation endpoint with `retry_after_ms`, never machine access, and
  waits for `pending_approval`/`tunnel_starting` before connecting. The pairing
  deadline, background pause, teardown, environment changes and connection
  selection cancel or end the wait; transient poll failures never rotate or
  delete credentials. Services without activation keep the exact 1033 fallback,
  including its 120-second budget.

- the active connection password is stored in Keychain/Keystore-backed secure storage via `shared/storage/connection-password.ts`; legacy plaintext `settings.password` is migrated to secure storage and stripped from AsyncStorage on hydration
- credentials hydrate only when stored server metadata supplies a valid identity; unread metadata never lends an old password or stored gateway headers to the default server. Invalid background connection references do not resolve credentials
- each saved profile's password is stored under its own SecureStore key in `shared/storage/connection-profiles.ts`; profile metadata in AsyncStorage never contains it
- custom HTTP headers for gateways (Cloudflare Access service tokens, Authelia, oauth2-proxy) are a manual-connection credential. `shared/storage/connection-headers.ts` stores the active connection's map and each profile's map in SecureStore (`opencode-mobile.connection-headers`, `opencode-mobile.connection-profile-headers.<profileId>`); names and values are validated (RFC 7230 token names, no CR/LF, 10 rows) and never written to AsyncStorage or workspace metadata. Cloud Link profiles carry no custom headers. Resolution returns the headers with the password so background notifications and widget reads use the owning connection's gateway credentials. `shared/protocol/opencode/client/fetch.ts` merges them into every request; the app-generated Basic `Authorization` always wins and transport/framing headers are rejected in the editor
- a custom CA or self-signed certificate is a manual-connection transport secret. `shared/storage/connection-certificates.ts` encrypts the certificate JSON with AES-256-GCM via `expo-crypto`; the key lives in SecureStore (`opencode-mobile.connection-certificate-key`) and the ciphertext in AsyncStorage (`opencode-mobile.connection-certificate`, `opencode-mobile.connection-profile-certificate.<profileId>`). The profile id is the GCM additional authenticated data, so a blob cannot be copied between profiles. Both encrypted stores share `shared/storage/encrypted-store.ts`: key creation is single-flight, and a failed key read leaves the ciphertext in place instead of generating a replacement key. Cloud Link profiles and OpenCode 1 connections carry no certificate. Resolution returns it with the password and headers so background reads use the same trust; `fetchConnection` registers it before a request and setup probes use temporary trust for an unsaved draft
- OpenID Connect access and refresh tokens are a manual-connection credential. `shared/storage/connection-oidc.ts` encrypts the token set with AES-256-GCM via `expo-crypto`; the key lives in SecureStore (`opencode-mobile.oidc-key`) and the ciphertext in AsyncStorage keyed by connection scope plus issuer and client ID. The session table in `shared/auth/oidc/session.ts` caches tokens, renews them 60 s before expiry, coalesces concurrent refreshes, and clears only a definitively invalid grant. Generations guard replacement/sign-out and serialized encrypted storage keeps stale writes from surviving deletion. AES key initialization is single-flight across connections. `shared/protocol/opencode/client/authorization.ts` resolves the access token immediately before each request, sends the raw JWT in the configured token header (`X-Auth-Request-Access-Token` by default), and retries once after a 401/403 when the body is replayable. A configured password still generates Basic `Authorization`; `Bearer` is used only without a password. The issuer, client ID, scopes, token header and optional redirect override are non-secret profile metadata. See [ADR 0024](../adr/0024-oidc-pkce-connection-authorization.md)
- all profile read/modify/write operations share the storage module's transaction queue, including credential rollback and read-time sanitation. A transient storage read failure never becomes a destructive empty-list write
- new server URLs containing userinfo are rejected before probing or saving. Legacy profile/settings/notification URLs are scrubbed without importing unused URL credentials; IDs and separately configured username/password fields remain intact
- Basic authentication preserves password whitespace and encodes username/password as UTF-8
- manual profile saves trim the name and default blank names to the normalized
  hostname, excluding scheme, port and path. Existing IDs, usernames, scopes and
  storage format are preserved; saving an edit does not automatically reconnect.
- manual setup probes are read-only, abortable and ignored after Back, address
  changes or dismissal. Authentication-blocked/unknown outcomes never become a
  V1 label. Form values survive step changes and retries.
- local V2 QR redemption returns a session token, stored in the existing password
  slot before connecting. Pairing codes are never persisted or retained in saved
  URLs. A failed save retains the token in form state; a failed connection retains
  the saved profile ID, so retry does not redeem again or create another profile.
- pending completion-notification records store only a non-secret connection reference (`serverUrl`, `username`, `connectionScope`) and never a password

The app core does not connect until hydration completes.

## Derived Data

Several important UI-facing values are derived instead of stored directly.

### Projects

Derived from the server's `project.list()` catalog, enriched with server labels
and IDs and rendered in server order (most recently active first). The app
keeps no opened-project list or last-session map, so the picker can never show
a project the server does not report. One last-opened navigation record holds
the selected server and project plus an optional chat; it is local navigation
state, not a project registry. See
[ADR 0081](../adr/0081-restore-server-project-session-navigation.md).

The picker also applies the device-local hidden-project map as a filter. Only
server catalog paths in the connection-scoped marker set are hidden; a stale
path renders nothing, and no hidden path becomes a project row. The marker is a
preference, not a server archive, and hiding the active project activates the
first remaining visible server project on that connection. If none remains, the
current selection stays until the next picker open derives the server default.
The Show archived projects switch is off by default; turning it on reveals the
hidden rows under "Archived on this device" with Restore. Re-adding the project's
path through Add project also clears its marker. See
[ADR 0038](../adr/0038-single-archived-projects-switch.md).

On connect the retained placeholder runtime resolves the selected project
against the server catalog: the saved project is kept when the server still
resolves it, otherwise the server default location and then the most recently
active project apply. Deep links and worktree selections follow the same
validation. Loading and failed reads keep the pending target. Retained runtimes
whose root left the server catalog are dropped from the picker rows (until any
catalog arrives, active roots are kept so a cold start never flashes empty).

Server-archived projects are a separate on-demand read in the picker:
`project.list({ archived: true })` filtered to `time.archived`. They are not
added to the derived project list and are never persisted. The same Show
archived projects switch reveals them under "Archived on OpenCode", distinct
from the device-local "Archived on this device" rows. Restoring resolves the
archived directory with `location.get`, then invalidates the shared `projects`
query resource so both the normal and archived lists reconcile.

Add-project folder browsing starts at the server filesystem root on V2 (the
active project on V1 compatibility) and keeps one stable existing-project
location for the add session while listing absolute folder paths. Visiting a
folder is a read, not a project boot, so the browser cannot add unintended
projects to the server catalog; only the path confirmed with the checkmark is
resolved through `location.get`.

Workspace runtimes mount on demand for the focused project (plus the retained
placeholder that boots the connection). Switching projects keeps the previous
runtime mounted in memory for the session; mounted runtimes are not persisted,
so a restart restores the selected navigation target and re-derives its runtime
from the server.

Properties include:

- label from the server project's name, else the final path segment
- `id` from the server catalog
- server order (most recently active first), as reported by `project.list()`

### Active Project

Selected from derived `projects` by `activeProjectPath`. A selected worktree is not a project, so it is resolved from the worktree catalog (whose owner is server-resolved) while `activeProjectPath` keeps the worktree directory for file/PTY scoping.

### Current Transcript

Derived by converting `currentMessages` with `toTranscriptEntry()`.

### Current Usage

Server-provided session cost and token totals are authoritative when available;
fetched call usage is never added to those totals. Without server totals the
provider reports observed usage from loaded history and labels incomplete totals.
A per-session map keyed by stable step ID (`session:message:part`) retains fetched
calls as the transcript window moves, without counting replayed calls twice.
Model/provider breakdowns and call counts describe observed history, and are
marked partial until the loaded window has reached the beginning of the session.
The app never fetches all history just for usage.
Observed step cost uses model-price USD estimates only when recorded cost is
zero/absent and tokens are nonzero; an authoritative session cost of zero remains
zero.

Context utilization is derived separately by `getLatestContextTokens()`: it walks back to the newest completed `step-finish` and reports that call's prompt (`input + cache.read + cache.write`) plus its reply (`output`). Cumulative session totals are intentionally not used, because every call re-sends the history. Native in-flight messages produce no placeholder usage steps. Repeated updates replace the usage entry for the same call, and todo records update by message identity, so paging and event replay preserve accumulated totals.

### Session Preview By ID

Derived from message history using `getHistoryPreview()`.

### Active Sessions Across Projects

`features/sessions/state/use-active-sessions.ts` keeps a connection-scoped snapshot of every
session on the connected server (sessions + statuses) fetched through the
unscoped catalog client. One runtime per connection owns the read and publishes
the snapshot through `WorkspaceProvider`; other retained projects consume it
instead of issuing their own list read. The snapshot is tagged with its
connection scope; a scope change therefore hides it immediately without a reset
pass.
`getActiveSessions()` (`features/sessions/model/active-sessions.ts`) derives the Chat Library
group from it:

- the group is connection-wide, not filtered by the active project, so it is
  stable across project switches
- subagent chats are excluded when
  `hideSubagentChats` is on
- running (busy/retry) sessions sort first by most recent update, followed by the
  most recently updated idle sessions, and the whole list is capped at
  `maxTotal` (4)

The Chat Library removes these session IDs from the current-project Chat list so
a session never appears in both places. The snapshot seeds on connect and on every
catalog-client change, refreshes when the library opens, and polls every 20
seconds only while the library is open and a session is running. A transient
fetch failure keeps the previous snapshot. The snapshot is in-memory only and
does not share the persisted Query cache.

### Mission Control activity

Each connection runtime extends its existing session catalog with V2 approval
observations and execution evidence for Mission Control. The workspace registry
derives one cross-server view using connection, directory and session identity.
Its unfiltered attention total drives the tab badge. The Android widget persists
only counts, language, coverage and observation time.
The global opening-screen preference is persisted with app preferences. The
shell applies it once on an unlinked launch, after hydration.

Explicit server outcomes and execution events distinguish failure and success
from idle. Active reads and event revisions guard against older results, and
stale or unauthorized data cannot contribute to current totals. See
[ADR 0040](../adr/0040-connection-owned-mission-control.md).

The chart uses the shared Query cache and connection-owned V2 stats readers.
Each visible, foreground request uses a common time window and reads the full
range followed by up to seven time buckets per server. A successful range
contributes to the chart only when its buckets also succeed. Removing demand
cancels remaining reads. Connection credential and project scopes partition
results. See [ADR 0042](../adr/0042-mission-server-aggregates.md).

The activity window is aligned to five minutes and the contribution range to
local calendar days, so repeated visits reuse one Query key. Results stay fresh
for five minutes and remain cached for thirty; a rolled window renders the
previous chart while it reconciles instead of a skeleton. The last successful
all-projects, 24-hour view is also kept per connection scope in
`features/sessions/services/mission-stats-cache.ts` and hydrated into the Query
cache on launch. Those snapshots contain only token/cost totals, up to eight
activity buckets and up to 31 daily step rows; they expire after 24 hours,
never include conversations, approvals or project identifiers, and are
migrated with the connection scope or removed with the connection. See
[ADR 0049](../adr/0049-bounded-mission-stats-snapshots.md).

The stats reader also normalizes the server's daily `activity` steps and accepts
the device timezone. The contributions card requests one 30-day range per server
and merges the returned days by date into a compact grid. See
[ADR 0043](../adr/0043-react-native-chart-kit.md).

### Current Pending Requests

A failed permission or question list read leaves that surface unchanged. A
successful empty list clears it; both reads failing rejects the refresh.

Derived by preferring:

- current session ID
- sending session ID
- every descendant of those sessions (the full `parentID` subtree), so a
  permission or question raised by a subagent or nested sub-subagent is
  surfaced in the active chat instead of hanging its subtree

Only requests owned by the current/sending session, its descendants, or the
server's `global` sentinel are shown. Permissions from unrelated sessions are
not flattened into the active chat.

Each surfaced request carries a display-only `sourceTitle` (the requesting
session's title) so a subagent prompt shows provenance. Prompt errors are
scoped the same way: an error from a session in the active tree (for example a
failed subagent) is shown in the parent chat instead of being hidden.

### Server Approval Interactions

Two server-originated approval surfaces are grouped under the chat `approvals`
value:

- `mcpAuth`: set by `mcp.browser.open.failed` (`mcpName`, `url`); rendered as an
  in-chat alert until dismissed or the named MCP server connects.
- `savedPermissions`: V2 `permission.saved` always-allow rules, listed and
  removable from Settings. Refreshed when the section opens and after an
  `always` permission reply. Empty on V1, which has no saved-rule surface.

### Conversation Status Label

Derived from phase plus latest non-display transcript activity.

## Message And Transcript Transformation

Session history is paginated. Opening a session makes one newest-window read of
up to 20 raw records and stores the backward cursor. V2 reports older history
when the server fills the page and provides a cursor. Scrolling toward the top
or tapping **Load earlier messages** prepends one older page of up to 20 records.
Already loaded records stay in memory so the first message remains reachable and
scrolling back down needs no forward fetch. Tail activity (SSE part/message updates, the
safety poll, idle completion) fetches exactly one newest page of 20 records and
union-merges it, so reconcile is bounded and older loaded records are never
re-downloaded or trimmed. When a burst is larger than one page and the newest
page no longer overlaps the held window, the fetched page is adopted and history
paging restarts from its oldest record instead of downloading bridging pages.
Held records can exist without a stored cursor when Query restores a transcript tail
before the first network read, or when a window reset leaves a retained transcript
in place. A tail refresh then keeps those records and stores the newest page's
cursor; if scroll-up runs first, it repairs the newest window once and returns,
and the next scroll pages back. This keeps older history reachable instead of
leaving `hasOlder` false. Only server-side history rewrites rebuild the window
instead of merging: compaction, revert/unrevert, and (on V1) explicit message
removal. A rebuild reads up to 20 newest records.
Reconnects and foreground returns tail-merge. Canonical records live in an
infinite query for each connection, credential revision, contract, project and
session. Scoped selectors keep the current and conversation sessions plus up to
three recent sessions ready to paint. Query persistence keeps up to 64 recent
session tails for seven days within a shared 400,000 UTF-16 code unit record
budget. Each tail holds up to 24 records within 200,000 code units. It skips
inline and transient media and restores no cursor. Legacy on-device snapshots
can seed an empty query during an upgrade. Remove the legacy reader after one
snapshot lifetime has elapsed from the release that introduces Query transcript
persistence.

Merge preserves durable server order, never `time.created` order. A response
that arrives after a newer window has been applied can still contain a record
the newer window no longer holds (for example the prompt that started a long
turn). Unseen records are inserted next to the page anchor they follow instead
of being appended, so an older prompt cannot land below newer assistant
replies. A stale page may fill gaps, but it never adopts its own window, moves
the paging cursor backward, or rolls streamed content back. Every window
rewrite (cold open, repair, compaction, revert) starts a new read generation, so
older in-flight tail responses are discarded; a history prepend additionally
requires its captured cursor to still be current. Rewrites bypass read
coalescing, so an in-flight page read before a compaction or revert can never
be reused as the rebuilt window.

The transcript renders the selected `timelineDetail` level: `messages` keeps
user and assistant text/files/errors only, `reasoning` adds reasoning activity,
and `everything` (the default) renders the full native timeline with reasoning,
tool, and patch activity. The preference filters the derived rows; it never
changes the fetched window, transcript cache, diff data, or retention. At
`everything` detail, contiguous visible reasoning, tool, and patch details merge
into one two-level activity run; a message bubble breaks the run. The run key is
its first detail id, so expansion persists while streamed details grow it; the transcript list owns that keyed expansion state so a recycled cell cannot inherit it. While an expanded run covers the viewport top, the list pins its level-one header there and collapses the run when that header is tapped. The level-one header
keeps the total tool-call count and lists every rendered type once, including
`Thought` when reasoning is present; a reasoning-only run reads `Thought · N`.
A run with a `running`/`pending` tool shows the header progress indicator but
stays collapsed: expansion is always an explicit user toggle, keyed to the run
so a recycled list cell cannot open a different one. While the session itself
remains running, the newest activity run keeps the header progress circle even
after its own tools complete; running work never changes the collapse state. Level-two rows expand reasoning
Markdown; show the shell command collapsed and a selectable, copyable code
block expanded; keep grep to one line with its match count; collapse consecutive
reads to one non-expandable filename list; and render edit/write/patch files as
expandable diff cards. Patch summaries are dropped when a file-change tool in
the same run already supplies the same paths. Run rows use the assistant bubble
width. V1-only subtask/step/agent parts and the V2-synthesized `step-finish`
usage marker are never rendered. The detail filter is applied only while
deriving rows; the initial-pull target and retention continue to use the full
fetched message records.


V1 pages backwards with `limit`/`before` and an `x-next-cursor` header; V2
translates descending API pages and opaque cursors into the same contract,
omitting `order` on cursor requests. Concurrent equivalent message, diff, todo,
and session-list reads share only outstanding requests within a client identity;
settled results are not cached. Background diff refreshes reuse the loaded
transcript to locate the latest user turn. An explicit diff request may read a
newest page when the cache is cold. V2 session status and listing share their
session-list request.

The server returns message records shaped as:

- `info`
- `parts[]`

The app transforms them into transcript entries with:

- `id`
- `role`
- `createdAt`
- `text`
- `details[]`
- `error`

### Supported Part Mappings

Current part handling in `shared/presentation/format.ts` includes:

- `text` -> transcript text
- `reasoning` -> detail kind `reasoning`
- `tool` -> detail kind `tool`
- `patch` -> detail kind `patch`
- `file` -> detail kind `file`
- `retry` -> detail kind `retry`
- `compaction` -> detail kind `compaction` with its running/completed/failed status and summary token totals
- `subtask` / `step-start` / `step-finish` / `agent` -> ignored (V1-only or usage markers)

The display filter keeps user/assistant text, files, and errors plus every
reasoning, tool, and patch activity row. Hidden file-mutating tools remain
visible only when they resolved a diff. Compaction details render as a session
divider row and are not part of the activity filter.

That detail is important because the transcript UI is not a raw message dump.

The endpoint and compatibility surface is documented in the
[API contract](api-contract.md).

## Capability Discovery Model

Capability discovery combines four server responses:

- config
- provider list
- provider auth metadata
- agents list

From that, the app derives:

- normalized provider options
- flattened model options
- configured provider IDs
- configured model subset
- available agent options
- attachment support and input modalities per model
- tool-call and reasoning support, status, and context/output limits

Preference reconciliation then determines safe values for:

- selected mode
- enabled models
- auto-approve UI state

The active session model is read from `Session.model`; when absent, the session
agent, newest user message, then server defaults supply the effective model. A
newly created session inherits the newest same-project session's agent and model
(including its variant) and, unless auto-approve is on, its permission rules.
The server owns the stored value; no provider or model default is reconciled
from app preferences.

Reconnect reads are not always complete: a server can briefly expose no
providers, models, or agents while it starts up, and capability discovery returns
an empty catalog when no project is active. Those snapshots must not destroy the
stored choices. An empty model catalog preserves enabled IDs; an empty agent
catalog preserves the stored agent; and enabled IDs for providers that are
temporarily missing stay stored without being rendered. The catalog is only
reconciled once models are present. A partial catalog keeps
unavailable enabled IDs alongside available ones, while a catalog in which none
of the stored IDs resolve falls back to enabling the full catalog so the picker
is never left empty. Newly discovered IDs are enabled when `autoEnableNewModels`
is true, then recorded in `knownModelIds` so later refreshes preserve deliberate
model opt-outs. Legacy profiles with an existing enabled selection treat their
first resolvable catalog as history, preserving earlier opt-outs; later additions
are enabled when this preference is on. Profiles without an existing selection
seed their first nonempty catalog only when this preference is on. Without a
cached catalog, models added while the app was away may be treated as known on
that first legacy refresh. Empty capability refreshes are also not written over
the last-known-good capabilities cache.

## Notification Tracking Data

On Android native builds, the provider also observes all tasks on the connected
server, including other projects and desktop submissions. It holds a transient
server-wide snapshot plus observed root IDs, connection scope, and notification
cycle. Busy descendants, retries, queued inbox messages, and pending interactions
keep their root active. The selected notification task prioritizes blockers,
then the current running chat, then recency. The four-item Chat Library cap does
not apply. Retry statuses reuse the provider's existing reconciliation policy.

Only successful catalog, status, interaction, inbox, and transcript reads can
end monitoring; failed reads preserve active work and display Reconnecting.
Completion record deletion returns whether the matching record was removed,
so the provider and activity observer cannot both emit completion notifications.
The foreground flush and the background monitor classify a session through the
shared settlement read (`readSessionSettlement`): running, retrying, and blocked
states keep the record, aborted clears it silently, and finished/failed notify
with matching copy. An idle session only counts as terminal when the newest
assistant message was created after the record's `requestedAt` (small clock skew
allowed); otherwise the read reports unknown and keeps the record, so a prompt
that has been accepted but has not started answering, or was never delivered,
cannot alert as finished. Assistant errors older than the request are ignored for
the same reason. A record from a previous app session is only cleared after a
fresh server read confirms a terminal state, so a cold start cannot post a
completion from a persisted idle status. A record whose project differs from the
active project is left untouched rather than cleared from the wrong session list.
Observed desktop tasks reuse the non-secret pending DTO below; insert-if-absent
does not overwrite a prompt's existing timestamp, and conditional deletion
cannot remove a later submission. Connection switches retain durable records
while clearing the previous connection's live notification.

Pending completion notification storage records:

- `sessionId`
- optional `sessionTitle`
- `projectPath`
- a non-secret connection reference: `serverUrl`, `username`, `connectionScope`
- `requestedAt`
- an optional non-secret `attentionKey` marking the last needs-input alert raised

Per-session notification policies are a device preference list, not a second
notification store. Entries are keyed by connection scope + stable session ID
and hold only non-default values (`all`, `attention`, `muted`). The policy
controls optional alerts and aggregate presence; pending records, background
monitoring, in-app permission/question UI and Mission Control remain active
while muted. A successful completion is suppressed for `attention`; failures
count as attention. Catalog absence never deletes a policy: only confirmed
deletion does. A failed background preference read suppresses optional alerts
while monitoring continues.

Records are keyed by connection scope + session ID, so a pending task on one
server survives switching to another server, and identical session IDs on two
servers never collide. The background monitor resolves the password and custom
gateway headers for the record's own connection at runtime: first through the
saved profile whose scope matches, then through the active connection when the
record belongs to it. A record whose password cannot be resolved yet is kept for
a later run instead of being discarded or reusing another connection's password
or headers.

Pending-record reads and mutations use one module-owned queue, including
background-monitor writes. A failed read aborts a mutation without deleting the
key; malformed JSON is handled separately. After network checks, the monitor
re-reads under that queue and removes/notifies only a record with the same
`requestedAt`, preserving additions and re-sent prompts. The queue serializes
one JS runtime; it does not provide transactions across multiple processes.

### Background work

`server/jobs` is one connection-owned Query shared by Mission Control and chat;
the chat filters it to the focused session family. The job list is read on
mount, foreground return, reconnect and after a mutation. `experimental.job.updated`
updates the cached row in place; reconnect and foreground return reconcile the
authoritative inventory with a full read. On 2.3.0 (no job
events) Mission Control's visible-only refresh covers an empty inventory; chat
stays a snapshot until focus or the next turn. Cancellation and move-to-background
are native mutations. Cancellation is one TanStack mutation keyed by the
connection/auth partition and job ID, shared by chat and Mission Control;
pending, unsupported and unconfirmed outcomes are read through the mutation
cache. A confirmation read must succeed before absence or a terminal status is
trusted; ordinary inventory reads and cancellation confirmation share one
revision-based reconciler, so reads overlapping an event preserve the updated
cache rows. Pending cancellation survives until that evidence or a native event;
timeouts and failed reads remain unconfirmed. Shell output is component state,
bounded and paged, not a Query.

### Catch Up

Mission rows add `unread`, `archived`, `parentID` and `idle` from the existing
session. Catch Up is a pure queue over those rows and sends no request until the
user opens or reviews a session. A review writes the native `session.view`
receipt and updates the existing connection catalog's viewed watermark in place;
it never creates a second unread store. Temporary skips are keyed by the observed
idle watermark or pending request identities and reset for the next visit, so a
later run or interaction is eligible again. Notification policies do not filter
the queue.

### Usage and automations

Usage limits and automations use the connection-owned Query entries
`server/usage-limits` and `server/automations`. Mission observes them only
while focused in the foreground. Usage is scoped to one eligible connection,
authentication revision and location. Credential, integration, config and
reconnect events invalidate it. Automation reads are scoped to each eligible
connection and authentication revision, with a 30-second foreground refresh.
The count, list, create, pause/resume and delete use the same project-filtered
inventory. Creation seeds it from OpenCode's response before invalidating the
server list; deletion removes the returned ID after server confirmation.
Details are fetched with `automation.get` only for the selected row and cached
under that inventory's connection-owned key. Neither inventory nor details are
persisted. See [ADR 0069](../adr/0069-foreground-mission-usage-and-automations.md)
and [ADR 0070](../adr/0070-native-automation-management.md).

Regular connection settings and profile metadata in AsyncStorage exclude the
password and custom gateway headers; legacy plaintext settings are migrated
during hydration.

## Important Data Invariants

Current implementation assumes these invariants:

- an active project path is required for session-scoped activity
- a current session ID may temporarily be absent during project switches and bootstrapping
- persisted session queries are scoped by connection, auth revision and contract and are safe to keep even when not current
- session model references may temporarily be absent from an incomplete catalog
- pending permissions and questions are keyed by `sessionID` and surfaced for the current/sending session and its full descendant subtree, not unrelated sessions
- attachment capability is checked against the selected model before send
- local attachment files larger than 10 MB are rejected before base64 encoding
- a sent prompt is appended optimistically from its submitted parts; the stored copy (and its inline attachment bytes) is fetched only on open, reconnect, foreground return or a history rewrite
- a finished live turn is reconciled with one `session.message.get` for its assistant message; the newest page is not read while the stream is connected
- OpenCode 2 prompt admission uses one client-minted `msg_` ID per submission,
  reused by every preparation and admission attempt. Preparation (agent, model
  and instruction entry) is separate; completed steps are skipped on retry.
  Pending messages stay above the composer until their ID appears in the
  transcript or the server removes them. Inbox reads precede transcript reads;
  failed reads retain pending entries. An offline/preparation failure keeps the
  prompt locally as `queued`; a timeout, transport failure or gateway
  502/503/504 with an unknown outcome is `uncertain` and is never auto-replayed.
  A definite rejection is `rejected`, keeps its input and surfaces the error;
  restoring it refills the composer with text, attachments and context. Online
  submissions and offline flushes share one ordered admission path per session,
  so a newer prompt cannot bypass an earlier queued one. Admission reuses the
  same client ID, so a request that reached the server returns the existing
  item instead of a duplicate. Local sending placeholders are removed only for
  definite failures. Pending state is scoped to the client and session,
  recovered from the server on open/reload, and included in realtime polling
  reconciliation. Cancelling an admitted or in-flight entry calls the native
  inbox cancel endpoint; failure keeps the authoritative pending item. A
  successful cancel tombstones the ID, so a late admission cannot resurrect it.
  An aborted admission stays `uncertain`, never a cancellation.
- `promptDelivery` is a persisted chat preference (`steer` by default or `queue`,
  labeled Append). The top of Advanced Settings exposes it only for OpenCode 2.
  V1 submissions retain their existing behavior.
- File transcript details preserve URI, MIME type and filename, including V2
  returned file bytes. File-only assistant messages remain displayable.
- Canonical `SessionMessageRecord` objects are immutable. The merge helpers in `shared/presentation/format` preserve record and array references when content stays the same, keeping the WeakMap caches in `toTranscriptEntry` and `getSessionPreviewById` correct.

## Non-Persisted But Behavioral State

Some user-visible behavior depends on transient refs not persisted anywhere:

- whether prompt submission is locked
- pending deep-link target (`{ sessionId, projectPath? }`) consumed by `ensureActiveSession()` during boot
- permission request IDs whose optimistic removal is still awaiting server acknowledgement
- per-session transcript hydration request generations
- pending notification IDs still awaiting completion
- conversation timing windows
- transcript pagination count in chat UI
- copied-message snackbar state
- currently spoken message ID
- process-lifetime queued/uncertain prompts and their admission inputs (not
  persisted; the composer draft remains the durable copy)
- Project file edit draft, expected original content, and the selected file's optional inline media bytes
- PTY list, active PTY, per-PTY connection state, and renderer registration

A rewrite that only mirrors persisted values would still miss important runtime behavior.

## Realtime Recovery Ownership

The connection's `createRealtime` coordinator reconciles session/status,
pending permission/question lists, and selected/conversation message, diff, and
todo snapshots on the first envelope of every subscription, including reconnects.
Only one reconciliation runs at a time, and a reconnect pass is queued behind an
in-flight safety poll rather than coalesced into it. SSE remains primary; a safety
poll runs during active work even when SSE is connected, every 10 seconds while
connected (15 on a constrained link) and every 5 seconds while disconnected (8
constrained). Offline and background states pause it, and repeated failures back
off to 30 seconds. On V2 the poll reads the
active-session status set only; full session lists belong to reconnect,
foreground, library-open, and session-event reconciliation. A submitted prompt also
schedules a one-off transcript refresh after 5 seconds so a missed completion
still lands. Every transcript refresh tail-merges one newest page; only a
compaction or revert event rebuilds the window. Idle connected sessions do not
poll.
Streaming part events refresh the transcript only for the session the user can
see (the active chat, conversation mode, or a session with queued prompts);
background sessions refresh on status transitions and completion. Bursts of part
events coalesce into a single read.
A liveness watchdog runs only while the app is foregrounded: a stream that has
received no envelope or keepalive activity for 60 seconds (45 seconds while
work or a blocking interaction is active; shortened in E2E builds) is
re-subscribed once per window. Keepalive frames reported through the
subscription's `onActivity` callback advance the same window so a long silent
tool call does not restart a healthy stream. Foreground return and an
offline→online transition retry immediately (when the stream is not connected)
or cycle a stream that was backgrounded for 15 seconds or more. Every foreground
return additionally runs one reconciliation pass, because a suspended JS runtime
can miss envelopes while the stream still looks connected and would otherwise
leave a stale or empty transcript until the next event. Envelope timestamps
advance the window, so a healthy server never reconnects. Stream failures
classified as invalid credentials or entitlement (`auth`/`entitlement`) stop the
retry loop and notify the provider, which routes Cloud Link to its prepared
credential recovery and manual connections to an actionable error state.
An event-derived `retry` status is preserved across session-list refreshes
(`mergeSessionStatuses`), so an automatic retry stays busy and its safety poll
continues instead of freezing on a missed event. Stable latest-action bridges
prevent provider renders from reopening the stream. Cleanup aborts subscriptions
and cancels poll/retry timers. Domain responses retain the provider's
client-scope guards.

### Chat options and review presentation

The composer owns only temporary input-height state on Android/web; iOS grows the native multiline input itself. Agent selection uses the existing selector; reasoning is a discrete slider in the existing model picker. The sole approval control is a capability-gated toolbar toggle. `ChatView` owns the draft and keys the composer by session, inner tab, and pending interaction IDs; selector modals do not persist visibility. Existing preference updates and auto-approval orchestration remain in the provider. Failed direct auto-approval changes retain the current value and use the existing send feedback.

Composer context selections live with the retained draft, not in persistence. Selecting a `@` suggestion records the item and its display token; the provider resolves only tokens still present in the final text into native mention ranges. Agent, skill, and file discovery are V2-only (`skill.list`, `reference.list`, `file.find`), while V1 keeps its existing slash-command chips and attachment flow. Shell mode is V2-only and calls `session.shell`; shell timeline records are mapped to the existing activity presentation.

Patch review is the Files changed row in Session actions and the Changes overlay. Patch summaries inside transcript messages can still open that overlay and select their parent user turn when it is present in the current session; no separate review chip is rendered above the composer.

Project browser state and request-scope guards remain provider-owned. `FilesPanel` owns only the draft search input and renders provider loading/error state; it remounts on the password-free connection identity plus project path. It does not fetch, persist, or cache results. Setup still uses the existing connection-switch path exactly once per guarded submission.


## Archived Sessions And Deep Links

The active V2 session list stays active-only: it requests `archived: false` and
keeps the client-side filter as a safety net. The Chat Library opens a separate,
demand-driven archived query using `session.list({ archived: true,
parentID: null })`; it is disabled at startup and outside the archived view, and
lifecycle events invalidate it only while it is observed. Favorites use the
fallback only until the active page walk establishes completeness; `checkedAt`
alone is not completeness. Archive/restore is V2-only and only offered for idle
root sessions whose full family, raw inbox, pending interactions and local
outbox are verified. V1 archive/restore remains unsupported because it has no
equivalent server operation.

Opening an archived session inserts its summary into the project display list so
the chat header and archived notice render; the active catalog itself never
includes it. If a running or blocked session leaves the active list, its existing
display summary is retained for supervision without inventing an archive
timestamp: absence can mean archive, deletion, movement or a temporarily
unavailable read, and archive status is only taken from authoritative session
metadata or lifecycle events. The archived row opens through the existing
workspace navigation and `session.get`. A moved session names its new directory
instead of reporting a missing session. Remote archive of a running/blocked
session keeps Mission Control visibility and background completion monitoring
through retained activity/targeted summary reads, without downloading the
archived catalog.


Transcript, diff, and todo cache pruning pauses during session bootstrap. The visible workspace prunes its project transcript queries and the connection-scoped diff and todo resources. Its keep set retains a pending deep-link target until selection completes, so early transcript reads survive slower capability and configuration requests when reopening a favorite from another project.

## Project file browser

The browser's `actions` group owns file-operation availability, feedback,
preflight, rename and paste. `WorkspaceProvider` owns one process-local clipboard
and mutation lock per connection, passed through shared runtime inputs. Entries
carry source root, relative path, file/directory type and copy/cut mode. They
survive tab/project/worktree focus changes, remain isolated between connections,
and clear on disconnect, connection removal/reconfiguration or successful Cut.
Copy remains available for repeated pastes. Registered runtime refresh callbacks
read the latest browser location so mutation completion cannot restore old
navigation. Both affected workspaces refresh file/VCS state and active VCS diffs.
No clipboard or busy state is persisted. See
[ADR 0012](../adr/0012-shell-mediated-project-file-actions.md).


Projects retains its tab label and route. Files is its main surface: the provider
owns the current relative directory, sorted folder/file entries, submitted search,
results, loading/error state and request-order guards. It retains the directory
across tab switches and resets on scoped-client changes; it is not persisted.
Search spans the selected project root and clearing it restores the browsed
folder. Breadcrumb navigation cannot leave that root. Listing, search, preview
and save require a selected directory. The OpenCode 2 filesystem adapter passes
`location[directory]` on every request. Text editing compares the server content
against the editor baseline, writes through native v2 `file.write` or the v1 patch
path, and verifies the saved text. Unsaved edits require discard confirmation.
The pre-read/write race remains because neither path provides a conditional-write
contract.

The selected file carries its normalized kind, MIME type, size, optional inline
bytes and a download capability. V2 media bytes are retained only for inline
previews up to 25 MB; known documents, archives and installers skip the read and
download by streaming the authenticated V2 `fs/read` route. Text files download
through the same route, or from their content on V1. V1 binary content is
unavailable because that server contract returns an empty body. Bytes are
process-local and are released when the preview closes; nothing is persisted.

The workspace header groups worktrees under their owning project, resolved from
the scoped project API rather than path prefixes. The project picker shows
projects only; the worktree selector appears only when a project has multiple
checkouts. Projects owns the interactive selector; Chat shows the same values as
a read-only subtitle under the session title. Adding a validated directory
selects the requested path, including a worktree, rather than its owning project
root. Selection applies across Chat, Projects and Terminal. Creation lives in
New chat; removal preserves confirmations and rejects the active checkout and
primary checkout.
OpenCode 2 hides reset/startup commands and maps directory-only inventory to names.
The browser groups state and actions under one context member, keeping the public
context below the 135-member ceiling. Screens and components call provider actions;
services and protocol modules own requests and response normalization.

## App update state

`useAppUpdates` holds the native snapshot, the update-check preference (enabled and
check period) and interaction gates in the provider. Only discovery time, the
update-check preference and the version/stage dismissal are persisted under
`opencode-mobile.app-updates`. Drafts and form contents remain local; blocker
tokens report presence only. Safe available candidates and interrupted immediate
updates on Play start the download directly, subject to cancellation cooldowns.
A finished flexible download waits for an explicit Restart tap behind the same
gates, installs from that snapshot instead of a fresh store read, and never
auto-installs. iOS candidates retain an explicit
App Store action. See [app updates](../product/app-updates.md).

## Inbound share and widget state

`use-share-state` owns one in-memory receipt and its ten-minute deadline. The
preview destination defaults after hydration and is independent of the open
session until Add. Confirmation is bound to connection + project + session;
consumption clears it synchronously so Strict Mode/route rerenders cannot append
it twice. Shared files are copied into the app cache before staging; discard,
expiry and a replacing share delete those copies, while consumption transfers
them to the composer draft. The retained presentation mutation boundary releases
handed-off staged copies when no draft or failed-input recovery references them;
submission pins them until attachment bytes have been materialized and restored
or failed input keeps them recoverable. Only registered staging copies are
released. Discard/expiry cancel pending reads and navigation. A failed opening
retains both payload and any newly created target for retry.

`use-widget-state` owns last-known provider snapshots and guarded service reads.
Replies and attention have independent observation times; failed reads retain
previous data. Current plan is projected from accumulated V2 todo records or V1
todos. Scope changes clear previous-server content, and writes are serialized
before repaint. `showWidgetPreviews` defaults to true in existing preference
storage; false removes all reply/request/step text from snapshots. Headless reads also
check persisted preferences so a newer privacy choice overrides an older queued
snapshot; unreadable preferences hide excerpts. Widget locales do not mutate app
language. Legacy title/
status snapshots remain readable. Headless rendering has no API access. Live
updates stop when Android suspends JS; timestamps explicitly represent cached
data. Backgrounded per-token stream events do not redraw the widget; completion
and interaction events still do, and foreground return repaints from a full
refresh.

## Onboarding preference selections

The assistant writes language and delivery through `updateChatPreferences`,
immediately using the existing persistence path. It does not save a default
model; session model choices belong to Chat, new sessions inherit the newest
same-project session's agent and model/variant, and otherwise use OpenCode's
agent/config defaults. Skip does not revert earlier choices. Navigation omits
AI and project without a connection; message delivery is hidden on V1. No
onboarding preferences, credentials or step progress are duplicated in the
completion marker.

## Workspace registry and presentation state

Activation waits on explicit committed runtime publications (`workspace-lifecycle.ts`),
with one deadline and AbortSignal cleanup. New activation cancels the previous one.
No readiness polling or render-time React state writes are used. Transport reads
consume AbortSignal; generation checks reject late results when native work cannot
be canceled.

`opencode-mobile.workspaces` is a validated version 1 DTO. It records credential-free connection metadata (no password or custom gateway headers), enabled state and server preferences. The selected server/project and optional chat live in the separate last-opened navigation record. `getConnectionUiScope` identifies runtime owners, including stable Cloud Link machine identities; the existing canonical connection scope identifies persisted favorites, caches and secure profile credentials. Passwords and gateway headers remain per-profile SecureStore data. An unreadable registry is preserved; fallback startup never overwrites that unread value.

A legacy active connection is matched or saved as a profile and migrated into the connected set. Other saved profiles are not connected automatically. Explicit disconnect removes a server from automatic restoration, invalidates in-flight work and detaches its transports. It does not terminate remote prompts or PTYs. Last-good data and drafts remain in memory.

Chat focus is validated against configured connections and live runtimes. A temporarily unavailable server stays selected with the normal disconnected or reconnecting state; it can reconnect without user navigation, and the user can explicitly choose another server while it is unavailable. When the focused connection is removed or explicitly disconnected while another enabled server is connected, the workspace manager moves focus to the last healthy server (or the first other connected server) and persists that selection. The failed server remains available in Connection management for Reconnect without replacing the working chat, while server and project selectors omit any server that is not currently connected. The chat library applies the same rule: cached chats and favorites from non-connected servers stay hidden until they reconnect.

Enabled and recent catalog models, agent mode, auto-routing tiers, and auto-approve are scoped to a server. Explicit composer model and variant choices are owned by each server session. New servers default to auto-approve off. V2 auto-approve is a local per-server policy that answers each pending request once, using the existing permission service; persistent grants keep the server's actual semantics. It skips sessions whose server permissions are exactly the Unattended rule. Unattended itself is server data, not a preference: the exact single allow rule in the cached session identifies it, and a versioned baseline in session metadata records the replaced rules for restoration. The effective approval mode is Unattended when that server rule is present, otherwise Auto-approve when the device preference is enabled, otherwise Manual. Leaving Unattended restores the baseline when usable or clears the canonical rules, then applies the chosen device preference. The client compares and stores rules but never evaluates them. General UI, language and voice device preferences remain app-wide. Hide subagents defaults to true when missing; a saved false is retained.

The Chat and Settings toggles use a connection command bound to the selected
connection revision. Updating a background server preserves the focused
server's preferences.

AI views read the provider catalog from the selected credential partition.
Provider commands validate the scoped client after cancelling pending reads
and invalidate only the same partition after a write.

Chat focus, terminal target and Settings inspection target are independent composite references. The presentation map holds composer text/attachments, failed input, editor baseline/current text and transcript offsets. Hidden dirty drafts and PTYs participate in update blocking. Removing a connection names unsaved drafts in its confirmation. Drafts are intentionally not written to disk.

Editing a server URL selects the new disabled connection so the forms show the
new settings and require an explicit reconnect. Navigation to an enabled
workspace waits for a realtime binding that matches the selected directory
and connection revision. Terminal and Settings await their own targets before
changing the selected pane.

The registry holds the recent healthy connection IDs used for failover, as well
as the terminal and Settings inspection targets. The app store holds profile
metadata and the per-connection file clipboard. Async chat and project actions
read the current selection and diff preferences from the app store and the
current session list from Query.

New chat creation is provider-owned: `createChat(target, config?)` resolves and connects the target runtime, creates and opens the session there, then selects that workspace so the Chat screen follows it. The New chat draft only holds local destination and composer state; no project is selected and no session is created before confirmation. A staged `agent` or `model` is merged over the inherited session configuration in the single create call. Staged Unattended is applied atomically in that create call with a generated session ID and the existing baseline metadata helper; the created response is verified before publication, so the first prompt or command runs with the native rules already active. Destination switches clear server-scoped agent, model and Unattended choices plus mention context, and destination-scoped command/capability queries are keyed by the selected connection and checkout directory ([ADR 0073](../adr/0073-new-chat-stages-composer-configuration.md), [ADR 0079](../adr/0079-server-side-unattended-permissions.md)).


## Voice and response onboarding preferences

The optional Voice & Responses step writes through `updateChatPreferences`, using
existing voice input, local command-model, TTS pack/speaker, OS voice, auto-play,
confirmation, wake-required, response scope and next-action fields. There is no
separate onboarding draft, persistence key, schema change or completion-version
increase. Skip advances without undoing earlier selections. The step is available
without a connection.

`confirmVoiceCommands` defaults to true for new and migrated preferences. It gates
only conversation-mode voice commands; normal chat dictation still inserts text
into the composer. `wakePhraseRequired` also defaults to true. When false,
conversation mode starts in `listening` and re-arms after each reply; confirmation
remains the submission gate. Neither setting starts background listening, and
system recognition shows the vendor-privacy warning when the wake phrase is off.

Opening model setup does not download or activate a missing TTS pack. Downloads
and enrollment use the existing setup hooks, and activation still requires an
installed model. The onboarding voice panel unmounts when its route loses focus,
so preview playback and enrollment capture are released before the next screen.

## Guided on-device voice setup

The input/playback tab can temporarily show an unprepared local engine while the
active preference remains System. Opening setup is read-only; language/model
choices, permission, download, profile actions and Done are explicit writes.
Done requires ready voice models and microphone permission before setting
`voiceWakeMode: local`. Cancel leaves the active mode unchanged. Existing
installed packs and saved profiles are reused and survive dismissal.

A newly skipped voice profile writes `localSpeakerVerification: false`; recording
a profile preserves the current verification preference, which its switch edits
explicitly. Reviewing an existing profile preserves its verification setting. Removing a profile explicitly disables it.
Step progress, selected unprepared tabs and test feedback are not persisted.

Local input reads/requests recording permission independently of OS speech
recognition permission. The provider-owned wake test has busy, idle, starting,
listening, detected and error states, no transcript and no prompt callback. A
generation guard prevents dismissed/backgrounded starts from restoring listening.
Enrollment uses the same cancellation principle before saving embeddings.

## Agent preference reconciliation

After preference hydration, the AI capability owner validates the stored agent
against the eligible primary catalog. It retains a valid user choice, otherwise
uses the eligible configured `default_agent`, Build, or first eligible server
entry. Project/server changes and late preference hydration revalidate the choice;
stale clients cannot write it. Empty catalogs and catalogs without an eligible
replacement preserve stored preferences and expose no effective selection.
Execution resolves the same choice independently of the effect.

Capability snapshots retain agent mode/hidden and the configured default. Older
snapshots remain readable without guessing missing metadata; live discovery
restores eligibility when available. See [ADR 0026](../adr/0026-metadata-driven-agent-selection.md).
