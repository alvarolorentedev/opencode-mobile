# ADR 0060: Local per-session notification policies

- Status: Accepted
- Date: 2026-11-29
- Deciders: maintainers
- Supersedes: —
- Related: [notifications feature](../../features/notifications/AGENTS.md), [state and data](../architecture/state-and-data.md)

## Context

Users supervising several sessions need to mute one chat or ask for attention
only. The official Android app's per-session "Always Notify" flag is a
server-metadata/plugin mechanism for its push relay, not a local policy. A local
policy must not stop background monitoring, hide permission requests or disable
Mission Control.

## Decision

Store a device-local policy keyed by connection scope + stable session ID:
Default, All activity, Attention only, or Muted. Only non-default entries are
persisted. The policy controls optional user-facing alerts and aggregate
presence only; monitoring, pending records, in-app permission/question UI and
Mission Control remain active. Muted sessions still track pending work so an
unmute can alert, but no completion/failure/attention alert is posted; the
mandatory Android foreground-service notification shows only a generic
monitoring label without muted session details. A successful completion is
suppressed for Attention only; failures count as attention. Foreground and
background paths share one pure decision table.

Incomplete family information is conservative: when a child's parent ownership
cannot be established, optional presentation stays muted. Pending records store
the known root ID so a later background pass does not need a catalog to apply a
muted family policy.

Remove a policy only on confirmed deletion. Catalog absence is never proof of
deletion because catalogs can be filtered, paginated, archived or stale.

## Consequences

Preferences survive rename, move and archival. A background policy read failure
suppresses optional alerts while monitoring continues; a foreground store read
uses the last known value. Existing attention notifications are dismissed and
their marker cleared when a chat is muted. No archived-catalog polling is added.

## Alternatives considered

- **Server metadata (`metadata.notification.always`):** rejected because it
  requires the official notify plugin/callback relay and does not express local
  muting or attention-only.
- **Skipping tracking for muted sessions:** rejected because it would disable
  background monitoring and make mid-run unmute ineffective.

## Follow-up

- [x] Update the affected implementation docs.
- [x] Add policy, inheritance and background/foreground parity tests.
- [x] Link this ADR from the change summary.
