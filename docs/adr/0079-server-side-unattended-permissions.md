# ADR 0079: Unattended permissions through session rules

- Status: Accepted
- Date: 2026-12-29
- Deciders: maintainers
- Supersedes: the session-permission immutability premise of [ADR 0054](0054-session-chat-configuration-inheritance.md)
- Related: [State and data](../architecture/state-and-data.md), [API contract](../architecture/api-contract.md), [Functional specification](../product/functional-spec.md), [issue 185](https://github.com/alvarolorentedev/opencode-mobile/issues/185)

## Context

Device Auto-approve answers pending requests once while the app is connected. It
cannot answer while the phone is locked or the app is suspended. OpenCode 2.6.5
allows a session's permission rules to be replaced with `session.update`, and
the server evaluates that session layer after agent rules. A session rule can
therefore keep work running without the app.

The result is intentionally not the same as preserving every prior allow, ask
and deny. The user explicitly authorizes replacing the session's rules. Server
policies evaluated after the session layer remain in force.

## Decision

Unattended is a per-session mode stored as one native session permission rule:
`action "*"`, `resource "*"`, `effect "allow"`. Exact equality with that one
rule means the mode is active. The app compares data and never evaluates rules.

Activation is explicit and confirmed with the current rules shown. A successful
write replaces the session rule array and saves the previous array under one
namespaced key in server session metadata, with the owning session ID and a
schema version. It uses one native `session.update`; there is no new endpoint,
plugin, service, store or permission engine. Local device state is never
authoritative.

Disabling restores the owned baseline when the stored rules are still exactly
the Unattended rule. It removes the baseline key at the same time. If the
baseline is absent or belongs to another session, the confirmation says that
disabling will clear session rules and use agent rules. If another client has
changed the rules, the app refuses the automatic path and offers a separately
confirmed restore. The native update has no compare-and-swap, so the final
read/write window remains last-writer-wins and is documented rather than hidden.

Managed server denials, required policy approvals and other decisions evaluated
after the session layer remain enforced. Waiting requests are not re-evaluated.
Children copy the rules at creation and are not revoked with their parent; this
is a documented native limit rather than a reason to add tree reconciliation.
The app's new-chat inheritance omits permissions when its newest root source is
Unattended, so unrelated new chats do not copy the mode.

The control is in the existing composer approval sheet on OpenCode 2.6.5 and
later. Manual approval and Auto-approve retain their connection-scoped device
behaviour. While Unattended is active, the device auto-approver skips that
session so it cannot answer mandatory approvals.

## Consequences

- Unattended works while Mobile is closed or disconnected and survives app and
  server restarts without local persistence.
- The operation can override agent and previous session deny/ask rules. This is
  an accepted, explicit trade-off of the mode, not an accidental broad grant.
- Mandatory server-enforced policy can still stop a session, and some actions
  require an explicit named allow rather than the wildcard. Unattended does not
  promise that every action completes.
- Unrelated concurrent permission or metadata edits can be lost in the final
  read-to-write window. Changes observed before a write are never overwritten
  without a new confirmation. Metadata is replaced whole, so restoration
  information can also be removed by another writer; permissions still decide
  whether the mode is active.

## Alternatives considered

- A new server-side unattended mode was deferred because it requires an
  upstream capability that does not exist in the supported server API.
- A client-side policy transform or wildcard addition was rejected: it would
  duplicate server evaluation and cannot preserve mandatory policy safely.
- A plugin, background responder or relay was rejected because it adds
  infrastructure and makes approval dependent on an always-running service.
- Device-only storage of the baseline was rejected because another device
  could not safely restore the previous rules.

## Amendment (2026-12-30)

- New Chat may stage Unattended before a session exists on the same OpenCode
  2.6.5+ capability gate as existing sessions. It does not create a session
  until Send and does not enable Unattended implicitly.
- The create call supplies a generated `ses_…` session ID with the canonical
  permission rule and the same versioned baseline metadata helper, using the
  inherited permissions that the session would otherwise receive as the saved
  baseline. The creation response must confirm the ID, canonical rules and
  baseline before the session is published or the first prompt/command runs.
  A failed or unconfirmed configuration rejects instead of downgrading; cleanup
  only removes a returned session whose matching ID and baseline prove this
  create owns it.
- Disabling after creation uses the unchanged restoration path: the baseline is
  restored and its metadata removed, or rules are cleared when no usable
  baseline exists.
