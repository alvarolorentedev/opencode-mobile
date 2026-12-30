# ADR 0073: New chat stages the full composer configuration

- Status: Accepted
- Date: 2026-12-18
- Deciders: maintainers
- Supersedes: [0054](0054-session-chat-configuration-inheritance.md)
- Related: [Chat](../design/components/chat.md), [Screens](../design/components/screens.md), [Functional specification](../product/functional-spec.md)

## Context

New chat showed only the destination controls and a plain prompt. Attachment,
model, permission and agent choices appeared after the conversation opened,
which forced the user to create a session, watch it open, and only then adjust
the configuration for the first prompt.

ADR 0054 made creation inherit the newest session in the project so a new chat
usually starts with the right configuration. Inheritance is still the right
default, but it cannot express an explicit choice made before creation, and the
server accepts `agent`, `model` and `permissions` in the single create call.

## Decision

New chat renders the same `ChatComposer` as an open conversation, above an
empty state that holds the server, project and worktree selection. The composer
stages attachments, agent and model locally; permissions use the existing
connection auto-approve preference.

When the user sends, the staged values are applied in the single
`session.create` call:

- an explicitly staged `agent` or `model` (including reasoning variant)
  overrides the inherited value field by field;
- unstaged fields keep ADR 0054 inheritance;
- attachments travel with the draft into the new session's composer and are
  submitted by the normal prompt path;
- auto-approve remains the connection preference and therefore also decides
  whether the inherited permission ruleset is copied.

Changing the destination server clears the staged agent and model because those
identifiers belong to the previous server's catalog. No session is created
before Send.

## Consequences

The first prompt can be composed with the same controls as every later prompt,
and creation stays one request. The composer is now shared by two surfaces, so
session-only features (voice, quotes, suggestions, conversation banners) are
explicit inputs rather than implicit context.

The composer's model, agent and preference hooks are scoped to the staged
destination, not to the chat underneath. A destination that is not the focused
workspace may still be loading its catalog; the controls then show the existing
loading or unavailable states.

## Alternatives considered

- **Switch the session after creation:** rejected; it takes several requests,
  cannot set permissions after creation, and briefly shows the wrong
  configuration (the same reason ADR 0054 rejected it).
- **Keep the plain dock and only add buttons later:** rejected; it preserves the
  extra round trip the user reported.
- **Write the staged choice into global preferences instead of the create call:**
  rejected; preferences are not session state and would not carry the variant or
  permissions.

## Amendment (2026-12-30)

- New chat stages Unattended locally on OpenCode 2.6.5 and later using the same
  server capability check as existing sessions. Manual and device Auto-approve
  remain the existing server preference. Switching servers clears staged
  Unattended along with staged agent and model.
- Sending applies staged Unattended atomically in the single `session.create`
  call with a client-supplied session ID, the canonical allow rule and baseline
  metadata keyed to that new session. A failed or unconfirmed configuration
  rejects the create without falling back to a normal session; the draft and
  staged configuration stay intact.
- New chat retrieves commands and `@` suggestions from the selected destination's
  server and checkout directory (or its project while a new worktree does not
  exist yet). It shares the composer autocomplete selection logic, omits
  session-only built-ins, and carries selected mention context into the first
  prompt or command through the existing submission path. Destination changes
  replace scoped results and clear destination-specific context.

## Follow-up

- [x] Update the affected implementation docs.
- [x] Add or update tests or fake-server coverage.
- [ ] Link this ADR from the change summary.
