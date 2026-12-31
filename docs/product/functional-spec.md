# Functional Specification

## Read by task

| Task | Read |
| --- | --- |
| Chat, composer, transcript | [Chat Screen Detailed Behavior](#chat-screen-detailed-behavior) |

The Choose agent sheet lists only visible agents with explicit primary/all mode.
Visible subagents remain discoverable through `@` mentions. Invalid saved choices
recover to an eligible server default, Build, or first eligible server entry;
empty/unverifiable catalogs preserve preferences and block sending with feedback.
See [agent selection](../architecture/api-contract.md#agent-selection).

| Settings and preferences | [Settings Screen Detailed Behavior](#settings-screen-detailed-behavior) |
| Conversation mode | [Conversation Mode Detailed Behavior](#conversation-mode-detailed-behavior) |
| Notifications | [Notifications Behavior](#notifications-behavior) |
| Sharing and widgets | [Android inbound sharing](#android-inbound-sharing), [Quick Actions And Home Widget](#quick-actions-and-home-widget) |
| Persistence and edge cases | [Persistence Requirements](#persistence-requirements), [User-Visible Edge Cases](#user-visible-edge-cases) |
| Parity review | [Parity Checklist](#parity-checklist) |

## Product Purpose

The mobile app is a client for interacting with an OpenCode server from a phone or tablet. It is optimized for:

- selecting a project hosted by the server
- opening or creating chat sessions tied to that project
- sending prompts and files to OpenCode
- tracking transcript, file changes, todos, and blocking requests
- configuring providers, models, and voice behavior
- editing project text files, managing worktrees/MCP servers, and using project PTYs
- optionally using a hands-free conversation mode

This document describes current user-visible behavior that should be preserved for parity.

## Primary User Journeys

### 1. Connect to an OpenCode Server

The user can enter:

- server URL
- username
- password

Behavior:

- server URL is normalized to include a protocol if omitted
- password is optional; if present, basic auth is sent
- reconnecting re-runs project discovery, session fetch, and capability discovery
- connection status can be `idle`, `connecting`, `connected`, or `error`
- connection state includes a human-readable message shown in the UI
- when the focused server fails or is disconnected, Chat automatically moves to the last healthy enabled server, then any other connected server; the failed server stays enabled and remains available in Connection management for Reconnect, while server and project selectors omit it until it reconnects. If no other server is connected, Chat shows the connection message with `Open settings`, or `Reconnect` plus `Connection settings` after a failure; a connected server without a project opens the shared project picker from the same panel instead of a dead-end instruction

### 2. Pick a Project

Chat shows the active project and worktree as read-only context under the session title; the Chat header has no workspace selector. Its chat library keeps a project button. Projects keeps the project/worktree selector in the header. The library button and Projects header open the same anchored project picker for projects returned by the server.

Behavior:

- the picker renders the server catalog (`project.list()` supplies labels and IDs) in server order; there is no opened-project list, so the phone can never show a project the server does not report. One local navigation preference remembers the selected server and project plus an optional chat for the next start and is validated against the catalog
- a row's device-local archive action hides that server project only on this device. Hidden projects appear under "Archived on this device (N)" with Restore when the picker's Show archived projects switch is on; there is no separate collapsible section. Re-adding the same path through Add project clears the marker and reveals the project again. The connection-scoped markers never create a local row, and hiding the active project activates the first remaining visible server project on that connection (if none remains, the selection stays until the next picker open derives the server default)
- opening a project (selecting, adding, or following a link) updates the active selection and the foreground navigation preference
- the current server project may be labeled `Current`; the selected app project may be labeled `Active`
- selecting a project clears the current session selection
- the provider later rehydrates or creates the appropriate session for that project
- a selected worktree is kept as the active location only while the server resolves it; otherwise the app falls back to the server default location or the most recently active server project
- the Show archived projects switch sits below the picker filters and is off by default. It reveals device-local hidden projects on every connection and, on OpenCode 2, fetches `project.list({ archived: true })` and shows only entries with `time.archived` under "Archived on OpenCode". The normal list remains the server's default (`project.list()` excludes archived projects). The archived list is read on demand, not persisted. Restore calls `location.get` for the archived directory; it succeeds only when the folder exists again and reports the server error otherwise. There is no user-triggered server archive action. The server-archived section stays distinct from the device-local markers; a project can carry both, and the server-archived section wins while the server still reports it as archived
- Add project opens the server folder browser with an editable current-folder field pinned at the top, an Up action, and a checkmark action. On V2 it starts at the server filesystem root (the drive root for Windows server paths); the V1 compatibility view keeps the active project location because V1 cannot list outside it. Typing a path and pressing Enter lists that folder; the checkmark boots the typed or browsed folder as a project. Folder browsing uses the connection-scoped `file.list` adapter against one stable add-session location and requests absolute folder paths, so navigating through the tree cannot register visited folders as projects. A folder that cannot be listed leaves the typed path usable
- Add project accepts a directory on the OpenCode server, boots it with `location.get` so the serve persists the project, refreshes the catalog, and selects the location the server resolved (the project root for nested input), opening it in the picker; an invalid directory stays in the form with an error
- the Add project action stays pinned below the internally scrolling project list, while the search, server filter and archive switch stay fixed above it

### 3. Open or Create a Chat Session

The app maintains one active session at a time for the active project.

Bootstrapping behavior:

- if a transient deep-link target exists for the project (see below), that session is opened instead
- otherwise the latest available session is used
- if no session exists, one is created automatically

A stale deep-link target that does not match any session returns a not-found error and never synthesizes a new one.

Manual behavior:

- New chat opens an empty draft inside Chat with the same composer as an open conversation. The empty state holds the workspace controls, which start on the current server and project and the project's primary checkout. Users can change any part of the destination before sending, and can stage attachments, model, agent and approvals in the composer. On OpenCode 2.6.5 and later, Unattended can be staged and is applied atomically during session creation before the first prompt or command; changing servers clears staged agent, model, Unattended and mention context. Destination-scoped slash commands and `@` suggestions work in the draft, without session-only built-ins, and selected mentions travel with the first submission. Send creates the chat with the staged configuration and submits the draft.
- creating a chat switches chat focus to the selected server/project and opens the new session there. The sheet closes once the server returns the new session ID; transcript content hydrates in the background.
- user can open the Chats overlay from the Chat title to search, switch, favorite, and manage sessions; its header opens a second overlay to change project. Opening a chat commits the selection immediately and closes the overlay; transcript, diff, todo, and pending-interaction reads continue behind the chat skeleton.
- the three-dot Session actions menu contains Files changed, Plugin GUIs when available, Background work when jobs are running, Session media, Artifacts, Export session, and Import session on V2. Import and export use distinct incoming and outgoing tray icons.

### 3b. Open a Session via Deep Link

The app supports deep links that open a specific session:

`opencodemobile://session/<sessionId>?project=<url-encoded project path>`

Android and iOS also accept `opencode://session/<sessionId>` from other
OpenCode clients. The shared form resolves against the current connection and
its default project. It discards the query and fragment, and opening it only
navigates. See [native registration](../engineering/integrations-and-operations.md#session-deep-links).

Behavior:

- the link opens the session belonging to the given server project path
- if the project differs from the active project, the app switches to it (selection only; nothing is persisted)
- a project path is available when it is the active project, is a server project canonical, or the server resolves it as a checkout/worktree; repositories with multiple checkouts share a project ID, so canonical-path equality is not required
- if the session is not found in that project, a `Could not open session` error screen is shown with the server message
- the link does not carry a server identity; it resolves against the currently configured server
- this resolver is for external entry points only (notifications, widgets, quick actions, and OS links); tapping a library row inside the app uses workspace navigation and never validates against the session list
- only sessions that appear in the project's session list can be opened; archived sessions are excluded

### 3c. Receive Content Shared From Another App

On Android, the app appears in the OS share sheet for text, links, images, and
PDF documents and receives single or multiple items.

Behavior:

- the share stages the content in the provider and opens the share preview
  (`/share`), which shows text, a link, attachment tiles, and any skipped items
- the user can change the target project through the shared project picker
  before adding the content
- Add to chat seeds the composer draft and attachments for the active chat; the
  user still presses send, so shared content is never submitted automatically
- Discard clears the staged content; a staged payload also expires after ten
  minutes
- a share received before onboarding finishes shows a finish-setup state
- files keep the existing 10 MB limit and URI allow-list; at most ten shared
  items and 100,000 text characters are staged, with a warning when either cap
  omits content. The selected model's attachment capability is still enforced
  at send
- web cannot receive native share payloads; iOS support is deferred (see
  [iOS share parity](./parity/ios-share.md))

### 4. Send a Prompt

The user can send:

- text only
- files only
- text plus files

Behavior:

- blank text with no attachments is rejected locally
- prompt submission is blocked if another submission is already active
- if no active session exists, the app creates or resolves one first
- local/mobile file URIs are read and converted to data URLs before sending because the server cannot reach device-local paths
- remote `http` and `https` attachment URLs are passed through unchanged
- the active session's effective model must advertise attachment support
- local files larger than 10 MB are rejected before base64 encoding
- submission uses the session's agent when one is stored, otherwise the selected agent, plus the generated system prompt; the session's model comes from `Session.model`, with explicit composer choices already stored through `session.switchModel`

After submission:

- active session is refreshed
- transcript, diff, and todos are refreshed
- untitled sessions are summarized using the active session's model when possible
- a pending local-notification tracker is created for the session

### 5. Watch the Session Progress

The Chat screen shows:

- transcript messages
- a progress circle on the active activity header and active child row while OpenCode is active; when no activity row can show it yet (the first moments of a turn or `Messages only`), a live activity row carries the current state
- a floating permission panel with pinned approval actions, or a full-screen question flow, if OpenCode is blocked waiting for the user
- a Files changed entry in Session actions with the selected scope's file and line totals
- todos when provided by the server

Behavior details:

- the transcript honors the `timelineDetail` preference, which defaults to `Everything`: `Messages only` renders user and assistant bubbles with files and errors, `Reasoning` adds reasoning activity, and `Everything` renders the full detailed timeline with reasoning, tools, and patches
- each assistant bubble shows the model recorded on that message and the reasoning variant used for that reply, when reported, on a full-width line at the bottom of the bubble. Auto-routing switches the session model before submission, so this is the only per-reply record of the routed choice; the label uses the catalog model name and falls back to the raw model ID
- at `Everything` detail, reasoning, tool, and patch rows render as a two-level activity timeline outside message bubbles and match the assistant bubble's width; contiguous activity merges into one growing run whose `Used <total> <types>` header lists every rendered type once, including `Thought`, runs start collapsed and expand only on an explicit tap, an expanded run pins its level-one header to the top of the transcript until the run ends so it can be collapsed in place, and each child expands independently; shell output is a selectable, copyable code block, grep stays a one-line pattern with its match count, consecutive reads collapse to one filename list, and edit/write/patch files render expandable diff cards with `+N −N`; opening a conversation loads up to 20 newest records
- subagent calls render as top-level chips outside the activity run: the task description, the agent, and a running spinner or a settled check/error/cancel icon; tapping a chip opens the child chat, and a completion notice updates the chip in place. Chips are hidden at `Messages only` and `Reasoning` detail
- background shell and subagent completion records are model-facing synthetic messages; the app parses their metadata and never renders the `<shell>`/`<subagent>` wrapper. A shell completion folds into the matching shell row by `shellID`, a native user-shell record suppresses its synthetic echo, and a subagent completion only updates its chip
- no separate `OpenCode is ...` running footer is reserved; while the session runs, the newest activity header keeps the progress circle even after its own tools complete, and the active child row carries it only while that row is running. If the transcript has no activity row to carry it (including `Messages only`), a transient non-expandable activity row shows `Sending…`, `Waiting for OpenCode…`, `OpenCode is working…`, or `OpenCode is retrying…` in the same activity-row position; it coexists with the pending-prompt stack and disappears when the session settles or a real activity row takes over
- a small floating progress view shows the current step and completed count; tapping it opens a content-sized overlay with the task list; pending permission actions replace it while blocked. Only the first pending permission is shown at a time; its details scroll while the approval buttons stay pinned, and resolving it surfaces the next request
- a blocking foreground shell exposes a compact `Background` button on its current activity header. The action follows that shell within the current turn and has inline busy/error feedback. It does not reserve a banner row above the composer. The session-wide Background work sheet remains available from Session actions when jobs are running
- a pending question opens a full-screen answer flow immediately; dismissal leaves an `Answer needed` card above the composer and does not reject the request

### 6. Resolve Pending Interactions

Each permission request shows:

- a title derived from `permission`
- optional pattern list
- action buttons: `Allow once`, `Always allow`, `Deny` pinned below the
  scrollable request details, so a short screen or large text size cannot hide
  the decision controls

Permission behavior:

- requests are received from the global event stream and list API, then stored under `sessionID`
- only interactions for the current or sending session are displayed
- only the first pending permission request is displayed; after it is resolved, the next request replaces it in the panel
- replies use `/permission/{requestID}/reply`
- the replied request is removed locally and that session's messages are refreshed

The full-screen question flow shows one visible question at a time with Back and Next, then submits on the last step. Drafts survive dismissal and reopening. It preserves question order, multiple selections, custom answers, defaults, and conditional visibility. V2 forms additionally render field types (`boolean` as a switch, `number`/`integer` with a numeric keyboard, `external` as an open-link action), respect `required` and `when` conditions, and show the form `title`. A failed submission keeps the answers for retry. V2 MCP elicitation forms owned by the server's `global` sentinel are surfaced with the active chat rather than dropped.

### 7. Inspect File Changes

The `Files changed` row in Session actions shows the selected scope's file count and, when structured diff data exists, additions and deletions. Selecting it opens the compact diff sheet. Use the height button in the sheet header to expand or collapse that sheet and the source button to choose the scope and, when applicable, the turn.

Behavior:

- scopes: `Turn` (per-user-message snapshot diff), `Uncommitted` (VCS working tree), `Branch` (VCS diff against the default branch)
- `Turn` is the default and shows the latest user turn that recorded a change; display and fetch resolve through the same transcript selector, so a session whose newest turn made no edits still reviews the last turn that did; the source overlay lists earlier turns when more than one user turn has a recorded diff
- `Uncommitted` and `Branch` call `vcs.diff` with modes `git`/`working` and `branch` respectively and are project-scoped, not session-scoped: V1 scopes with the `directory` query parameter, V2 with `location[directory]`
- top card shows the active scope title, line totals, and current status
- `{ file, patch, additions, deletions }` diff objects render in one flat virtualized list of file headers and line previews. Each file header stays pinned at the top of the list while its diff scrolls and is replaced by the next file header. Changing the sheet height keeps the current file open. Reopening the sheet restores its compact height.
- when the selected turn has no structured turn diff, that turn's transcript patch details render as a plain changed-files list with a note that diff lines are unavailable; the list is scoped to the selected turn and never aggregates other turns
- per-scope empty states: `No file changes yet.`, `No uncommitted changes.`, `No changes against the default branch.`
- VCS scopes have no SSE event and are refreshed on demand (a scope change or a project file save while a VCS scope is active)

### 8. Manage Sessions in the Chat Library

The Chats overlay opened from the Chat title provides session operations. Its footer button creates a new chat; swipe-left row actions provide:

- open a session
- rename a session
- permanently delete a session immediately; the row disappears on the tap and returns if the server rejects the delete
- archive an idle root session on OpenCode 2; the row leaves the active list and can be restored from the `Show archived` view. Archiving follows the server family links for both active and archived descendants and verifies their authoritative active status, raw inbox, pending interactions and local outbox; missing information blocks it, and another client can still win a race. This archives the chat, not the project
- move an idle root session to another folder on the same OpenCode 2 server; files, Git changes and worktrees do not move. A non-empty draft blocks the move, and an unconfirmed move cannot be repeated from a reopened sheet or another request until an authoritative location or deletion resolves it; navigation and favorites follow the server-returned destination
- choose per-session notifications: Default, All activity, Attention only or Muted. Muting suppresses optional alerts only; pending completion tracking, running-task monitoring, the required Android foreground service, in-app requests and Mission Control remain available, and unmuting before settlement restores the optional alert

Session list behavior:

- search filters the active or favorite list
- the library lists only connected servers; a disconnected, connecting or unavailable server's cached chats and server-filter entry stay hidden until it reconnects, and its saved favorites return with it
- favorites remain accessible across projects; choosing one switches to its project, and a favorite the complete active catalog no longer contains is hidden instead of opening a missing chat
- Chats orders the selected conversation first when it matches the filters, followed by favorites and then remaining conversations; each group keeps its existing running and last-activity order across project, search, archive, subagent and refresh changes
- the Active tab opens with an "Active across projects" group above Favorites listing up to four sessions from the whole connected server: running (busy/retry) sessions first, then the most recently updated idle ones. It is connection-wide, so it stays the same while switching projects. Subagent chats are hidden by the same switch as the rest of the library, and listed sessions are removed from the Chat list below so they never appear twice
- picking a session from that group switches to its project and opens it in one tap through the workspace navigation action; the group is refreshed when the library opens and polled while a session is running
- project-scoped row actions (rename, delete) are offered only for sessions in the active project, where the scoped client can act on them; other-project rows offer open and favorite
- each session row shows title, preview/subtitle, and status
- active session rows are visually emphasized
- rename opens a focused editor with Save, Cancel, keyboard submit, and trimmed non-empty validation; Save is disabled while the rename is in flight
- the `Hide subagent chats` switch sits beside the Active filter in the library

Additional session actions are available in Chat:

- fork a session from a user message and open the fork
- revert a session from a user message; an in-flight reply is stopped and settled first, then the selected message and every later message and activity row are hidden while the reverted prompt and its attachments are placed in the composer for editing
- send the edited prompt to commit the staged revert and continue from that point
- discard the current revert from the composer notice; an unchanged reverted prompt and its attachments are cleared from the composer
- discard a waiting steer/queue prompt; when the composer is empty, its text, attachments, quotes and session mentions are restored for editing
- copy a queued prompt’s text
- edit a queued prompt by cancelling it first and restoring text, attachments, quotes and mention context only when the composer is empty. If the composer or session changes while the cancellation runs, the recovered input is kept under the original chat’s failed-input restore action, even when another session or connection is active; it is never merged into or appended to a newer draft. Uncertain submissions keep their existing handling and are never replayed; queue order is never changed by cancel-and-resubmit
- move a running model shell tool to the background from a compact row above the composer. The native operation is session-wide, preserves the process, and is offered only while a shell blocks the turn; the server adds a synthetic note telling the model to continue. Foreground shell records, PTY terminals and ordinary tools are not offered
- open the session’s background work to inspect a subagent chat or bounded shell output, or to stop one native job without interrupting the parent or siblings. A stop stays pending until the server reports a terminal state; a timeout is shown as unconfirmed, never as success
- switch to the adjacent session with a two-finger horizontal swipe anywhere on the chat screen: sessions in the current project are ordered by most recently updated, archived and subagent chats are skipped, and the ends have no wrap. One-finger scrolling, text selection, code/table horizontal scrolling and OS edge-back are unchanged; the gesture has no visible affordance. Screen readers use the title's `Previous chat` and `Next chat` actions

### 9. Inspect And Edit Project Files

The Projects tab provides source inspection and text editing:

- Files stays the only Projects surface; project and worktree selection use the Projects header, while Chat shows the same workspace as non-interactive context
- search file paths by query
- Android back (button and predictive-back gesture) walks up the current folder tree first; at the project root it performs normal navigation. Active search is dismissed before folder navigation
- open returned files in a focused full-screen viewer/editor
- preview raster images, audio, and video from OpenCode 2 file bytes; show a download card for PDFs, archives, installers, and other binaries
- download any readable project file from its preview; web uses a browser download, native uses the OS save/share sheet
- separate the worktree file browser from a Changes view that lists changed files with their status
- show the current VCS branch when available
- edit the selected text file and save the complete replacement as a VCS patch

Before save, the provider re-reads the file and rejects the operation if the server content differs from the content originally opened. Only non-base64 text files are editable; a successful full-file patch is followed by another read and project-status refresh. OpenCode 1 does not return binary file bytes, so its binary files show an unavailable message while text preview, editing, and download continue to work. Inline media bytes are bounded at 25 MB; larger files fall back to streaming download.

File and folder rows, including file-search results, expose Copy path, Rename
and More on swipe-left. More and long-press open the same type-aware actions
sheet with Copy path, Rename, Copy and Cut; folders also offer Paste into this
folder when the connection has a clipboard entry. Tap still opens the entry.
Rename uses a focused Save/Cancel sheet, validates a single non-empty basename,
and never overwrites. The Changed files section keeps its existing behavior.

Copy path writes the absolute server path to the device clipboard and confirms
with a success haptic. Copy/Cut staging also acknowledges with a selection
haptic. Copy/Cut stage one internal entry per connection; the strip below
breadcrumbs shows its source with Paste and Clear. Paste targets the browsed
directory or selected folder. It can cross projects/worktrees on the same
connection. File replacement runs immediately; folder collisions and type
mismatches are rejected. Cut removes the source only after a verified paste;
Copy remains reusable. Mutations require V2 and supported server shell
utilities. Errors preserve input and clipboard state; uncertain results instruct
the user to inspect both paths.

### 10. Manage Worktrees

Projects uses a two-level workspace selector in one header line. The project picker lists projects only; a worktree selector appears beside it only when the project has more than one checkout. The Chat header reports the selected project/worktree as read-only context and does not attach selection actions. New chat accepts an optional worktree name and creates the checkout on Send. Removal is in a separate management mode in the worktree switcher and runs immediately. These SDK operations use OpenCode's experimental worktree endpoints, so server availability and response stability are not guaranteed like the non-experimental contract.

### 11. Use The Terminal Tab

The fourth tab uses a content-sized terminal selector overlay. The plus action creates a PTY with the server default shell (which falls back to bash on the fake server); tapping a row opens it, and swiping left reveals its Close action. Rows show a short terminal ID to distinguish terminals with the same title and command, mark the active terminal, and show an inline spinner while another row is opening. Closing a terminal runs immediately. Copying a selection confirms with a snackbar. Users type directly into xterm; each committed input is sent immediately. The remote shell handles history, completion, editing, and Enter.

The provider requests a short-lived PTY connect ticket and opens a project-scoped `ws:`/`wss:` connection. The UI uses xterm for ANSI/VT cursor behavior, alternate-screen programs, and 10,000-line scrollback. A system-keyboard accessory provides Esc, Tab, sticky modifiers, arrows, and an expandable function/navigation/paste row. Opened displays survive tab and terminal switches; reconnect uses acknowledged cursors and fresh tickets.

## Mission Control

The Mission tab summarizes activity across enabled OpenCode 2 connections. The
amber tab badge counts conversations with a confirmed pending permission or
question. The badge includes reachable servers outside the selected filters
and clears as requests resolve. Sessionless server requests appear separately.
Choose Chat or Mission Control as the opening screen in Settings → Appearance or
in onboarding. Chat is the default. Direct links open their own destinations.

Mission Control starts with compact, searchable server and project selectors.
A single server needs no separate selector unless a server scope is active.
Attention, Running, Failed, Done and Automations share one row of five equal
buttons. Each shows a status icon and count, provides a full accessible name
and opens the matching sheet. The scope and status strip remain visible when
a server-discovered plugin is selected. A compact horizontal selector appears
when the workspace exposes plugin views, with Overview as the first option.
The selected scope and plugin per workspace are remembered on the device. In the all-server scope,
plugins belong to the focused workspace and identify their server. A count that
is zero but not yet verifiable is shown as a dash. Sheets explain incomplete
server coverage.

Attention counts each chat with a pending permission or question once, plus
sessionless server requests when the project scope allows them. Running counts
active chat rows and native jobs, counting a subagent chat once when its active
job already represents it. The Running sheet groups active chats and jobs and
keeps per-job Stop and output actions. Settled jobs remain under a collapsed
Recent jobs group while the sheet is open.

Failed counts unread failed chats and failures whose idle receipt is not yet
available. Done counts unread completed or idle root chats with a known idle
watermark, including muted chats and chats finished more than 24 hours ago.
Attention and Failed take precedence. Failed and Done share a review sheet.
Mark reviewed writes the native `session.view` receipt. Mark all reviewed
sequentially writes the exact idle watermarks captured from the current scoped
list. Failed writes remain available to retry; later activity remains unread.

Usage Limits sits below the status strip. The standalone Contributions card
shows the last 30 days of daily activity in a 3 × 10 grid. The Activity card
shows a bar chart with axes and tap details. Its header selector changes the
metric (tokens or recorded USD cost) and range (1h, 12h, 24h by default, 5d, 7d,
15d or 30d). Choices apply immediately and the selector remains open until
dismissed. Activity grows to fill spare space, and the dashboard scrolls when
the content needs more room. Existing successful all-projects default chart
data is cached on the device for 24 hours and reconciled in the background.
Project-filtered and non-default chart ranges and pending approvals are not cached.

The Android Mission Control widget shows dated counts and server coverage.
Tapping its heading opens the dashboard. Tapping Needs attention opens that
sheet. Widget completion totals cover the past 24 hours and require confirmed
settlement times. The widget snapshot contains counts and timestamps.

### Catch Up

The former Catch Up entry is represented by the Done status. It contains unread
completed or idle root chats with known idle watermarks, including muted chats
and results older than 24 hours. Failed chats appear in Failed, where each
status sheet supports individual and bulk review.

### Background Work

The Running sheet lists native subagent, shell, image, video and Code Mode
jobs, their owner chat and elapsed time. Subagents open their exact child chat;
shell jobs open a bounded, paged output sheet. Stop cancels only that job and
remains pending until the server reports completed, failed, cancelled or absent.
Shell output after a stop is best-effort; the server may evict it. Jobs from
archived owners remain stoppable and inspectable; opening them needs the existing
archived-session path when the folder is known.

### Usage Limits

The Usage Limits card loads for one eligible server while Mission is in the
foreground. It shows the OpenCode Go 5-hour, weekly and monthly allowance, or a
status explaining missing data. With multiple servers in scope it asks the user
to select a server. Tap the card for reset times, any Console budgets and
refresh. See [ADR 0069](../adr/0069-foreground-mission-usage-and-automations.md).

### Automations

The Automations tile counts active schedules across the selected servers and
project. Its sheet groups active schedules by server when more than one server
is in scope. Paused and completed schedules are under a collapsed disclosure.
The sheet supports Pause, Resume, refresh and opening a linked session.
The header also opens a creation sheet for native one-time, fixed-interval and
cron schedules. It supports prompt, shell and Code Mode actions, using the
selected server, project/worktree and available session or subagent. OpenCode
validates authorization and schedules execution; a rejected request leaves the
form available with the server error. Shell commands require a second review
step that names the server and execution directory. Event-based automations
remain visible and manageable, but are created through an authorized local
agent because stateless HTTP cannot grant their event-watch permissions.

Selecting an automation opens an on-demand details sheet with its server
configuration, schedule, execution summary and available output. Users can
pause, resume and delete it from that sheet. A missed one-time task runs once
after resume unless expired; recurring schedules resume at their next native
slot. Pausing or deleting does not promise to stop work already submitted or
running. OpenCode remains authoritative for inventory, timing, execution and
authorization. The inventory refreshes while Mission is in the foreground.
See [ADR 0070](../adr/0070-native-automation-management.md).

## Chat Screen Detailed Behavior

## Empty State

When a session has no display transcript yet, the user sees:

- `Start a new task`
- descriptive copy about specific prompts
- tappable starter prompts that immediately send predefined text

Starter prompts appear only after a successful empty transcript read. A failed cold read instead shows a `Could not load this chat` card with the server message and a retry action.

## Overlay and Back Navigation

Overlays are dismissible with the platform back action. On Android, pressing the hardware back button while an overlay is open dismisses that overlay and keeps the current screen in place; a second back press then performs the underlying navigation. Overlay sheets (chat library, session usage, project and terminal pickers) share this behavior through `OverlaySheet`, and the conversation-mode overlay stops the mode on back. Native modal surfaces (model picker, file details, select pickers) follow the same dismiss-first rule through their own back handling.

Overlay sheets also dismiss on a downward drag of their header (the grabber/title strip), which uses `react-native-gesture-handler` and honors the same `dismissible` flag as the backdrop. The bottom-sheet style is consistent: the shared `OverlaySheet` and the transparent `Modal` sheets (model picker, select pickers) all share one `useSwipeDismiss` gesture, sheet-height measurement, and threshold set. Scrollable sheet content keeps its own scroll gesture, so dragging the list does not dismiss. Opening an overlay sheet or a select sheet dismisses a keyboard raised by the screen behind it through the shared `useDismissKeyboardOnOpen` hook; a sheet that auto-focuses its own field on mount (project rename) opts out. The terminal's WebView-raised keyboard is blurred through the terminal DOM bridge by the selector and new-terminal sheet instead, since the shared hook only reaches RN inputs. There is no pull-to-refresh anywhere in the app; the project keeps its header refresh button, and the transcript and diff views rely on SSE/polling updates.

## Transcript Behavior

- opening a session loads up to 20 newest records
- scrolling toward the top or tapping **Load earlier messages** loads one page of up to 20 older records through the server cursor. Loaded history stays available when scrolling back down
- tail reconcile fetches at most the newest 20 records and never scans or refreshes the whole transcript
- automatic scroll-to-end happens for new content unless the view is currently paginating older items or the user is dragging; a drag detaches immediately so a streaming update cannot cancel it
- when the user is away from the tail, a floating `Jump to latest` control appears and changes to `New messages` when rows arrive; tapping it restores tail-follow mode
- returning to a session with content that arrived while the app observed the previous tail shows a subtle `New messages` divider before the first unseen row. It uses the local seen row identity only; if that boundary is unavailable (cold start, history rewrite) the existing unread indicators remain and no divider is guessed
- long-pressing a message copies its text/error content
- `@` references and line-start `/` commands render bold in the accent color;
  code spans, fenced blocks, and existing links are left unchanged
- image attachments open a full-screen viewer with pinch zoom, panning, double-tap
  zoom toggle, and a save/share action; other attachments keep the inline preview sheet
- assistant messages can be played with TTS if they contain readable text

## Composer Behavior

Server-owned tasks appear in a compact floating progress view. Tapping it opens a content-sized, scrollable overlay without resizing the composer.

The composer includes:

- agent picker (a mode bottom sheet ordered Build, Plan, General, Explore, custom agents, Summary, Title, Compaction; built-in modes use short app-local descriptions capped at two lines, and the current selection is marked)
- model picker
- reasoning picker
- Approvals shortcut with a single three-way choice between Manual approval, Auto-approve and Unattended
- optional conversation mode banner
- server-backed suggestions when the draft starts with `/` (commands) or contains an `@` context token; the sessions group searches active root chats across the same server, including multi-word titles, and sends `@session:<id>`
- shell mode when the draft starts with `!`
- attachment chips
- removable whole-message quotes. Quotes are included in the model-visible prompt and rendered distinctly in the transcript. Quotes cannot be combined with slash or shell commands
- text input; on iOS and Android, `@` mentions and leading `/` commands are bold
  in the accent color while typing. Web keeps the plain input.

An empty, unfocused composer places attachment, Approvals, the prompt and
dictation on a centered row. Stop appears at the end of that row during a run.
Focus or draft content expands the prompt above the toolbar, where the model
label opens agent, model and reasoning controls. Narrow screens and large text
use the expanded layout too. Attachment and dictation have dedicated buttons.
Send and Stop share the primary action, and a shell draft uses Run shell.

Attachment behavior:

- on native, an attach action offers Take Photo, Photo Library and Choose Files (an action sheet on iOS, a bottom sheet on Android). FOSS builds hide capture because `app.config.ts` removes the camera permission; web keeps the file picker.
- captured and picked images pass through the same size check, compression, preview and submission path, are never sent automatically, and land in the chat that started the pick even if the composer changed meanwhile
- a composer image can be annotated: draw with six inks and three widths, undo, clear, then add the flattened copy. The original stays untouched, and the annotated copy replaces that attachment only after a successful save.

Slash command behavior:

- commands are loaded from the server for the active project
- on V2 the suggestion panel also lists the client built-ins `/compact` and `/btw` ahead of server commands; a same-named server command wins
- the suggestion panel shows up to eight matching commands with their descriptions
- selecting a command inserts its name and closes the suggestion
- on OpenCode 2 every named `/command` submission uses the session command API, including commands not yet in the cached catalog; the server matches the exact name and unknown/failed commands never become ordinary prompts
- `/compact` requests `session.compact`; compaction events rebuild the transcript window and the session divider reports started, completed with token totals when reported, or failed
- `/btw <question>` requests a transient answer from the session's context and shows it in a local sheet; it never adds to the conversation, does not run tools, and is discarded when the sheet closes
- `/btw` requires an inline question, and both built-ins reject attachments and restore the draft on failure
- argument quotes, newlines and whitespace after the first separator are preserved; files and selected mentions accompany V2 commands, and failures restore the draft
- command replies returned as synthetic server notices render as text notices, not user messages or model replies, and are never read aloud as an assistant answer; internal prompt context such as instruction loads and mode reminders stays out of the transcript
- plugin command reports posted as user messages with `resume: false` and namespaced metadata render in the distinct inline notice card, not as user bubbles or pending steer prompts; they stay in the transcript, are never read aloud, and do not mark the session busy
- V1 preserves known-command execution and its existing attachment prompt flow
- catalogs refresh on project activation, connection restoration, foreground return and server command/config/plugin update events; see the [compatibility boundary](../architecture/api-contract.md#server-plugin-commands)

Context behavior:

- typing `@` after the start of the draft or whitespace opens grouped suggestions
- groups are agents, skills, project files, and references
- agent and skill rows show their server descriptions; file search is debounced and bounded
- selecting a row inserts its `@name` or `@path` token and records the structured mention for prompt submission
- mentions that are edited out of the final draft are not sent
- attachments and context mentions can be combined

Shell behavior:

- a leading `!` switches the composer to shell mode and shows a shell banner
- the primary action runs the command through the session shell API instead of sending a prompt
- shell output appears in the transcript as a shell activity row
- an empty `!` command is rejected without clearing the draft
- attachments prevent shell interpretation and use normal prompt submission
- OpenCode 2 only. V1 keeps its existing slash-command chips and attachment flow.

## Session Actions, Media And Results

The chat header's actions menu gathers the surfaces that need the open
transcript. Connection, credential, project or session changes close the menu
and reset open media/artifact/export state:

- **Session media** lists images, audio and video from the loaded conversation,
  grouped by localized month and newest first. Every tile shows filename,
  origin and timestamp. Stored media references show a placeholder tile until
  opened; images page in the existing full-screen viewer, and audio/video use
  the existing players. A `Load earlier` action reuses the transcript's
  older-page read and stops after three consecutive pages with no new media.
  No gallery database or background sync exists, and project files and
  artifacts are not mixed in.
- **Artifacts** (V2 and only when the server location enables
  `experimental.artifacts`) lists published results with title, provider, entry
  kind and update time. Opening one inspects files as plain text; generated HTML
  and scripts never run in the app. Artifact URLs have no upstream
  provider-ownership guarantee, so absolute HTTP(S) links are treated as
  untrusted, require confirmation, and open in a browser without OpenCode
  credentials. The app never publishes, edits or deletes artifacts and never
  enables the server flag.
- **Export session** (V2) writes the server's native transfer JSON through the
  system save/share sheet. Redacted is the default and explains that it is the
  server's placeholder redaction, not anonymization; a full export carries a
  warning and requires a second explicit confirmation. Sanitized exports use a
  neutral filename.
- **Plugin GUIs** opens the active plugin panel whenever the connection has at
  least one installed plugin advertising a GUI. It is not gated on the open
  session, is hidden on web, and opens above the actions menu. Optional
  application halves run once per connected server installation in the
  background host (pausing timers off-screen) so supervision, notifications and
  session-status badges keep working without an open panel; plugin panels and
  application halves share the sandboxed capability-scoped host documented in
  [plugin GUIs](../architecture/plugin-guis.md).

Session actions adds **Import session** only on V2: choose a JSON transfer,
review the parsed title and destination, then import. Existing chats are never
replaced, permission rules, session metadata and staged reverts are not
restored, subagent chats are refused in this phase, and nothing runs until the
user sends a message. The imported chat opens only after the server returns its
identity and the original destination is still active. An uncertain import is
never retried automatically.

Transcript Markdown renders LaTeX math natively and follows the theme. Mermaid
diagrams remain fenced code with copy.

## Abort Behavior

When a session is running and there is no draft content, the main composer action aborts the active session.

Abort behavior:

- clears pending completion notification tracking for the session
- calls the server abort endpoint
- refreshes sessions, messages, diff, and todos

## Auto-Approve Behavior

On OpenCode 2, Chat and the server's Approvals settings change the same
device-local policy for that connection. When enabled, the app approves pending
requests once. The composer Approvals sheet presents Manual approval,
Auto-approve and, on OpenCode 2.6.5 and later with a session or New Chat
destination, Unattended as three equal radio choices. The effective mode is
Unattended when the session holds the canonical server rules (or the new-chat
draft stages it), otherwise Auto-approve when the device preference is on,
otherwise Manual. The toolbar icon and label reflect that mode.

Selecting a different mode applies it immediately and dismisses the sheet;
selecting the active mode only dismisses it. Switching between Manual and
Auto-approve changes only the device preference. Selecting Unattended writes one
allow-all session rule and saves the replaced rules with the owning session ID
in session metadata. It is server-owned and keeps working while the app is
closed or disconnected. Leaving Unattended restores the saved baseline, or
clears the canonical session rules when no usable baseline exists, before
applying the chosen device preference. If another client already changed the
server rules, the actual server state is kept instead of restoring over those
changes. A failed change leaves the confirmed state and uses existing error
handling.

Unattended overrides agent and session rules, but mandatory server policies and
required approvals still apply. Pending requests are not approved by activation.
Subagents and forks created while it is active copy the rules; disabling the
parent does not change existing children. The app does not copy an Unattended
ruleset into a new root chat; New Chat enables it only when explicitly staged,
applying the canonical rules and baseline metadata atomically in `session.create`
and confirming the response before publication or the first prompt/command.
A failed or unconfirmed configuration preserves the draft and reports the error
instead of downgrading. Device Auto-approve skips a session with the
server-confirmed Unattended rules so it cannot answer remaining mandatory
approvals. The native write has no compare-and-swap, so an undetected change in
the final read-to-write window remains last-writer-wins. See
[ADR 0079](../adr/0079-server-side-unattended-permissions.md) and
[ADR 0080](../adr/0080-three-mode-approvals-selector.md).

## Provider / Model / Reasoning Selection

The chat composer exposes runtime choices directly.

Behavior:

- only configured providers contribute models to the model picker
- model choices are also filtered by the enabled-model list from Settings
- the picker shows the provider alongside the selected model, groups results by provider, and searches provider/model names and IDs
- the picker pins the currently selected model and the recently used models at the top; these sections hide while a search query is active
- the picker reflects the active session's model and variant. Choosing a model keeps the sheet open so its reasoning level stays reachable; the staged model and variant are applied together through `session.switchModel` once the sheet is dismissed, and the chosen model is recorded in the recent list. The session row shows the new model and variant immediately and restores the previous choice if the server rejects the switch
- the agent control shows the chosen mode immediately and restores the previous mode if the server rejects `session.switchAgent`; model, variant and agent selections share the same optimistic path
- when the session has no explicit model, the picker reflects the server's effective agent/config default. New sessions inherit the newest same-project session's agent, model/variant and, unless auto-approve is on or that source is Unattended, permission rules; otherwise they keep the server default
- legacy app-level model defaults are ignored; they are not copied into a session because they cannot be assigned safely across existing sessions
- OpenCode 1 does not expose the supported session model-switch operation, so manual model and variant selection is available on OpenCode 2 only
- discovered model metadata comes from nested attachment/input modality, tool-call, reasoning, status, and context/output limit capabilities
- OpenCode 2 preserves server-reported model variant IDs, shows `Default` plus the chosen model's variants, and stores the choice on the session; models without variants hide the selector
- commands and prompts use the session's stored model. Auto-routing may temporarily switch the session for a routed turn; the server records the resulting session model
- on OpenCode 1, the existing Low/Default/High reasoning control continues to affect the generated system prompt; OpenCode 2 reasoning selection is a server model variant, not a prompt hint

The session's agent and model choice take precedence over config defaults. A
new session inherits the newest same-project session's agent and model
(including its variant), and otherwise follows OpenCode's defaults. Opening an
existing chat uses the session first and the newest user message only as a
fallback; auto-approve keeps precedence over session permission rules. An
Unattended source contributes its agent and model but not its replaced session
rules. See [ADR 0054](../adr/0054-session-chat-configuration-inheritance.md) and
[ADR 0079](../adr/0079-server-side-unattended-permissions.md).

## Session Title Summarization

If a session has no title after a prompt is sent, the app asks the server to summarize the session title using the selected model.

If summarization fails, the session simply remains untitled.

## Settings Screen Detailed Behavior

Settings follows the [design system](../design/design-system.md). Home shows App preferences
(Appearance, Chat & responses, Voice & audio, Notifications, Language, About &
support), Connections (Connection, eligible native Client MCP, and eligible Cloud Link), then Selected server
(AI & providers, Extensions, Approvals, Diagnostics). Every category opens
in the existing content-sized sheet; longer content scrolls below its fixed
Close header. Connection and provider forms retain their keyboard-safe surfaces.
Server and project selectors list only connected servers; disconnected,
connecting and unavailable profiles remain in Connection management so they can
be reconnected.
Server selection is made once on Settings home; server category sheets do not
repeat the selector. Diagnostics has no project selector because it reports
connection- and device-scoped state only. Extensions shows its project selector
inside the This project scope and hides it for All projects.

Local search matches localized labels, descriptions and curated category keywords.
Results identify a setting and category; selecting one reveals its control,
including a collapsed group or extension tab, without changing values or
submitting a form. Closing retains the query; Clear restores categories. No
credentials, current values or server-returned content are indexed. Platform and
capability gates apply to the catalog as well as the rendered controls.

Appearance contains theme/color/density; Chat & responses contains transcript
size/layout, response style and supported prompt delivery. Notifications also
contains Android widget previews. About & support contains app version, support,
platform-supported update preferences and Review setup, which preserves existing
configuration. Voice shows everyday playback/sound controls first; input setup,
playback packs, diagnostics and automatic model routing use expandable groups.
Required setup, downloads and errors stay visible. Shared onboarding controls
retain their intentional step order and explicit permission/download actions.

### Connection Section

Lists the connections the user has saved plus the connection currently in use.

Behavior:

- each connection is a collapsible row; expanding shows its server URL and username, and reveals Connect, Edit, and Delete for that connection
- the active row shows an `Active` (or `Connecting`) badge; the active connection always has a row, titled `Current connection` while it has not been saved as a profile yet
- `Add connection` offers three choices in order: Scan QR code (local network, native only), Manual, and Cloud Link. FOSS builds show Manual only because the camera, Play Billing and store-install check are absent. Manual opens the shared scrollable full-screen form for name, server URL, username, password, and an optional set of custom HTTP headers; its keyboard-safe primary action, `Save & connect`, stores the profile (password and header values in SecureStore, metadata in AsyncStorage) and switches to it. Scan QR code opens a dedicated full-screen camera flow that accepts the code shown by `opencode pair` or a QR image imported from the photo library, and saves and connects automatically. Cloud Link opens the guided assistant
- manual HTTP connections remain supported for trusted local networks. When the entered URL uses HTTP, setup shows that traffic is unencrypted and recommends HTTPS for remote servers
- manual connections on native platforms can also import a PEM/DER CA or self-signed certificate. It is trusted only for that server's `host:port`, applies to API, SSE, and terminal WebSocket traffic, and is encrypted at rest (AES-256-GCM; key in SecureStore). The field shows the subject, issuer, expiry and SHA-256 fingerprint and supports replace/remove. It is hidden for Cloud Link and cleared when the server is detected as OpenCode 1. Certificate failures surface a distinct message instead of the generic unreachable copy
- manual connections can also use OpenID Connect, with or without the server password. The form takes an issuer URL, client ID, scopes, the request header that carries the token (default `X-Auth-Request-Access-Token`, raw JWT) and an optional redirect URI; the redirect URI defaults to the app's own scheme and is shown so it can be registered with the provider. When a password is also set, requests keep Basic `Authorization` and add the JWT header; a passwordless connection uses `Authorization: Bearer` plus the token header. `Sign in` opens the system browser (never the in-app WebView) with PKCE, and the form reports signed-in, expired and signed-out states. The token renews silently. Temporary provider failures preserve the session; only an invalid or revoked refresh grant requires `Sign in again`. OIDC requires HTTPS (with explicit HTTP loopback development exceptions) and the registered app callback scheme. Tokens are encrypted at rest and never appear in the profile metadata. Cloud Link connections keep their device credentials and do not offer this option
- `Edit` opens the same form for that connection: for a saved connection it updates the stored profile (and the live settings when it is active), for the current unsaved connection it updates the live settings only
- editing the active connection never reconnects on its own; the row's Reconnect action does that, so an in-flight session is not dropped
- the active connection cannot be deleted; other connections offer Delete
- selecting Connect on another connection switches through `switchConnection()`, which persists the outgoing profile's catalog and routing preferences, restores the target profile's, clears all server-derived state, and reconnects with the target credentials
- if the focused connection errors or is disconnected while another enabled connection is healthy, chat focus moves automatically to the last healthy server (or the next connected server) and is persisted; the failed connection remains available in Connection management for Reconnect, but disconnected, connecting and unavailable servers are omitted from server and project selectors
- retryable connect failures retry automatically (1/2/5/10/20 s) while the workspace is visible and online; auth, entitlement, and incompatible-server failures require the user's action
- the Chat header shows a compact offline/reconnecting/polling/slow-link notice. Offline pauses SSE retries and polling; connectivity restoration reopens the stream and runs a critical reconcile
- a prompt attempted while offline stays visible as queued and is admitted once after reconnect. A timeout, transport failure or gateway 502/503/504 with an unknown server outcome is marked delivery-uncertain and is never replayed automatically; a definite rejection stays visible as rejected with its input retained
- values are persisted locally; passwords and custom gateway headers stay in SecureStore while name, URL, and username live in AsyncStorage; OpenID Connect access and refresh tokens are AES-256-GCM encrypted with their key in SecureStore
- Settings shows Connection in the Connections group; its content-sized overlay contains the server message, last checked timestamp, labeled Reconnect action, and saved connection rows

### Client MCP Section

Native V2 connections on OpenCode 2.1.4 or newer can expose selected mobile
tools to agents on that server. The section appears in Connections for native
builds and reports off, offline, unknown-version, unsupported, connecting,
available, unavailable, or authentication-required status. Client MCP and all
three capabilities start off for each connection. Changes are saved with the
connection's workspace preferences. Editing a manual server identity or its
credentials clears consent; renewal of the same Cloud Link machine credentials
preserves it.

- **Screenshots** asks for approval on every call, names the requesting
  session when available, and shares only the current screen on regular app
  routes. Settings, onboarding, pairing, sharing, and service routes cannot be
  captured. The approval sheet is excluded from the image. Captures are JPEG,
  at most 1280 pixels on the longest edge and 512 KiB.
- **Speak text** reads up to 500 characters using the selected speech engine,
  voice, and rate. It does not interrupt conversation or active readback and
  does not switch engines if the selected one is unavailable. The tool reports
  when speech starts.
- **Local notifications** schedule a device notification only when the app
  already has notification permission. It does not request permission and
  respects the session's local attention-alert preference. Titles are limited
  to 80 characters and messages to 240.

The socket is opened only for an enabled, foreground, connected V2 workspace
with a known supported server version. It closes when the connection or app
leaves that state. Client MCP is not available on web.

### Cloud Link Section

Purpose:

- show verified Cloud Link access and manage the store subscription, owned machines, and connector-exposed services

Behavior exposed today:

- the row sits below Connection in the Connections group and only appears for installs that came from the App Store or Google Play; directly installed APKs, F-Droid/FOSS builds, production web, and non-store iOS builds never show it (the development web E2E harness keeps it through `connectPilot.testing`)
- inside the section the order is: access status summary, Exposed Services, the subscription group (Manage subscription, Restore purchases, and native offers/Subscribe while inactive), then Machines last, with a Learn more footer row
- the section opens without requesting camera access, pairing a machine, purchasing, or restoring
- progress, error, notice, and Retry feedback stays attached to the subscription actions
- an existing Cloud Link connection profile and its deep links keep working even when the store-install check hides the section

### Exposed Services Section

Purpose:

- let a paired Cloud Link device add, replace and remove the connector's exposed service paths remotely over the existing tunnel

Behavior:

- the subsection is always rendered inside the consolidated Cloud Link Settings section. Services belong to one Cloud Link machine: the provider targets the active connection when it is a Cloud Link machine, and otherwise resolves a saved Cloud Link profile (explicit selection, then last-used, then the only/first saved machine), because the connector's management API authenticates the device on the machine's own origin. Manual connections therefore still manage their Cloud Link machine's services
- a Machine selector appears when more than one Cloud Link machine is saved; rows, addresses, and Copy link use the target machine's `serverUrl`, never the active connection's
- a notice names the target machine when it is not the active connection, with a Switch to this machine action that reconnects it
- with no saved Cloud Link machine the subsection explains that a machine must be connected instead of hiding; expired or rejected credentials surface an explicit state with Reconnect
- opening (or re-opening) the Cloud Link section re-fetches `GET /_cloudlink/services` and `GET /_cloudlink/version` for the resolved target, because the connector's tray or CLI can change the list out from under the app
- Add/Edit opens a full-screen route (`features/cloud-link/ui/service-screen.tsx`), not an inline overlay form; Save returns to Settings with the Cloud Link section reopened. The form covers id (create only), optional name, path, target, enabled, access (`private`/`public`) and strip-prefix; the id is fixed when editing
- on management revision 2 the form also picks a `port` from the connector's `service_ports`; the path is optional (empty serves the port root, and the strip-prefix toggle only applies to path services), the picker marks ports already in use and disables them for the mode being edited (a root service needs a fully free port; a path service may share a root-free port)
- revision 1 and unknown older connectors stay on the legacy path-only form on `:8443` with a non-blocking "update your desktop connector" hint; root services and the port picker require revision 2
- the app mirrors the connector's validation before sending, and shows the connector's own message when the server rejects a request (for example `400` invalid service)
- a successful save renders the stored canonical values the connector returns, not the request values
- each row shows name, the full `https://<server host>:<port>/` or `https://<server host>:<port><path>/` link, the address (`:2053` or `:8443/app`) → target, access and enabled state, with Edit, Copy link, and Remove
- changes apply to the running proxy immediately and are persisted; no connector restart is required

### AI Defaults Section

Purpose:

- show configured providers
- add additional providers
- control which configured models appear in chat

Behavior:

- providers that expose a key/OAuth login method (or a V1 generic API-key fallback) appear in a searchable `Add provider` selector; providers with no interactive method are omitted. Already-configured providers stay listed (marked "add another account") so another account can be added for any provider
- configured providers are listed once as expandable rows; each header shows the selected model count, an expand/collapse chevron, and a remove action
- expanding a provider reveals its OpenCode 2 labeled accounts (the active one is marked; tapping an inactive account switches to it and the close action removes it) and its models
- models are grouped by provider in independent accordions; several providers can stay expanded at once
- each model can be toggled on/off from the enabled list
- newly discovered models are enabled by default; the `Enable new models by default` preference turns this behavior off while keeping new models available to enable manually
- if all stored enabled models disappear, all currently available configured models become enabled by default

### Provider Configuration Behavior

The app supports two auth styles:

- OAuth
- API/manual auth

Behavior:

- provider auth metadata comes from the server; V2 integration forms map into the same prompt model (text/select/number/integer/boolean/multiselect/external with `when` conditions)
- if the server returns no auth methods for a non-known-OAuth provider, the app falls back to a generic API-key flow
- provider setup is a full-screen two-step flow: pick a login method from a dropdown, then configure it; the dropdown dismisses on selection and the step advances
- OAuth routing is driven by the server's returned method, not by the presence of instructions; `auto` never asks for a code, `code` collects one
- `auto` OAuth (loopback callback or device/pairing flow) shows any pairing code and instructions with explicit copy controls plus an open/copy link action, opens the browser, and polls the server attempt until it completes (bounded, fifteen minutes, matching device-code expiry); after the user enters the code on the provider site the app finishes on its own
- `code` OAuth shows the instructions and link, opens the browser, and collects the authorization code on the setup step; a redirect back to the app scheme is captured opportunistically and submitted directly, but is not required
- pairing/device codes live inside the server's instruction text; the app best-effort extracts the code into its own copyable field and always shows the full instruction text
- dismissing a pending OAuth flow cancels the server attempt on OpenCode 2
- if API auth is selected, auth values are normalized and sent to `client.auth.set` (V1) or the V2 credential endpoint
- after successful auth, the provider is enabled in server config and capabilities are refreshed
- configured providers can be removed, deleting stored credentials and disabling the provider in config
- on OpenCode 2 a provider's stored credentials are listed as labeled accounts inside the provider's expanded settings row; one is active, and the user can switch the active account or remove an account. A provider's accounts are those credentials whose integration serves one of the provider's login methods
- the Add provider picker lists every provider with an interactive login method, including already-configured providers (with an "add another account" hint), so a second account can be added for any provider

### Notifications Section

Purpose:

- help the user enable local notifications for task completion
- show a debug-style summary of notification readiness

Behavior:

- on supported platforms, permission status is read from the system
- Android users can be deep-linked to notification settings and battery-related settings
- `Enable notifications` requests permission and refreshes status
- startup initializes notification handling without displaying a permission prompt
- permission and background-task registration are re-read when the section opens and when the app returns to the foreground; the section has no manual refresh action

### Diagnostics Section

- reports `/global/health` status and OpenCode version when available
- reports global event stream state, describing non-connected states as polling fallback
- reports normalized network type, online/offline, constrained/metered state, automatic reconnect attempts, and local p50/p95 request latency with failure/retry counts
- reports MCP counts when the endpoint is available
- reports the last JS error recorded on this device (message, time, and a fatal/handled chip) or a neutral empty state
- records structured logs, spans and metrics locally by default, bounded to about 7 days or 10 MB; normal/verbose levels are selectable
- shows local storage usage, retention, recent events filtered by severity, key metric summaries and the most recent failure
- exposes a master remote-telemetry switch plus separate crash-report and usage categories when an OTLP backend is configured; defaults are enabled, but FOSS and unconfigured builds hide remote controls
- exports a sanitized ZIP report on explicit action and clears local history immediately; neither action uploads anything
- each diagnostic request fails independently and can be refreshed manually; Refresh also re-reads the recorded error

### MCP Servers Section

- adds local MCP commands or remote MCP URLs
- refreshes status when the section opens, on MCP events, and after runtime actions; it has no manual refresh action
- connects or disconnects servers
- enables/disables and removes configuration through config updates
- starts remote OAuth in the browser and submits an authorization code callback

### Extensions Section (V2)

Related decision: [ADR 0023](../adr/0023-focused-extension-editors.md).

- manages MCPs, plugins, agents, skills, and slash commands for either the active project or the user-global configuration
- shows installed extensions before add/edit forms; focused editor sheets preserve drafts across Setup/Instructions tabs, discard unsaved changes on close, and retain inputs after failed saves
- labels scope as This project or All projects and keeps its server/project context visible; global edits save immediately
- shows read-only safety warnings immediately and groups config paths, Markdown directories and backup recovery under Configuration details
- agents choose models through a searchable, provider-grouped picker with inheritance and variants, independently of chat model visibility; Advanced retains custom IDs and frontmatter
- permissions use ordered action/resource/decision rows for V2 rules; legacy/custom shapes retain source editing without conversion
- local MCP setup uses an executable and individual arguments without shell parsing; remote setup validates an HTTP(S) URL
- skill creation and editing share structured fields and an automatic-invocation switch; advanced source editing and unknown metadata/comments are preserved
- backs up and atomically replaces config and Markdown files; validates the temporary content, verifies the server-reloaded key or definition, and restores the backup on failure
- disables mutations for system-managed config, symlinks, Windows servers, ambiguous global roots, unreadable/invalid JSONC or frontmatter, and servers without the required shell support
- adds/removes MCP config entries while retaining runtime connect, disconnect, and OAuth controls
- adds/removes plugin package or local targets; warns that plugins execute code on the server
- shows a package plugin’s installed version and an update badge when the server reports one. Check for updates is explicit; Update applies to the installed package server-wide and the server reloads it. Local, built-in and SDK plugins have no package update action, and the app never checks on startup, auto-updates, or installs/removes through shell workarounds
- creates skills under the selected scope, edits local `SKILL.md` content, and moves removed skills to `.opencode-mobile-trash`
- creates agents as `.opencode/agents/*.md` (or global `agents/*.md`) by default; lists, views, edits, renames, and removes Markdown and JSONC agents, exposing description, mode, model, permissions, and instructions
- creates slash commands as `.opencode/commands/*.md` by default; discovers and edits existing Markdown commands in canonical and legacy directories; keeps JSONC commands editable in place
- offers an explicit JSONC storage choice for new definitions and never migrates existing JSONC entries silently
- marks a JSONC definition that is overridden by a same-name Markdown file, keeps it removable, and prevents duplicate name creation across formats and scopes
- lists legacy `mode`/`modes` agents and inherited definitions read-only
- shows General entries as shared/read-only in Project scope
- omits OpenCode built-in plugins, embedded skills, built-in commands, and built-in agents because they cannot be changed from the app
- refreshes capabilities, commands, agents, MCP status, and the extension snapshot after a successful change

### Voice Section

Purpose:

- configure speech input, playback, and conversation behavior
- switch explicitly between System speech and On-device voice

Behavior exposed today:

- System/On-device input mode with an active-path status card
- prefer on-device system recognition when System mode is active
- auto-play assistant replies
- confirm voice commands before sending (on by default)
- require a wake phrase (on by default; off enables immediate listening and re-arm)
- end-of-speech pause for system conversation commands (default 3 s, adjustable 1.5–5 s) so an interim-only transcript settles without waiting for the recognizer limit; recognizers that report end-of-speech but finalize later get a longer grace period before a forced stop
- read interim assistant progress updates in conversation mode (off by default)
- working sound enable/disable
- conversation wake phrase (default `hey code`) when System mode is active and required
- optional on-device wake word with pretrained models and voice verification
- base-pack and command-model status, sizes, and separate install guidance
- speech locale override
- speech rate
- working sound variant and volume
- playback engine: System or On-device
- system-voice selection with automatic best-available voice selection and an Enhanced quality label
- optional on-device Pocket English with two fixed CC0 reference voices; the model is downloaded only after the user chooses it
- per-model install status, shared model size, removal, preview in the model's language, language-fit notice, and model/voice license links; speaking rate is hidden because Pocket uses a fixed pace
- retained legacy voice files remain counted in storage and have an explicit cleanup action; opening or updating the app never deletes them
- voice check (microphone/speech permission, recognition availability, on-device support, selected playback engine/model, and a playback test) with an app-settings shortcut; capability and permission checks re-run when the section opens and when the app returns to the foreground, without a manual re-check action

The local setup checklist is shown only in On-device voice-input mode. It keeps
voice enrollment disabled until the models are ready and reveals voice
verification only after a profile exists. Enrollment waits for microphone
frames before showing the recording state and offers a retry if capture fails
to start. An Android System recognizer that ends immediately without speech
tries the available compatibility modes before showing a retry message.
Response scope and next actions live
in the separate Responses section so they do not look like voice-engine
settings.

Playback is independent of the input mode. The system voice is always
available and remains the default. On-device playback requires an explicitly
selected, installed voice; removing its model switches playback back to System.
Models are never bundled or downloaded automatically. The catalog currently
offers Pocket English with two fixed reference voices (Javert and Marius).
Spanish, French, German, Portuguese, Hindi, Chinese and Japanese use the system
voice; downloaded Piper/Kokoro files and preferences from earlier versions are
retained but reported unavailable.

All assistant readback goes through one speech pipeline:

- markdown headings, links, inline code, and list markers are converted to
  speakable prose; fenced code and tables become short localized cues
- file paths and identifiers are expanded into readable words
- a small pronunciation lexicon covers project terms and common acronyms
- long replies are split at paragraph boundaries first, then at sentence
  boundaries, with a short gap between chunks
- system playback validates the saved voice, prefers an Enhanced voice in the
  requested locale when the user has not chosen one, and reports a watchdog
  error if the synthesizer never starts or finishes
- on-device playback synthesizes WAV chunks and plays them through
  `expo-audio`; each request has a unique temporary filename, the next chunk is
  generated while the current one plays, and a pre-audio failure falls back to
  the system voice
- stopping playback silences audio and invalidates stale results immediately;
  native inference that cannot be interrupted drains before resource release
- if the selected voice language does not match the speech locale, playback
  falls back to the system voice instead of reading in the wrong language


### Responses Section

Purpose:

- configure response style controls that are implemented as system prompt hints

Behavior exposed today:

- response scope (`brief`, `balanced`, `detailed`)
- include simple next actions toggle

These settings are independent of the selected voice input mode.

Working sound runs while a prompt is being submitted or any session is non-idle when enabled. It is stopped while conversation mode is listening or speaking and after work becomes idle.

Voice input degrades gracefully instead of failing outright:

- recognition availability is re-checked when listening starts, not only on mount
- an on-device attempt that fails because the language model is missing, or because Siri/Dictation is off, retries once through network recognition before surfacing an error
- on Android, a recognizer that never reports a native start is retried once without continuous capture and punctuation, then once with a Google recognizer when one is available; only then is a retryable start error shown
- Android 12 and older conversation recognition uses single-utterance sessions because segmented continuous capture is unavailable there; the app re-arms after each segment
- when no OS recognizer exists, conversation mode still starts in On-device voice mode because its wake and command recognition are local; dictation stays unavailable
- errors are classified so the UI can offer the right next step: retry (including re-prompting while the OS still allows it), open app settings after a denial, or no action when device policy restricts speech recognition
- speech playback validates the selected voice and falls back to the system default when it no longer exists, and a watchdog reports an error if the synthesizer never starts or finishes

Existing configuration is unchanged: the on-device toggle still prefers local recognition, and onboarding only requests permission when the user chooses to enable voice.

Important current implementation note:

- response scope and next-actions settings do not change app layout; they only shape the generated system prompt sent to the server

### Language Section

Purpose:

- choose the app interface language, or follow the system default

Behavior exposed today:

- options are built from the supported language list (English source plus Arabic, Hebrew, Russian, Spanish, Hindi, German, French, Simplified Chinese, Portuguese, and Japanese)
- `System default` follows the OS locale; an explicit choice overrides it
- the choice is persisted with chat preferences and applied immediately
- Arabic and Hebrew use right-to-left layout and navigation direction
- the interface language also drives `Intl` date, number, currency, and relative-time formatting

### Update Section

Purpose:

- control whether the app checks for store updates and how often

Behavior exposed today:

- an enable toggle turns update checks and offers on or off
- the check period is When available (default), Daily, or Weekly
- "When available" checks on every foreground entry so a new version surfaces immediately; Daily and Weekly throttle discovery to that interval
- the preference is persisted with the app update state, and the group is hidden when the update module is unavailable (web, FOSS, development, or iOS without a configured store ID)

### Support Section

Purpose:

- let users rate the app, send improvement feedback, or reach the support page

Behavior exposed today:

- `Rate us on Play Store` opens the Play Store listing, shown only on Android builds without the foss variant
- `Give us feedback` opens the GitHub issue tracker
- `Open support page` opens `https://getopencode.app/support/` in the browser
- no domain state or persistence; the section only opens external URLs

## Conversation Mode Detailed Behavior

Conversation mode is a hands-free loop around one active session.

Entry requirements:

- server must be connected
- no current send operation may be active
- no pending permission or question interaction may be present
- there must be or become an active session

Loop behavior:

The full-screen view shows the voice target, a compact voice cue and waveform,
and a small scrollable window of the target chat. A Working indicator reflects
the target's busy or retrying server status. The window follows new messages
until the user scrolls away, then offers Latest. Fades indicate overflow at
each edge. Pending requests expose Review and pause the microphone.

1. If the wake phrase is required, listen continuously for it; otherwise start
   listening immediately.
2. Collect transcript from speech recognition. With a wake phrase, discard
   everything before the phrase; without one, treat every recognized utterance
   as a command.
3. After the phrase, capture the command; ignore noise-only segments.
4. When a final command settles, show it for confirmation when enabled. Only an
   exact final “yes” or a touch Send submits; retry captures again without the
   wake phrase, edit sends corrected text, and cancel/timeout never submit.
5. When confirmation is disabled, submit the settled command directly.
6. Immediately re-arm input. The next command can steer or queue work while the
   assistant is still running.
7. Independently wait until the session is idle and detect the latest assistant
   reply after the submission baseline.
8. Speak the final assistant reply, pausing input while TTS owns the audio
   session. If `Read progress updates` is enabled, completed interim assistant
   bubbles (“On it…”) are queued and read in order before the final reply.
9. Resume listening when readback finishes. A pending permission or question
   pauses recognition and readback while it is answered, then resumes the same
   conversation. Conversation mode stays active until the user stops it.

While conversation mode is active, the user can supervise sessions on the
active OpenCode server using a small set of exact, localized command forms:
This behavior follows [ADR 0068](../adr/0068-local-voice-session-supervision.md).

- “List active sessions” or “Which sessions are working” reads sessions whose
  server status is working or retrying.
- “Switch voice session to [session]” navigates to a uniquely named session in
  the current project and makes it the voice target.
- “Tell [session] to [instruction]” (also “Tell the [session] session to
  [instruction]”) sends the instruction to that session through the existing
  prompt admission path.
- “Read the latest response from [session]” reads the latest assistant reply
  and names its session first.
- “What is the status of [session]” reports the server-provided working,
  retrying or idle state and any pending permission or question. Idle is not
  reported as proof that work is complete.
- “Return to my voice target” returns the displayed chat to the session already
  receiving voice instructions.

Only a complete command form is treated as an application command. Other
utterances retain the existing confirmation and submission path as coding
prompts. Session names match an active session ID or exact normalized title;
the current project disambiguates duplicate titles. Archived or missing names
are reported as unavailable. Ambiguous names are listed for clarification and
never receive a prompt. Voice switching is limited to the current project;
status and readback can reference another project on the active server when its
existing project data is available. Voice supervision does not select another
server or create a session.

Delegated instructions use the same confirmation preference and prompt
admission safeguards as ordinary voice input. The app reports whether the
instruction was accepted, queued, uncertain or not submitted. An uncertain
admission tells the user to check the target session before retrying. Existing
steering or queue delivery preference applies unchanged. Conversation mode
remains attached to its voice target while delegated work runs, so the user can
continue issuing commands. External replies are not announced automatically;
the user asks for them explicitly. Session transcripts remain the only durable
chat history, while application command feedback uses the existing readback
queue.

Submitting a new command drops queued progress readback and starts a fresh
baseline for the new reply. A wake that times out without a command keeps the
pending readback queue so a false start does not swallow the reply. The
confirmation prompt is bounded and uses a short spoken fallback for long
commands; the full text stays visible.

Input and readback are separate state machines. `armed` (or no-wake `listening`)
does not wait for a reply, and `speaking` does not disable the next turn
permanently. In no-wake mode, reply readback still takes priority over idle
listening but waits for an in-progress command to finish.

Additional behavior:

- screen is kept awake while conversation mode is active
- a full-screen overlay is shown
- conversation mode pauses audio while a permission or question requires on-screen input, then resumes the same conversation
- TTS failures surface feedback and leave input ready instead of silently ending
  the loop
- a phrase-only turn re-arms after six seconds without a command
- if recognition ends after the phrase but before a command, the command window
  survives the restart instead of asking for the phrase again
- phrase matching is case- and punctuation-insensitive; a joined form such as
  `heycode` also matches, as does a compound split such as `hey open code` for
  `hey opencode`
- every recognizer alternative is checked through the final revision of the
  wake segment. Literal phrase prefixes can carry into the next segment for up
  to six seconds.
- the phrase is passed to the recognizer as contextual vocabulary
- recognition still runs while armed; the gate changes submission, not capture
- confirmation stays local to the selected input mode; confirmation speech is
  never sent as a prompt
- no-wake system recognition warns that ambient speech may reach the vendor;
  no-wake mode is foreground-only

Optional on-device wake word:

- Settings → Voice switches the input mode to On-device and selects one of the
  bundled phrases (`Hey code` or `Hey opencode`). The setup checklist shows the
  base wake pack and command model separately. The user must explicitly download
  the missing parts; the default Moonshine pack totals ~152 MB, while Whisper
  tiny multilingual is ~161 MB. Enrolling a voice profile stays disabled until
  the models are ready.
- The KWS model detects the phrase acoustically. Local capture is ready after
  the first valid microphone frame. If startup delivers no frames within three
  seconds, conversation mode releases the recorder and falls back to System.
- If voice verification is enabled and a profile is enrolled, the detected
  segment must match that profile. Rejected turns stay armed and surface
  feedback. Capture stays live across a rejection, so the user can repeat the
  phrase immediately instead of waiting for a detector restart.
- Wake audio is buffered while the native KWS bridge is busy. A slow inference
  pass or model warm-up therefore delays detection instead of cutting the
  phrase apart. Audio captured after the keyword is handed to command capture,
  so the first command words are not lost.
- After a verified wake, the detector stops and a local command session starts.
  A VAD splits the command window into speech turns; each turn is checked
  against the enrolled speaker, and only matching turns are transcribed by the
  selected local model (Moonshine English by default, or Whisper tiny
  multilingual/auto-detect). With the wake phrase disabled, local mode starts
  command capture directly and skips KWS.
- Accepted turns are accumulated until 1.2 seconds of silence, then submitted
  as one prompt. A window with no speech ends after six seconds; the command
  window is capped at fifteen seconds.
- Overlapping speech is not separated. Borderline speaker matches get a
  split-half consistency check and mixed-looking turns are discarded before
  ASR, but simultaneous TV/child speech can still contaminate a turn. Keep the
  tap/confirm fallback for noisy rooms.
- If models, the native runtime, or microphone permission are unavailable,
  conversation mode falls back to the phrase gate and says so.
- Reply and confirmation readback use the selected playback engine. On-device
  readback is prewarmed when conversation mode starts, pauses capture while
  speaking, waits for the audio session to settle, and resumes after an echo
  guard. Barge-in over an active readback is not implemented when a wake phrase
  is required; a new command stops the current utterance. No-wake mode waits for
  an in-progress command before starting reply readback.
- The local input path is foreground-only. The wake phrase remains English
  because the KWS model is English.

## Notifications Behavior

The app attempts to notify when an OpenCode task completes.

Behavior:

- when a prompt is sent, a pending notification tracker is stored locally with a non-secret connection reference (server URL, username, connection scope) and project path; passwords stay in SecureStore
- session notification policy filters optional alerts only. Muted sessions still create and keep pending records, stay monitored and counted by the foreground service, and remain visible in Mission Control; the mandatory service notification shows only a generic monitoring label. Attention only suppresses successful completion alerts, never failures or needs-input alerts. Unmuting while a task is still running resumes its optional presentation
- pending records are keyed by connection scope + session ID, so a task started on one server survives switching to another
- while the app is active, completion can be detected by local app state and trigger a local notification
- completion is confirmed against the server before alerting: the shared settlement read classifies the task as running, retrying, blocked, failed, aborted, finished, or unknown, and only a terminal finished/failed result clears the record and notifies. A terminal result also requires an assistant response created after the tracked request, so an accepted prompt that has not started answering (or was never delivered) stays unknown and is retried instead of alerting. A record created in a previous app session waits for that confirmation instead of trusting a cached idle status.
- completion copy distinguishes finished from failed; interrupted (aborted) runs are dropped without an alert
- a record that belongs to another project is left in place instead of being cleared from the active project's session list, so switching projects cannot silently drop a completion. It is notified on return or by the background monitor.
- completion and needs-input notifications carry a non-secret route payload (session, project, connection scope) so a tap reopens the owning connection, project, and session through the existing deep-link resolver
- a locally observed needs-input alert fires once per block episode when a tracked task transitions to a permission or question prompt and the app is not foregrounded; each chat reuses one notification that is dismissed when the prompt is resolved, so approvals cannot leave stacked alerts. Requests this client will auto-approve do not alert, and resolving the prompt re-arms the next episode
- on supported native platforms outside Expo Go, a background task checks pending sessions periodically, reuses a credential and session-status read per connection and project, and emits task-complete notifications; a record whose credentials cannot be resolved yet or whose reads fail is kept for a later run rather than discarded

Parity implication:

- notification tracking is coupled to prompt submission and session status transitions
- iOS completion delivery while the app is suspended is best effort: iOS grants background time opportunistically, so a completion is delivered when the app next runs or the system schedules the background task, not immediately
- Android native builds automatically show one silent ongoing activity notification
  for all tasks on the connected server, including other projects and desktop
  tasks. It shows the active count and selected task's tool, thinking, retry,
  queued, or needs-input state. Subagents count as their root task. Notification
  taps open the owning connection, project, and session.
- While work is monitored, an Android foreground service keeps the provider
  stream connected and the task-activity check running when the app is
  backgrounded or locked. The UI safety poll is paused while backgrounded and
  resumes on foreground return. Android 16+ is asked to
  promote the notification to a status-bar chip; OS settings and device support
  determine whether it appears. Older devices use a normal ongoing notification.
- Once all tasks finish, monitoring stops and the same notification becomes a
  dismissible silent result. Failed or interrupted tasks show their actual state.
  No notification is posted before activity. Stop monitoring and dismissal leave
  server jobs running and suppress that notification cycle until a new task starts.
- Idle background discovery is not continuous: desktop work started afterward
  is discovered when the app resumes. Foreground discovery polls every 20 seconds,
  with events triggering reconciliation; monitored work polls every 5 seconds.
  While the SSE stream is healthy, per-tick permission/question probes are limited
  to directories with running or watched work and fall back to every directory when
  the stream is down. Force-stop, removing the app from Recents, and process
  termination end live monitoring. Android service timeouts leave a silent
  monitoring-paused result.
- Android completion notifications use a silent channel, including the periodic
  fallback; needs-input alerts use a separate default-importance channel. iOS
  completion behavior is unchanged. Live activity requires a rebuilt
  native app and is disabled on web, Expo Go, and E2E runs.
- a rewrite should preserve both in-app completion flushing and background completion checking

## Android inbound sharing

Receive files, images, audio, video, documents, text and URLs from another app's
Share menu. Preview defaults to the current conversation; Change lets you pick
another conversation on the active server or New chat in the current project.
Add opens the exact destination and seeds a reviewable composer draft, preserving
existing text/attachments. Only Send submits. Errors retain the payload; Discard
and the ten-minute TTL clear it. An expired payload explains that it expired
instead of claiming there was nothing to share, and the header close action
leaves the staged payload intact while the explicit Discard action clears it.
The conversation picker shows loading, empty, selected, and retry states and
keeps New chat available for the current project. Up to ten items and 10 MB per
file; rejected items remain visible as warnings, and selected-model capability
checks apply. iOS receive parity remains deferred.

## Quick Actions And Home Widget

Launcher quick actions (iOS and Android) and the Android home widget surface
recent tasks without opening the app.

Quick actions:

- dynamic-only items, capped at four: `New chat` plus up to three running/recent
  sessions selected from the connected servers' catalogs (`features/sessions/model/active-sessions.ts`)
- session labels fall back to the untitled chat copy; labels follow the app
  language and refresh when sessions or the language change
- publishing is debounced and only happens while the app is foregrounded;
  Android throttles dynamic shortcut updates from the background
- a session item carries only `{ sessionId, projectPath, connectionScope }` and
  opens through the same resolver as an external deep link, so opening a session
  from another saved connection switches connections first
- tapping `New chat` creates a session through the provider and lands on Chat;
  when the app is not connected, no items are published
- no static shortcuts, no config plugin, and no approve/deny/reply actions

Android home widgets:

- Latest replies: one newest readable assistant message per three most recently
  updated root chats on the active connection, with bounded excerpts, status and
  file-only reply summaries; tap opens that chat.
- Awaiting actions: up to three conversations with permission/question counts,
  short request excerpts and overflow count. Descendants group under parents;
  global requests appear once. Responses happen in the app after tapping.
- Plan progress: current chat's real todo steps, completed/total count, current
  step and upcoming steps, plus complete/empty states. The widget reads the
  current chat's scoped plan data, which also drives Mission Control progress.
- Resizable light/dark layouts with accessible names and bounded rows. Existing
  SessionWidget placements become Latest replies; two new widgets are available.
- Reads use global SSE and existing polling even with the chat library closed or
  notifications denied. Headless handlers only render last-known storage.
- Absolute last-successful update times remain visible when suspended. No new
  background worker or continuous idle monitoring is introduced.
- Show widget previews defaults on. Disabling it strips reply/request/step text
  from snapshots and all placed widgets; titles/counts/status remain.
- Gallery labels/descriptions are English-only; rendered widget copy is translated.

iOS widgets and Live Activities remain [deferred](./parity/ios-widget.md).

## Persistence Requirements

The following values are persisted locally:

- connection settings and saved connection profiles (credentials only in SecureStore)
- chat preferences (per active connection; each profile also keeps its catalog and auto-routing preferences)
- one last-opened navigation record holding the selected server and project workspace scope plus an optional chat session ID
- session list/status caches by connection scope and project
- favorites, each carrying its connection scope
- pending notification sessions, each carrying its connection scope
- the bounded Android widget snapshot (routing, timestamps, status/counts and enabled reply/request/plan previews; authentication credentials excluded)

The following values are not persisted and are rebuilt from the server:

- session list
- session statuses
- messages
- diffs
- todos
- pending permissions and questions
- provider/model/agent catalog
- commands, project file results/status/content, VCS info, worktrees, MCP statuses, PTYs, terminal output, and diagnostics

## User-Visible Edge Cases

- If no project exists yet, Chat shows a `Choose a project` prompt.
- If a project exists but no session is ready yet, Chat shows the chat shell with a transcript skeleton while target resolution and the first transcript read complete.
- If connection fails, error copy is shown in the landing/loading states and inside chat content.
- If speech input is unavailable or denied, a user-friendly error is shown with a recovery action (retry, or open app settings after a denial).
- If the native recognizer never starts, Android retries compatibility modes and an available Google recognizer before showing a retryable error.
- If on-device recognition cannot run for the chosen locale, it retries through network recognition before showing an error.
- If TTS cannot speak a message, a snackbar error is shown.
- If sending fails, draft text and attachments are restored locally.
- Send failures remain visible until dismissed, include asynchronous `session.error` events, and can be copied with session/model context for diagnostics.

## Parity Checklist

Any reimplementation should preserve these functional outcomes:

- automatic reconnection after local settings hydration
- project-first session scoping
- the last explicitly selected server, project and chat restored when the app reopens
- transcript + diff + server-owned todo + permission surfaces
- session delete, rename, fork, and revert/unrevert support
- slash command discovery and execution
- project file search/view/status, media preview and download, plus conflict-checked full-file VCS patch save
- experimental worktree creation/removal
- MCP lifecycle/configuration/OAuth management
- ticket-authenticated interactive PTYs with xterm, bounded scrollback, resize, and acknowledged reconnect
- diagnostics
- provider discovery and auth configuration from server metadata
- enabled-model filtering separate from model selection
- OpenCode 2 auto-approval scoped to the selected connection
- attachment conversion from mobile-local URIs to data URLs
- attachment capability enforcement and 10 MB local-file limit
- reconnecting global SSE filtered to the active project, with polling fallback for refreshable session data
- task-complete notification tracking
- optional conversation mode with listen -> submit -> wait -> speak -> listen loop
