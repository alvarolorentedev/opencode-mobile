# ADR 0064: Native push and additional live activities stay deferred

- Status: Accepted
- Date: 2026-11-29
- Deciders: maintainers
- Supersedes: —
- Related: [API contract](../architecture/api-contract.md#background-work-usage-and-automations), [known gaps](../engineering/known-gaps.md#native-push-and-live-activities)

## Context

Phase 2 evaluated `experimental.push.*` and the official Android live-activity implementation. The push routes first appear in server 2.4.2, the latest release at review time. The server seals a payload with ECDH P-256 and AES-GCM and posts it to a publicly reachable phone `callbackURL`; the phone must register a device ID, callback URL, public key and expiry. The official Android app uses Firebase Messaging and a vendor relay, plus per-prompt callback metadata. OpenCode Mobile ships no Firebase configuration and cannot do so in FOSS builds.

Android already has an aggregate ongoing notification with promoted-ongoing, a foreground service and home-screen widgets. iOS has neither a widget nor a Live Activity.

## Decision

Do not implement native push in this phase. Do not add a relay, FCM/APNs credentials, device registration or CloudLink-dependent delivery. Keep local/background completion monitoring and notification policies unchanged.

Do not add further live-activity infrastructure. Keep the existing Android aggregate notification and widgets; defer per-step Live Activities and iOS Live Activities.

## Consequences

Notifications while the app is suspended or terminated remain best-effort and device-local. The app introduces no mandatory commercial infrastructure. Revisiting push requires explicit approval of a relay architecture, its cost and operational ownership, and a FOSS-compatible path.

## Alternatives considered

- Shipping the 2.4.2 device routes with a placeholder callback: registers devices that can never receive a payload.
- Reusing the official vendor relay: requires credentials and infrastructure this project does not own.
- A self-hosted relay now: a new service with storage, egress, key management and on-call burden, outside Phase 2.
