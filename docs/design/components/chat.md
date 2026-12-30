# Chat Components

Chat transcript, composer, cards, and attachment presentation. Back to the [component inventory](../component-inventory.md).

## Conversation discovery

The header opens a leading-edge drawer over the mounted chat. The drawer
shows the current conversation, favourites, date-grouped history and optional
archived and subagent conversations. Search matches titles, cached previews,
server names and known project/worktree labels and paths. It includes favourites
and never fetches transcripts just to search.

The scope panel stages server, project, worktree, archive and subagent choices
until Apply. Changing a server clears its project and worktree; changing a
project clears its worktree. Reset restores all workspaces with archives and
subagents hidden. A disconnected selection remains visible until changed.
The row menu opens an action sheet. Rename and notification choices replace
its content, Move uses the existing workspace picker, and Delete asks for
confirmation. Subagent actions can open the parent on the same server.

## Conversation layout

The header provides the drawer, current title and workspace details, conversation
mode and session actions. The composer keeps dictation separate from conversation
mode and exposes agent, model and reasoning through its settings
sheet while writing. Drafts and attachments remain scoped to their workspace.
The transcript places user messages on a neutral surface and assistant responses
on the canvas. Two compact tabs provide Chat and Mission Control. The adjacent More button opens a utility sheet for Terminal, Projects and Settings.

## Chat attachments and pending messages

`attachment-strip.tsx` renders shared 56 px square tiles in the composer,
pending stack and message cards, above each message's text. Images fill the tile;
audio and documents use icons. Filename labels remain available to assistive
technology. Composer removal is a separate 44 px action.

The composer's attach action offers Take Photo, Photo Library and Choose Files on
native iOS (action sheet) and Android (house sheet); web keeps the file picker.
Camera capture uses `expo-image-picker`'s OS camera, is hidden in FOSS builds
where `app.config.ts` removes the camera permission, and passes through the same
10 MB admission, compression, preview and submission path. A picker or capture
that resolves after the composer changed still writes into the chat that started
it (`useChatDraft.appendAttachments`), and the editor/attachment identity is the
URI, never the current array index.

`attachment-preview.tsx` uses the existing overlay sheet for text, audio, video,
and documents. Images open a dedicated full-screen viewer instead:
`attachment-image-viewer.tsx` provides pinch zoom (1–4×), panning while zoomed,
double-tap zoom toggle, explicit Android sizing, a close action, a save/share action,
and optional previous/next paging for the session media gallery.
Text, audio, and video sheet previews expose the same save/share action in the
header. Save uses the system share sheet on native and browser download/open on
web. Closing or backgrounding stops media and aborts pending reads; temporary
native files are released. PDF/Office documents use the system share/viewer on native and browser
download/open on web. Preview loading and URI/file handling live in
`shared/platform/attachments.ts`, with the existing 10 MB limit. Declared oversize
and encoded data are rejected before allocation; unknown-size downloads stop at the
streamed limit. Closing/backgrounding aborts pending reads, and local originals are
never deleted. Image tiles and the full image viewer use contain fit; the viewer
fills the screen. The audio and video players live in
`shared/ui/media-preview.tsx` and are shared with project file previews. Image
tiles carry an expand affordance and dismiss the keyboard before opening.

Composer images also expose Annotate (`features/sharing/ui/image-annotation-editor.tsx`).
Strokes are normalized to the upright image, rendered over the fitted picture, and
flattened by the SVG renderer into a bounded 2048 px JPEG copy. Before SVG
rendering, `expo-image-manipulator` bakes EXIF orientation and caps decode size
with `maxWidth`/`maxHeight`; the final JPEG reuses the existing compression path.
The original file and attachment are untouched; the annotated copy replaces that
attachment only after a successful save. Cancel, Back and backgrounding abort
export, and a ten-second timeout releases temporary files. The editor is lazily
loaded and hidden on web. Saved media references (`media:<hash>`) render a
placeholder tile until someone opens them, then resolve through the connection.
Optional `bytes`, `width` and `height` metadata stays with the attachment;
known oversized blobs are rejected before retrieval.

The chat header's session action sheet groups running background work,
discovered plugin interfaces, outputs and session operations. Each plugin
opens directly in its existing trusted host. Files changed opens the diff
sheet. Media uses loaded history, and artifacts load on demand. The sheet
closes when the connection or session identity changes.

Session media, Artifacts, Export session, and Import session on V2. Files changed
shows the selected scope's file count and structured line totals before opening
the existing diff sheet. All rows use the shared list-row presentation; actions
that open a screen, submenu or modal show a trailing right chevron. Import uses
an arrow into a tray and export an arrow out. Its lifecycle key includes connection, credential revision, project and
session; changing any of them closes the parent sheet and remounts open media,
artifact and export surfaces so stale selections and reads cannot survive.
Session media
(`features/chat/ui/session-media-sheet.tsx`) derives images, audio and video from
the loaded transcript only, dedupes stored blobs by hash while keeping later
mentions, groups them by localized calendar month, shows filename/origin/time on
every tile, pages images in the existing viewer, and offers the existing
`loadOlder` read for older history. After three consecutive pages with no new
media it stops automatically loading older history. It creates no gallery store
and downloads nothing to populate itself.

