# ADR 0067: Opt-in native Client MCP tools

- Status: Accepted
- Date: 2026-12-01
- Deciders: maintainers
- Supersedes: —
- Related: [API contract](../architecture/api-contract.md#native-client-mcp-tools), [Client MCP settings behavior](../product/functional-spec.md#client-mcp-section)

## Context

Agents can use MCP tools on the OpenCode server, but they cannot ask the mobile
client to perform a small set of device-local actions. A custom socket protocol
or direct API would duplicate an existing MCP client implementation. Device
actions also need explicit consent, connection scoping, and lifecycle limits.

## Decision

Use the installed `@opencode/client/mcp` SDK to expose a fixed set of native
tools to the focused V2 server. Persist an off-by-default master switch and
separate capability switches per connection. Require approval for every
screenshot; constrain speech and notifications to existing device policies.

Only foreground native connections with known OpenCode 2.1.4+ versions open the
socket. The runtime reuses existing authentication headers, workspace location,
catalog snapshots, speech engine, and notification policy. Manual server or
credential changes clear consent, while same-machine Cloud Link credential
renewal preserves it.

## Consequences

- The SDK owns MCP framing, tool listing, handshake, and reconnect behavior; the
  app adds no REST request or server capability probe.
- A native WebSocket adapter is needed to pass the app's auth headers and reject
  redirects. Web remains unsupported because browser WebSocket cannot send
  those headers.
- Screenshot and speech tools have bounded payloads and timeouts. Notifications
  require existing permission and honor the local attention policy.
- Capability persistence uses the existing workspace registry format and
  defaults safely for older saved connections.

## Alternatives considered

- **Custom JSON-RPC or direct HTTP:** duplicates the SDK and its lifecycle.
- **Expose every device API through one generic tool:** weakens consent and
  makes future capability changes harder to review.
- **Enable by default:** allows a server to invoke device capabilities before
  the user has chosen to share them.

## Follow-up

- [x] Update the API contract and product behavior docs.
- [x] Add focused feature and persistence tests.
- [x] Link this ADR from the implementation docs.
