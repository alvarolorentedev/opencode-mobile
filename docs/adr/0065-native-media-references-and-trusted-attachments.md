# ADR 0065: Native media references, trusted attachment transport and read-only artifacts

- Status: Accepted
- Date: 2026-11-29
- Deciders: maintainers
- Supersedes: —
- Related: [API contract](../architecture/api-contract.md), [network resilience](../architecture/network-resilience.md), [known gaps](../engineering/known-gaps.md), `shared/protocol/opencode/media-service.ts`, `shared/protocol/opencode/client/trusted-attachment.ts`, `features/sessions/ui/session-artifacts-sheet.tsx`

## Context

A V2 server stores prompt media inline in every message row, so a transcript
read transfers those bytes even though almost none of them are previewed. The
server can instead store media once and return `media:<sha256>` refs, but only
when its location enables `experimental.media_blob` and only to clients that opt
in with the SDK's `withMediaRefs` capability header.

Attachment previews fetch their URL directly. Those URLs come from message
content, so attaching connection credentials to them would leak gateway tokens
to arbitrary hosts; leaving them credential-free makes server-hosted attachments
behind authentication fail. Generated artifacts add a third case: HTML and
scripts produced by an agent, served by the same authenticated server or by an
external provider.

## Decision

1. **Media refs are an opt-in read mode, not a storage change.** Native project
   clients pass `{ mediaRefs: true }` to `buildClient`, which applies the SDK's
   `withMediaRefs`. Browsers stay on inline bytes because the capability header
   forces a CORS preflight. The app never changes server configuration.
2. **References stay references until content is needed.** `media:` URIs remain
   in transcript, inbox, drafts and prompt admission. Tiles show a placeholder;
   only preview, save, share and playback resolve bytes through
   `experimental.media.get`. The SDK buffers the whole blob, so resolution has a
   25 MB preview bound and no streaming claim.
3. **Prompt admission forwards refs unchanged.** The server re-admits a stored
   ref without the client resending the bytes. A ref the server no longer holds
   fails admission visibly; the client never inlines a substitute.
4. **Attachment credentials are origin- and mount-path-bound.**
   `createTrustedAttachmentTransport` attaches the connection's headers only
   when the URI's origin and normalized path remain inside the configured
   server mount, and always sends `redirect: 'error'`. Every other URL stays on
   the credential-free transport.
5. **Artifacts are read-only, and generated markup is never executed in the
   app.** List and inspect through the native SDK; render file contents as plain
   text. `ArtifactInfo.url` has no provider-ownership contract, so absolute
   HTTP(S) links are untrusted external destinations: require explicit
   confirmation and open without credentials. Relative local-provider URLs are
   not opened externally.

## Consequences

- Transcripts on a media-blob server stay small; servers without the flag behave
  exactly as before.
- A media blob above the preview bound cannot be previewed on mobile. Streaming
  would need a native loader that bypasses the app's fetch stack, losing custom
  CA trust and OIDC refresh, so it is deliberately not used.
- Server-hosted attachments behind a gateway now preview when their origin and
  path are trusted; third-party hosts remain credential-free and usable.
- Artifact HTML is not rendered. Embedded viewing waits for a demonstrated
  isolation and credential story; `view` already returns sandbox-CSP bytes for
  that future work.
- Custom-CA servers may still fail artifact byte reads only if the SDK path were
  bypassed; it is not.

## Alternatives considered

- **Always opt into media refs:** breaks the browser build on a CORS preflight
  the fake server and many reverse proxies do not allow.
- **Build media URLs for `expo-image`/`expo-video`:** gives streaming and range
  requests, but bypasses `fetchConnection`, so custom CA trust, OIDC refresh and
  CloudLink headers would be lost.
- **Send connection headers to every attachment host:** leaks credentials.
- **Embed artifacts in a WebView now:** requires a new native dependency and a
  sandbox/authenticated-subresource design that has not been demonstrated.

## Implementation correction (2026-11-30)

The accepted boundary remains unchanged; implementation evidence sharpened it:

- Attachment trust now checks the configured origin **and normalized mount
  path**, including trailing slashes, dot segments, encoded separators and
  prefix collisions. External HTTP(S) URLs use credential-free transport;
  trusted authentication failures never downgrade. On native, external
  attachments still use `expo/fetch` because React Native's ordinary fetch does
  not guarantee a streaming body; web keeps browser fetch.
- Stored-media `bytes`, `width` and `height` metadata survives mapping. Known
  media above 25 MB is rejected before `media.get`; the post-buffer check remains
  because the SDK has no streaming/range read.
- Upstream `SessionInbox.projectCancelled` deletes the inbox row and calls
  `SessionBlob.releaseMessage`, and a committed revert deletes messages from the
  boundary and calls `SessionBlob.releaseFrom`. A blob with no remaining ref is
  deleted. Edit and explicit Restore therefore copy `media:` bytes into
  self-contained data URLs **before** cancelling; revert copies them before
  prefilling the composer. If retrieval, size validation or cancellation fails,
  the operation aborts and leaves the prompt/revert untouched. Ordinary
  cancellation reads nothing, because it does not promise recovery.
- Annotation initialization resolves dimensions from attachment metadata or
  `Image.loadAsync` before the fitted canvas mounts, so the drawn image's own
  `onLoad` is no longer a circular dependency. Export attempts are generation-
  guarded, and both intermediate PNG and generated JPEG cache files are released.
- `ArtifactInfo.url` has no provider-origin ownership field. Absolute HTTP(S)
  URLs are therefore untrusted external destinations, opened only after an
  explicit confirmation and never with connection credentials. Only the
  explicit upstream disabled-config message means artifacts are disabled;
  generic `403` is a permission failure.
- Artifact inspection limits (200 files, 200,000 characters) are post-retrieval
  display bounds, not peak-memory bounds.

## Follow-up

- [x] Update the API contract and network-resilience docs.
- [x] Cover origin/path scoping, redirect handling, ref recovery and artifact
      error mapping with Vitest.
- [ ] Physical-device check for a media-blob server and a protected attachment.