`pending-prompts.tsx` renders provider-derived OpenCode 2 sending/waiting entries
in a bounded, scrollable stack directly above the composer. It does not own
prompt admission or delivery state. Waiting entries expose a close action that
cancels the inbox item; when the composer is empty, its text moves back into the
composer. Sending entries keep the action disabled until admission completes.

`revert-notice.tsx` renders a muted session-level notice above the pending stack
while a revert is staged. Selecting a message's revert action stops any
in-flight reply, settles it, then stages the revert immediately without a
confirmation dialog. Its close action cancels the revert.
The transcript presentation ends before the server-provided revert boundary:
the selected message and every later message, activity row, tool call, subagent
and patch stay in the retained cache but leave the visible timeline. When the
projection is empty, the notice remains without starter prompts.
The reverted prompt text and attachments are restored to the composer for
editing, so the notice only carries status and the cancel affordance.

Steer/Append selection lives at the top of
Chat & responses, alongside timeline detail, chat text size, and flat
conversation. Appearance holds the theme mode and color theme; language is its
own category and Reset onboarding sits under Support, reopening the existing
setup review without clearing settings.

## Quotes, session mentions and unread divider

`quote-strip.tsx` is shared by the composer, pending stack and user message
cards. It renders plain quoted text (optional client comment) and an optional
remove action; the transcript never re-parses quote text for mentions.
`composer-suggestions.tsx` adds the Sessions group; session suggestions can
replace a multi-word `@` query, and the selected token is shown as `@Title` in
the draft before transport serializes it to `@session:<id>`.

`features/chat/ui/content/new-messages-divider.tsx` is a single keyed transcript row. Its boundary
comes from the existing in-memory presentation map's seen row key; there is no
timestamp read receipt, extra fetch or persisted divider state.

## Chat Components

### `features/chat/ui/chat-view.tsx`

#### Responsibility

- main chat screen controller
- bridges domain state to presentational chat subcomponents
- owns local UI state for draft, attachments, menu visibility, speaking state, snackbars, and voice draft capture
- renders the chat approval alert for `approvals.mcpAuth` (MCP authentication required) with Open link and Dismiss actions

#### Important local state

- `draft`
- `attachments`
- `changesVisible`
- `progressVisible`
- `chatLibraryVisible`
- `isUpdatingAutoApprove`
- `newChatVisible`
- `isStoppingSession`
- `expandedDiffId`
- `copiedMessageId`
- `speakingMessageId`
- `voiceFeedback`
- `sendFeedback`
- failed input retained by `use-chat-draft.ts` when a newer composer edit prevents automatic restoration; the error card explicitly merges it back on Restore failed message

#### Main responsibilities

- determine whether current session is running
- filter transcript into display entries
- coordinate copy-to-clipboard and TTS playback
- coordinate draft speech recognition
- attach files through the current platform picker; native offers Take Photo, Photo Library and Choose Files, while web keeps the file picker
- route prompt send / abort actions
- provide the complete filtered transcript to the virtualized chat list, ending at the server-provided revert boundary while a revert is staged
- switch to the adjacent session on a two-finger horizontal swipe through `use-session-swipe.ts`; the gesture is mounted only on the chat screen so one-finger transcript, code/table scrolling and OS edge-back keep their native behavior ([ADR 0056](../../adr/0056-two-finger-session-switching.md))
- open/create sessions and toggle conversation mode
- execute exact server-provided slash commands and the V2 `/compact` and `/btw` built-ins
- route fork, revert, and revert-cancel actions
- place a reverted user prompt in the composer for editing; sending commits the staged revert
- discard a waiting steer/queue prompt and move its text into an empty composer

#### Main child components

- `ChatHeader`
- `ChatLibrary`
- `TranscriptList`, `ChangesOverlay`, `PendingInteractions` (from `features/chat/ui/content/`)
- `PendingPrompts`, `RevertNotice`
- `ChatComposer`
- `Snackbar`

### `features/chat/ui/content/`

#### Responsibility

- `transcript-list.tsx`: render the transcript area, empty states, connection issues, and load older history on scroll-up; running progress lives on the newest activity header (including after its tools complete) and the active child row instead of a separate footer. When no activity row exists yet, it appends one transient non-interactive activity row in the same position; this is also the only activity visible at `Messages only` while a turn is working. Subagent calls render as top-level `SubagentRow` chips that open the child session. Plugin notices (`entry.noticeKind === 'plugin'`) render with `NoticeCard`; all other messages use `TranscriptMessage`. Revert status and cancellation live in the composer notice
- the current blocking shell's compact `Background` button is rendered inside its activity header, with busy and failure feedback on that row; it follows the exact shell detail in the current turn and falls back to the current activity row while details are filtered
- `changes-overlay.tsx`: render the Files changed overlay with refresh, scope selection, and diff accordions
- `diff-file-list.tsx`: render the diff as one flat virtualized list of file headers, diff lines and collapsed-context rows; file headers stick to the top of the list and are pushed away by the next file header
- `side-question-overlay.tsx`: render a transient `/btw` answer without adding it to the transcript
- `pending-interactions.tsx`: render server-owned tasks, permissions, and questions, including the compact progress view. The first pending permission fills a floating panel: its details scroll while `Allow once`, `Always allow`, and `Deny` stay pinned below them; the header shows `1 of N` when more requests are queued and the next request surfaces after the current one is resolved. The requesting session's title is shown as `Requested by {{name}}` when the permission came from a subagent/nested session. The same panel takes an in-flow layout for the conversation overlay, so its details and actions stay above the activity list instead of covering it. While conversation mode owns the screen, the chat surface does not mount duplicate permission or question dialogs; it takes them back when the conversation ends. The shared card and action row live in `features/sessions/ui/approvals/permission-request-card.tsx` and are also used by Settings. Questions open a full-screen step-by-step flow; drafts survive dismissal, and V2 form fields, conditions, defaults, and retry errors are preserved

