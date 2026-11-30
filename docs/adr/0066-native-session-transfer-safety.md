# ADR 0066: Native session transfer with a safety boundary

- Status: Accepted
- Date: 2026-11-29
- Deciders: maintainers
- Supersedes: —
- Related: `features/sessions/services/session-transfer.ts`, `shared/platform/attachments.ts`, [API contract](../architecture/api-contract.md)

## Context

The server exposes a native session transfer format: `experimental.session.export`
returns a `SessionTransferData` object and `experimental.session.import` accepts
the same shape and returns the created session. Import rejects a duplicate
session ID with `409` and a missing parent with `404`. The exported `info`
carries permission rules, opaque metadata and any staged revert.

None of that is conversation content. Restoring it would grant tool access from
a file, re-run app behaviour driven by metadata, or reopen a destructive
transcript boundary, and none of it is visible in the confirmation step.

## Decision

1. **Use the native format and the native operations.** No custom serialization,
   and the redaction choice maps to the server's `sanitize` parameter.
2. **Import is an admission, not a restore.** `permissions`, `metadata` and
   `revert` are stripped before the request. Title, messages, model, agent and
   usage figures are kept.
3. **Root sessions only.** A transfer with `parentID` is refused before reading
   anything, because parent ownership across projects has no safe client-side
   check. Exporting the parent conversation is the documented workaround.
4. **Destination identity is captured with the file.** The destination directory
   and client are taken when the file is chosen and re-checked when the user
   confirms; a project switch discards the candidate instead of importing into a
   stale workspace.
5. **No silent replacement, replay or retry.** A `409` surfaces as "already
   exists"; an uncertain failure is never retried. The returned session ID is
   authoritative and the catalog is refreshed before opening it.
6. **Bounded before allocation.** The picked file is checked against 25 MB by
   declared size, then again by actual bytes; the message count is capped at
   5000. Imported sessions never start running.
7. **Exports are explained, not anonymized claims.** The UI states that
   `sanitize` is upstream redaction with placeholders, and a sanitized export
   always uses a neutral filename so the title does not leak.

## Consequences

- A restored chat keeps its content and usage totals but not its permission
  rules, session metadata or staged revert. That is intentional and documented
  in the import sheet.
- Subagent chats cannot be imported in this phase.
- An import larger than the bound cannot be admitted on a phone even if the
  server would accept it.
- Files produced by a different server version or a non-native tool are rejected
  as unsupported rather than migrated client-side.

## Alternatives considered

- **Import children after their parent:** the server only checks that the parent
  exists, not that this destination owns it; the client would need a family
  import pass and conflict handling this phase does not have.
- **Keep permissions from the file:** a shared export could silently re-grant
  tool access.
- **Auto-retry an uncertain import:** the ID is client-supplied and the server
  has no idempotency tombstone, so a retry can report a false conflict or create
  an unexpected state.
- **A local JSON migration format:** diverges from `opencode import` and the
  server's own safety checks.

## Implementation correction (2026-11-30)

- Import is shown only for the active V2 client. File selection, confirmation
  and post-admission navigation all revalidate the captured destination client.
  A successful import on a previous connection is reported as such and never
  opens through the newly active connection.
- Transport and 5xx admission failures are uncertain: the candidate is
  discarded, no retry is scheduled, and the user is told to inspect the chat
  catalog before choosing the file again.
- Sanitized remains the default. Disabling it opens a second explicit
  confirmation that repeats the sensitive-content warning and explains that
  upstream sanitization is placeholder redaction, not anonymization.

## Follow-up

- [x] Cover sanitization, validation, destination capture and failure mapping
      with Vitest.
- [x] Document the format and the redaction semantics.
- [ ] Exercise an export/import round-trip against a real 2.3.0 and 2.4.2 server.
