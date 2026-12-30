# ADR 0080: Three-mode approvals selector without confirmation

- Status: Accepted
- Date: 2026-12-30
- Deciders: maintainers
- Supersedes: the confirmation and separate restore interaction in [ADR 0079](0079-server-side-unattended-permissions.md); the server-side rule semantics remain
- Related: [Functional specification](../product/functional-spec.md), [Chat](../design/components/chat.md), [API contract](../architecture/api-contract.md), [issue 186](https://github.com/alvarolorentedev/opencode-mobile/issues/186)

## Context

ADR 0079 added Unattended as a separate session control under the two device
approval rows. Activation and restoration used a prepare/confirm lifecycle with
rule lists, consequence copy, a modified-rules state and separate restore
controls. This duplicated the mode-selection path and made the common switcher
heavier than its three choices justify.

## Decision

The existing Approvals sheet presents Manual approval, Auto-approve and
Unattended as three equal radio rows. One derived effective mode is Unattended
when the session holds the canonical server rule, otherwise Auto-approve when
the device preference is enabled, otherwise Manual. The composer toolbar icon
and label reflect that mode.

Selecting a different mode applies it immediately and dismisses the sheet;
selecting the active mode dismisses it without a write. Failures retain the
confirmed state and use existing error handling. There is no confirmation,
rule preview or separate restore control.

Leaving Unattended restores the saved baseline through the existing metadata
mechanism, or clears the canonical session rules when no usable baseline
exists, then applies the chosen device preference. A fresh read keeps the
actual server state when another client already changed the rules. The session
command exposes one direct mode action instead of prepare/apply.

## Consequences

The selector has one interaction and one mode-change path, with fewer
components, states, types and translations. Users no longer review the replaced
rules before activation or confirm a fallback restore; that trade-off is
explicit. Server-side permission semantics, baseline ownership, the OpenCode
2.6.5 requirement, the native `session.update` integration and the
auto-approve skip rule remain as decided in ADR 0079.

## Alternatives considered

- **Keep confirmation only for Unattended:** rejected; it preserves two paths, the
  rule-list UI and stale-plan states for a control that should behave uniformly.
- **Hide the extra controls behind another menu:** rejected; it keeps the same
  state and leaves a second navigation step without simplifying the model.
- **Persist the selected mode locally:** rejected; server rules and the device
  preference already determine one effective mode.

## Follow-up

- [x] Update the affected implementation docs.
- [x] Update unit tests and Storybook states.
- [x] Link this ADR from the change summary.