`ChatView` renders these leaves directly and passes the values assembled by
`useChatViewController`'s `content` / `composer` / `actions` namespaces. There is
no intermediate `ChatContent` pass-through; it was removed so the prop surface is
declared once, at the leaves.

#### Behavior notes

- A two-finger horizontal swipe switches to the adjacent session in the current project. Sessions are ordered by most recently updated, archived and subagent chats are skipped, and the ends stop. The title also exposes `Previous chat` and `Next chat` accessibility actions. One-finger scrolling, code/table horizontal scrolling, text selection and OS edge-back are untouched; a deliberate two-finger drag starting on a wide table or code block may still be consumed by that block's native scroll view. The gesture is native-only and has no visible affordance ([ADR 0056](../../adr/0056-two-finger-session-switching.md)).
- Chat keeps its transcript and pending cards mounted while changes are reviewed.
- On Android, a change to the visible transcript height keeps the latest content in view when the reader is already following it. Opening the keyboard or growing the composer preserves the reader's place in older messages.
- transcript messages use FlashList virtualization; it starts at the bottom, follows additions only from the bottom, and preserves the visible position otherwise. Because FlashList measures progressively, the tail is re-asserted across a few frames on a session switch or data change, and the list re-applies its tail/offset when the Chat tab regains focus or the app returns to the foreground, so an Android detach or background/lock cannot leave it at the top or undrawn. A starter-prompt card is shown only for a session with no transcript content (native model/agent switch markers do not count); the skeleton is shown for target bootstrap or a cold fetch with no held records. Chat opens with up to 20 newest records. Scrolling toward the top or tapping **Load earlier messages** loads one older page of up to 20 records.
- The visible V2 transcript paints from stream events (text, reasoning, tool, step and retry) with a 50 ms throttle. A prompt sent from this client appears immediately from its submitted parts; each unresolved assistant message is reconciled at the turn boundary rather than only the latest one. A server read settles a live message only when the record is completed and no live event changed it while the read was in flight; retries can reopen the same assistant ID. Page reads happen only on open, reconnect, foreground return and history rewrites, so a sent attachment's bytes are not re-downloaded while the turn streams. Background sessions update their status row only until opened. Selecting a chat or returning to it while it stays selected also reads that session's summary, status, inbox, newest page, diff, todos and pending interactions once; the immediate open/focus pair is deduplicated. See [ADR 0050](../../adr/0050-live-v2-transcript-with-reconciliation.md).
- The transcript renders the selected timeline detail: `Messages only` keeps message bubbles, attachments, and errors; `Reasoning` adds reasoning activity; `Everything` (the default) renders the full native timeline. Independent of that filter, a live non-expandable activity row appears while work is running and the transcript has no real activity row to carry the progress spinner. It shows `Sending…`, `Waiting for OpenCode…`, `OpenCode is working…`, or `OpenCode is retrying…`, coexists with the pending-prompt stack, and disappears when the session settles or a real activity row can show the spinner. Details are first-class activity rows (`features/chat/ui/cards/activity-group.tsx` + `features/chat/ui/cards/activity-item.tsx`): at full detail, contiguous reasoning, tool, and patch details merge into one two-level run whose content grows as streamed details arrive, and a message bubble breaks the run. The level-one header keeps the total tool-call count and lists every rendered type once, including `Thought` when reasoning is present, or `Thought · N` for a reasoning-only run; runs start collapsed, active work only shows the progress affordance, and an explicit manual toggle is the only thing that expands them. While an expanded run covers the viewport top, its level-one header stays pinned there until the run ends; tapping the pinned header collapses the run and returns the list to that run's header. Level-two rows: thoughts expand markdown; shells show the command collapsed and a selectable, copyable code block expanded; grep stays a one-line pattern plus match count; consecutive reads collapse to one non-expandable comma-separated filename list; edit/write/patch tools render per-file diff cards with `+N −N` and an expandable unified diff. Subagent calls render as top-level chips outside the run: the task description, the agent, and a running spinner or a settled check/error/cancel icon; tapping a chip opens the child session, and a completion notice updates it in place instead of adding a row. Background shell completion folds into the matching shell row by `shellID`; a native user-shell record suppresses its synthetic echo. Run rows use the assistant bubble width. V1-only subtask/step/agent details and the `step-finish` usage marker are never rendered.
- A compaction record renders as a centered session divider (`features/chat/ui/cards/compaction-divider.tsx`) between message and activity rows, not as a bubble or activity run: `Session compaction started`, `Session compacted · 97.3K in · 858 out` when the summary usage is reported, or `Session compaction failed`. The divider stays visible at every timeline-detail setting because it explains a context boundary.
- An assistant bubble's header row centers the `OpenCode` author label with its actions and timestamp. The model recorded on that message, plus the reasoning variant used for that reply when the server reports one, renders on a full-width line at the bottom of the bubble so it does not push the reply body down; it resolves from the model catalog and falls back to the raw model ID. The label makes auto-routed turns identifiable after the session model changes. User bubbles and messages without a recorded model (shell/compaction) show only the author label.
- Files changed lives in Session actions and shows the selected scope's file count with green additions/red deletions when structured diff data exists. The row stays available when the selected scope is empty. Tapping opens the existing Files changed overlay with diff accordions and a source button. The sheet opens at 55% of the viewport where safe areas permit. Its height button sits in the sheet header and switches between compact and tall sizes, and the file headers, expanded diff and collapsed context share one flat virtualized list; each file header stays pinned under the sheet header while its diff scrolls and is pushed away by the next file.
- Changes overlay scopes: `Turn` (per-turn snapshot diff, with a picker when multiple turns have diffs), `Uncommitted`, and `Branch` (VCS working tree / default-branch diffs)
- displays starter prompts only when the selected session has no transcript content at all; native model/agent switch markers are not content

