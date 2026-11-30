import { getRequestHeaders } from '@/shared/protocol/opencode/client/authorization';
import { fetchConnection } from '@/shared/protocol/opencode/client/fetch';
import { normalizeServerUrl } from '@/shared/contracts/server-url';
import type { OpencodeConnectionSettings } from '@/shared/protocol/opencode/client/types';

export type AttachmentTransport = (uri: string, signal?: AbortSignal) => Promise<Response>;

// Attachment URIs come from message content, so the connection's credentials
// are only attached when the URL stays on the connected server's origin. Every
// other URL is left to the credential-free default transport. Redirects are
// rejected: an authenticated read must not be bounced to another host.
export function createTrustedAttachmentTransport(settings: OpencodeConnectionSettings): AttachmentTransport {
  const origin = normalizeServerUrl(settings.serverUrl).origin;
  return async (uri, signal) => {
    const target = new URL(uri);
    if (target.origin !== origin) throw new Error('Attachment host is not the connected server.');
    return fetchConnection(target.toString(), { headers: getRequestHeaders(settings), redirect: 'error', signal }, settings);
  };
}