### `features/chat/ui/chat-composer.tsx`

#### Responsibility

- show a single centered row when the draft is empty and unfocused, including Stop
  if the session is running. That compact row keeps only attach, the prompt input
  and dictation/Stop; Approvals, agent and model appear in the toolbar once the
  composer expands from focus, draft content, a narrow screen or large text. The
  primary action uses a 36 dp circle within a 48 dp target. Icon actions lay out
  at 40 dp with hit slop for a 48 dp effective target, so the model label keeps
  the remaining width. The model trigger is a single tappable label.
- open Approvals directly from the toolbar when the capability is available. The
  sheet presents Manual approval, Auto-approve and, on OpenCode 2.6.5 and later
  with a session or New Chat destination, Unattended as three equally styled
  radio rows with the shield, amber warning triangle and lightning icons. The
  effective mode is Unattended when the session holds the canonical server rules
  (or the new-chat draft stages it), otherwise Auto-approve when the connection
  preference is on, otherwise Manual. The toolbar icon and label reflect that
  effective mode. Selecting a different option applies it immediately and
  dismisses the sheet; selecting the active option only dismisses it. Switching
  away from Unattended restores saved session rules, or clears the canonical
  rules when no usable baseline exists, before applying the chosen device
  preference. New Chat stages Unattended locally until Send, which applies it
  atomically in the create call and confirms the response before the first
  prompt or command. There is no confirmation or separate restore flow.
- open the agent picker from its toolbar icon and the model and reasoning picker
  from the model label; each opens a single sheet, never a menu that opens
  another overlay. The Choose agent sheet lists eligible, visible primary/all
  agents in its existing order.
- reflect the active session's model and variant; the sheet stages model and effort choices and applies them together when dismissed, and switching sessions restores each server-owned choice
- paint the model, variant and agent choices immediately from the project session list; a rejected switch restores the previous value only if that choice is still selected, matching the shared optimistic path
- use OpenCode's agent/config defaults for sessions without explicit configuration, except that a newly created session inherits the newest same-project session's agent, model/variant and (when auto-approve is off and the source is not Unattended) V2 permission rules; model selection is available on OpenCode 2, which exposes `session.switchModel`
- when a classifier is available, the picker exposes the Auto-routing switch;
  the trigger reads `Auto-routing` while it is enabled, and explicit model
  selection turns it off
- dismiss the keyboard when opening selectors while preserving the parent-owned draft; model picker dismisses on Back/Escape or session/tab changes
- render optional conversation banner
- render the V2 suggestion panel for commands and context tokens, plus the shell-mode banner
- render attachments, voice status, prompt input, and action buttons
- render the prompt through `chat-prompt-input.tsx`: native uses the live
  markdown input so `@` mentions and leading `/` commands are bold in the accent
  color; web keeps the plain input
- The expanded input grows from 32 to 90 dp at default text size and scrolls at
  the cap. iOS sizes the input natively. Android and web use content-size events.
  The explicit empty height resets the input after sending or clearing text.

#### Prop contract

```ts
type ChatComposerProps = {
  attachments: { uri: string; mime?: string; filename?: string }[]
  availableAgents: AgentOption[]
  chatPreferences: ChatPreferences
  connectionStatus: 'idle' | 'connecting' | 'connected' | 'error'
  conversation: { active: boolean; confirmation?: ConversationConfirmationState; isListening: boolean; phase: string; statusLabel?: string; wakePhrase: string; wakePhraseRequired: boolean }
  draft: string
  isSpeechInputAvailable: boolean
  isSpeechInputListening: boolean
  isStoppingSession: boolean
  autoApproveAvailable?: boolean
  approvalMode: ApprovalMode
  unattendedAvailable?: boolean
  onAttach: () => void
  onChangeApprovalMode: (mode: ApprovalMode) => Promise<void>
  onDraftChange: (value: string) => void
  onRemoveAttachment: (index: number) => void
  onSend: () => void
  onToggleRecording: () => void
  palette: Palette
  selectedAgentLabel: string
  showSendAction: boolean
  currentSessionId?: string
  visibleModels: ModelOption[]
  updateChatPreferences: (patch: Partial<ChatPreferences>) => void
  commands: Command[]
  isV2: boolean
  suggestions: ComposerSuggestionGroup[]
  suggestionsActive: boolean
  suggestionsSearching: boolean
  suggestionsError?: string
  onSuggestionSelect: (suggestion: ComposerSuggestion) => void
  onSelectionChange: (selection: { start: number; end: number }) => void
  shellMode: boolean
  focusRequest: number
}
```

#### Important parity notes

- todos are server-owned and displayed in the chat overlay with disabled status icons; the UI has no todo mutation action
- typing `/` shows matching server commands with descriptions; typing `@` shows visible agents (including subagents), skills, project files, and references. Selecting a row fills the draft.
- a leading `!` switches the primary action to a V2 session shell command
- there is no dedicated composer palette button; the text triggers are the only entry point
- model selection uses a searchable sheet grouped by provider; choosing a model keeps the sheet open, and its reasoning slider shows that model's server variants, including a synthetic Default, hiding when it has none
- the composer trigger includes the selected variant in its accessible name when the model provides variants

### `features/chat/ui/composer-card.tsx`

- `ComposerCard` is the bordered prompt card used by the chat composer on both the conversation and new-chat surfaces; it owns the focused border and surface color.
- `ComposerTextArea` is the shared prompt input: 32 to 90 dp growth at default text size, scroll at the cap, native iOS sizing and content-size events on Android/web. `chat-prompt-input.tsx` supplies the platform input underneath.

### `features/chat/ui/chat-prompt-input.tsx`

- native renders `MarkdownTextInput` from `@expensify/react-native-live-markdown`
  with the worklet parser in `features/chat/model/composer-accent.ts`; overlapping
  bold and mention ranges keep tokens bold in the theme tint
- web keeps the shared `Input`; the live highlight is native-only
- preserves the existing focus request, selection, placeholder, dictation lock,
  height behavior, and `chat-prompt-input` test identifier
- see [ADR 0035](../../adr/0035-live-token-highlighting-in-the-composer.md)

### `features/chat/ui/agent-picker.tsx`

- renders the agent-mode overlay sheet opened from the composer mode icon
- lists eligible server-provided agents with descriptions, the effective selection, and a check mark; see [ADR 0026](../../adr/0026-metadata-driven-agent-selection.md)
- selecting a mode updates the session through `session.switchAgent` on OpenCode 2 (falling back to `updateChatPreferences({ mode })` on V1), stores the preference, and closes the sheet without clearing the draft; the composer and picker show the new mode immediately and a rejected switch restores the previous one
- Back/Escape, backdrop, header swipe and Close all dismiss the sheet through the shared OverlaySheet

### `features/chat/ui/composer-suggestions.tsx` and `use-composer-suggestions.ts`

- `chat-composer.tsx` renders the presentational suggestion rows above the input.
- `use-composer-suggestions.ts` owns only local trigger/query/file-search state; provider actions supply commands, agents, skills, references, and project file results.
- `use-composer-autocomplete.ts` shares selection, suggestion insertion and mention-context management between the open-session composer and New Chat; New Chat omits session-only built-ins.
- Commands and context are grouped and filtered by the active token; file search is debounced and the suggestion rows are keyboard-persistent.

### `features/chat/model/composer.ts`

- Pure trigger detection, token replacement, exact slash-command/argument parsing, shell-command parsing, and final-draft mention resolution.
- Mention offsets are computed at submit time from the selected tokens, so edits and deletions cannot leave stale ranges.

### `features/ai/ui/model-picker.tsx`

#### Responsibility

- render the searchable, provider-grouped configured-model picker
- virtualize model rows with a bounded-height native `SectionList`, so opening a large catalog does not mount every model's text views at once
- pin a `Selected` and `Recent` section above the provider groups (hidden while searching)
- show an `Auto-routing` switch when a classifier is available; the switch is
  omitted when neither the on-device pack nor the OpenCode classifier can run
- selecting an explicit model disables auto-routing through the composer
- own local modal visibility, search-query state and the staged model/variant until dismissal
- return the staged `ModelOption` and variant to the composer on dismissal; the composer persists them through the session model switch
- render the shared numeric slider for the staged model's server variants without a per-step round trip
- render the trigger with the local `ControlButton` in its compact or full variant
- the transparent `Modal` sheet wraps its content in `GestureHandlerRootView` and dismisses on a downward header drag via the shared `useSwipeDismiss` helper, matching `OverlaySheet`

### `features/chat/ui/chat-header.tsx`

#### Responsibility

- Chat library opens New chat in the current tab. Conversation mode remains in the header.
- active session title that opens the Chats overlay, with read-only project/worktree context below it
- compact current-session usage summary and usage breakdown sheet
- mounting point for conversation overlay; the overlay's End action stops the mode immediately without a confirmation dialog, and Android back first collapses a visible expanded activity group, then closes the details panel, then stops

#### Prop contract

```ts
type ChatHeaderProps = {
  connectionStatus: 'idle' | 'connecting' | 'connected' | 'error'
  conversation: { active: boolean; confirmation?: ConversationConfirmationState; feedback?: string; inputPhase: ConversationInputPhase; latestHeardText?: string; level: number; phase: ConversationPhase; readbackPhase: ConversationReadbackPhase; wakePhrase: string }
  insetsTop: number
  onStopConversation: () => void
  onCreateSession: () => void
  onOpenSessionMenu: () => void
  palette: Palette
  selectedSession?: Session
  contextLimit?: number
  contextTokens?: number
  latestAssistantTurnUsage?: SessionUsage
  usage: SessionUsage
}
```

`ChatWorkspaceContext` renders the muted project/worktree/branch line below
the title. It has no press handler, picker, or chevron; workspace selection
stays in Projects and New chat.

New chat uses the existing Chat header, drawer and keyboard layout. It keeps
the previous conversation mounted. Opening an existing conversation from
the drawer keeps a typed new draft available from New chat.
The empty state shows the selected server, project and worktree. The composer
below it is the same `ChatComposer` used by an open conversation, so attachments,
model, agent and approvals can be staged before Send. It defaults to the current
server and project and the project's main checkout. Each destination control
opens a searchable contextual sheet. Selecting a destination keeps the draft and
attachments intact; changing the server clears the staged agent, model and
Unattended because those identifiers and capabilities belong to the previous
server's catalog. Destination changes also clear selected mention context so
nothing scoped to the previous checkout survives.

Slash commands and `@` suggestions use the selected destination's server and
checkout directory (or its project while a new worktree does not exist yet).
The draft shares the composer autocomplete selection logic, filters as the user
types, inserts commands/mentions, and omits session-only built-ins such as
`/compact` and `/btw`. Selecting a mention records the same prompt context as an
open conversation, which travels into the new session's first submission.

Sending creates the chat with the staged configuration (including Unattended
when explicitly staged) and hands the draft, attachments and mention context to
the regular composer submission path. Unstaged fields keep the ADR 0054
inheritance. Naming a worktree stages the choice until Send. If chat creation or
Unattended confirmation fails, the draft and staged choices remain and the error
is shown. If chat creation fails after the worktree is created, retry uses the
existing checkout. Voice controls remain an open-conversation feature.

### `features/chat/ui/chat-workspace-context.tsx`

- renders the active project, worktree, and branch as one muted subtitle under the session title
- reads the shared checkout catalog but owns no state
- exposes no press handler, picker, or chevron; Chat cannot change the workspace from its header

The in-tab draft lives in `new-chat-draft.tsx`. Workspace options come from the
shared connection and project catalogs. The worktree picker uses the existing
scoped project query when opening a project on another server.

### `features/sessions/ui/chat-library.tsx`

- Chats overlay with search, favorites, and swipe-left session actions
- active, favorite, and current-project rows share one FlashList scroll owner; search, filters, and the footer New Chat button stay outside the virtualized list
- tints the row icon for the current, running, favorite or unread state; V2 unread derives from the server's idle/viewed watermarks, and a focused foreground chat reports `session.view`
- "Active across projects" group above Favorites listing up to four running/recent sessions from the whole connection; listed IDs are removed from the Chat list below, and tapping one switches project and opens it through the workspace navigation action (`navigate`), not the external deep-link resolver. Project-scoped actions (rename/delete) appear only on the current-project rows
- re-seeds the cross-project snapshot when the overlay opens
- derives cross-project rows only while visible, and mounts the shared project picker only while its nested overlay is open, so a closed library does no per-publish catalog work
- keeps Show archived and Hide subagents visible and independent; selected chats appear first, favorites next, then remaining chats, preserving the existing running and last-activity order within each group
- the server filter, server chips and rows include only connected servers; disconnected profiles stay in Connection management and their cached chats reappear after reconnect
- header action opening the shared project picker overlay
- uses provider actions for switching projects, opening chats, and persistence
- owns only local search, section, swipe row, rename, and feedback state

### `shared/ui/overlay-sheet.tsx`

- shared overlay presentation for Chats, project selection, progress, diff source selection, session usage, terminal selection, and Settings categories; short overlays fit their content
- `scrollable={false}` lets embedded virtualized lists own scrolling without a nested ScrollView
- Compact sheets can supply `expanded` and `onToggleExpanded` to show a height control in the header row and use the tall sheet's safe-area inset while expanded; an empty leading slot mirrors the extra trailing action so a centered title stays centered. See the `ExpandableSheet` example in the shared primitives Storybook story.
- a full-screen `KeyboardAvoidingView` with `behavior="padding"` contains the sheet; the sheet and its scroll area shrink within the visible space so focused inputs (including the speech locale) stay reachable above the keyboard
- dismisses the keyboard when it opens through the shared `useDismissKeyboardOnOpen` hook, so a focused composer or search field cannot keep the keyboard covering the sheet; sheets whose content auto-focuses a field when it mounts (project rename) opt out with `dismissKeyboard={false}`
- dismisses on a downward header drag through the shared `useSwipeDismiss` helper, which owns the Pan gesture, threshold set, sheet-height measurement, and backdrop fade; the transparent `Modal` bottom sheets (model picker, select) reuse the same helper

### `features/projects/ui/workspace-breadcrumb.tsx`

- renders the one-line Projects header selector: project title at ~16pt, worktree at ~13pt, branch as quiet ~11.5pt context
- project selection is always available; the worktree selector appears only when the active project has more than one checkout
- Chat does not mount this selector; it uses `ChatWorkspaceContext` instead
- owns only sheet visibility; project/worktree selection and catalog state come from the provider
- mounts the project picker and the selection-only `WorktreeSwitcher`

### `features/projects/ui/project-picker.tsx`

- shared Chat project button and project picker overlay also used by Project's existing dropdown
- renders the server catalog in server order; selecting switches the active project, and adding lets the user enter a directory on the OpenCode server that the provider resolves and selects. The search, server filter and Show archived projects switch stay fixed; the project list scrolls internally and the Add project action is pinned below it
- the Show archived projects switch is off by default and reveals both device-local hidden projects under "Archived on this device (N)" and, on OpenCode 2, server-archived projects under "Archived on OpenCode". Both sections use Restore and neither is collapsible; a stale hidden marker renders nothing. Nothing about project selection is recorded locally
- owns no domain state or persistence; hidden markers and actions come from the workspace registry

### `features/chat/ui/chat-cards.tsx` and `features/chat/ui/cards/diff-cards.tsx`

#### Exported components

- `features/chat/ui/chat-cards.tsx`: `ChangedFilesCard`, `TranscriptMessage`, `NoticeCard`
- `features/chat/ui/cards/diff-cards.tsx`: `SessionDiffHeader`, `SessionDiffLineRow`, `SessionDiffCollapsedRow`

#### `SessionDiffHeader` / diff rows

Responsibility:

- `SessionDiffHeader` renders the compact full-width file row with a left expansion chevron, filename, and green/red line totals; `DiffFileList` makes it a sticky list child so it stays pinned while its diff scrolls and is pushed away by the next file
- `SessionDiffLineRow` and `SessionDiffCollapsedRow` render one code line and one collapsed-context block with one old/new line-number gutter; neither uses selectable text because selectable text swallows Android drags inside a list
- show a preview-unavailable line when the server reported changes without exposing patch content, and a no-line-changes line when a patch produced no renderable hunks

#### `ChangedFilesCard`

Responsibility:

- render the changed files of one turn as a plain list when the structured turn diff is absent, with a localized title and a note that diff lines are unavailable for the turn
- it is never rendered as a diff, so a filename is never presented as patch content

#### `TranscriptMessage`

Responsibility:

- render one display transcript bubble
- in flat mode (chat preference), drop the bubble chrome and side margins, render full-width rows with condensed spacing and a shared text color; the role label still distinguishes user and assistant
- bubbles use compact padding and 14-point action icons so more of the transcript fits; this density is fixed
- show copy state, optional TTS button, fork/revert actions for user messages, timestamp, markdown text, error, and summary chips
- keep only the time for messages from today and include the date for older messages, so the header stays readable on narrow screens
- an explicit copy button keeps copying available without capturing table-scroll gestures; taps still dismiss the keyboard

#### `NoticeCard`

Responsibility:

- render plugin-posted command reports (`noticeKind: 'plugin'`) as a distinct inline notice, not a user or assistant message bubble
- show an information icon, a localized `Notice` label, timestamp, copy action, and Markdown body
- never show a model label, read-aloud, fork, or revert action
- in flat mode, drop the card chrome and side margins and use a left accent rule; otherwise use compact padding and a 14-point information icon
- keep the existing `transcript-message-<id>` test ID and expose `transcript-notice-<id>` for notice-specific assertions
- existing synthetic server notices keep the `TranscriptMessage` rendering; only plugin notices use this card

The component is `features/chat/ui/cards/notice-card.tsx`, exported through
`chat-cards.tsx`, with a colocated Storybook story.

#### `SubagentRow`

Responsibility:

- render a `subagent` tool call as a top-level chip outside the collapsible activity run
- show the task description, the agent, and a running spinner or a settled check/error/cancel icon; keep the chevron as the navigation affordance
- open the child session through the chat controller when pressed
- update in place when the synthetic completion notice arrives, so one launch keeps one chip
- show only at `Everything` timeline detail; `Messages only` and `Reasoning` hide it

The component is `features/chat/ui/cards/subagent-row.tsx`, with a colocated
Storybook story. Background `<shell>` and `<subagent>` wrappers are parsed in the
V2 mapper and never render as transcript text.

### `features/chat/ui/chat-markdown.tsx`

#### Responsibility

- render assistant/user messages with `react-native-enriched-markdown` in GitHub flavor
- code-block copy uses the same success haptic as the message bubble copy; it does not reuse the message bubble's copied pill or border, and it does not show a snackbar
- Code blocks use an opaque theme-aware background and syntax palette; user bubbles use the dark code palette because they stay dark in both themes. Blockquotes are transparent so the renderer's light blockquote default cannot bleed through in dark mode.
- Transcript `@` mentions and line-start `/` commands are wrapped as `mention:`/`command:` links and styled bold in the theme tint through `linkVariants`. Code spans, fenced blocks, and existing links are left untouched. User bubbles use the dark palette tint because they stay dark in both themes; flat and assistant bubbles use the active tint.
- Message bubbles stretch within their side margins; the renderer stretches within the bubble padding and keeps its measured content height. Avoid percentage widths inside content-sized bubbles, which can mismeasure native wrapping and height.

#### Supported formatting

- Transcript Markdown text and line spacing follow the persisted chat text-size preference.
- GitHub-flavored Markdown, including tables, ordered and unordered lists, links, emphasis, blockquotes, and fenced code blocks
- LaTeX math (`$…$` inline and `$$…$$` blocks) through the renderer's native RaTeX engine. Block math follows the theme's code surface and text color instead of the renderer's light defaults; `md4cFlags` pins math parsing so a library default change cannot silently disable it. Malformed expressions fall back to the source text.
- native text selection and link handling on iOS/Android, plus semantic HTML rendering on web

### `features/chat/ui/chat-overlay.tsx`

#### Responsibility

- full-screen conversation-mode overlay
- shows session title, phase (the wake phrase stays in the armed phase label), last heard command, the confirmation card, and stop button
- keeps a compact activity card above End conversation: a pending permission/question first, then the voice target's current or latest turn, then an explicit idle state; expanding it shows that turn's activity rows and the existing permission/question flow without stopping the loop
- follows the voice target's staged revert boundary and includes a running edit/write/patch mutation even before its diff resolves
- shows subagent chips in the details and a compact running-subagent card when the turn has no tool rows
- pauses recognition, readback and any open voice-confirmation prompt/timers while a permission or question needs attention, then resumes after it settles; conversation mode stays active throughout
- keeps a failed permission/question reply visible beside the in-flow interaction card while the request remains available to retry
- Android Back collapses a visible expanded activity group, then closes the details panel, then stops the conversation; expansions are cleared when the panel closes and stale groups never consume Back
- owns the permission and question dialogs while active, so the chat surface does not mount a second copy; the question flow stays mounted while the permission card and activity details collapse
- uses a three-line sine ribbon (`conversation-wave.tsx`) in the selected dark
  accent palette; the existing system microphone meter drives listening
  amplitude, while local capture and readback use phase-based motion
- pauses the ribbon on connection problems, honours reduced motion (including
  changes while open), and keeps End conversation outside scrollable content
  so large text and short screens retain access to the existing stop flow

#### Inputs

- connection status
- top inset
- latest user text
- existing conversation microphone level (0–10, clamped for presentation)
- stop handler
- conversation input phase and readback phase
- session title
- configured wake phrase
- active confirmation text, phase, errors and confirm/retry/edit/cancel actions
- voice-target transcript activity rows, pending permissions/questions, and reply handlers for the overlay activity card

### `features/chat/ui/chat-diff.ts`

#### Responsibility

- parse current unified `patch` hunks into line diff previews
- collapse large unchanged context sections
- build the flat file/line row model and sticky header indices for `DiffFileList`
- derive diff palette by line kind

#### Important behavior

- treats the common prefix and suffix as context and the middle as one changed block
- preserves context/add/remove rows with line numbers
- parses only the expanded file's patch; collapsed files contribute one header row
- keeps an expanded file with no renderable patch content as an empty-preview row instead of an invisible accordion body

### `features/chat/ui/chat-view-utils.ts`

#### Responsibility

- constants and tiny label helpers

Current values used by the UI:

- starter prompts list
- reasoning options list
- transcript page size = `20`
- auto-approve icon mapping

### `features/chat/ui/chat-view-styles.ts`

#### Responsibility

- centralized style sheet for most chat surfaces
- the base sheet already carries the compact spacing used everywhere; there is no alternate density sheet

This is important to parity because the chat layout is intentionally dense and highly composed, especially around:

- chat library
- message bubble geometry
- composer dock
- conversation banner
- task overlay

### Session actions and usage

The chat overflow groups outputs, usage details and management. The actions
sheet carries no header title: the chat title and workspace stay in the chat
header. Usage opens a
full-screen view with context utilization and expandable model token details.
Costs can include estimates and can differ from subscription charges. Media
counts cover the loaded transcript.

Session media opens in a full-screen, date-grouped gallery. Its columns adapt to
the available width and its count and history controls reflect loaded messages.
Opening an item uses the existing attachment preview.

Artifacts open in a full-screen read-only browser. Disconnected servers offer
reconnection, and an explicitly disabled capability exposes configuration
details and the OpenCode configuration guide. Published content is inspected
on demand.

File review opens full-screen from the transcript or session actions. Files are
grouped by relative directory, with expandable virtualized diff rows. Binary,
missing and oversized patches show a preview-unavailable message.
