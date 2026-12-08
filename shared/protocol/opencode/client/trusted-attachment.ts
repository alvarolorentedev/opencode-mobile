import { fetch as expoFetch } from 'expo/fetch';
import { Platform } from 'react-native';

import { getRequestHeaders } from '@/shared/protocol/opencode/client/authorization';
import { fetchConnection } from '@/shared/protocol/opencode/client/fetch';
import { normalizeServerUrl } from '@/shared/contracts/server-url';
import type { OpencodeConnectionSettings } from '@/shared/protocol/opencode/client/types';

export type AttachmentTransport = (uri: string, signal?: AbortSignal) => Promise<Response>;

function normalizedPath(pathname: string) {
  let decoded = pathname;
  // A proxy may decode more than once. Reject encoded separators at every
  // stage instead of letting `/prefix%252F..%252Fother` cross the mount.
  for (let depth = 0; depth < 3; depth += 1) {
    if (/%(?:2f|5c)/i.test(decoded)) return undefined;
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    } catch {
      return undefined;
    }
  }
  const segments: string[] = [];
  for (const segment of decoded.replace(/\\/g, '/').split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') segments.pop();
    else segments.push(segment);
  }
  return `/${segments.join('/')}`;
}

function httpUrl(uri: string) {
  let target: URL;
  try {
    target = new URL(uri);
  } catch {
    return undefined;
  }
  if (target.protocol !== 'https:' && target.protocol !== 'http:') return undefined;
  if (target.username || target.password) return undefined;
  try {
    decodeURIComponent(target.pathname);
  } catch {
    return undefined;
  }
  return target;
}

// Credentials are scoped to both the configured origin and its normalized
// mount path. A sibling service on the same host is still a third party.
export function isTrustedAttachmentUrl(settings: OpencodeConnectionSettings, uri: string) {
  const base = normalizeServerUrl(settings.serverUrl);
  if (!base.valid) return false;
  const target = httpUrl(uri);
  const basePath = normalizedPath(new URL(base.displayUrl).pathname);
  const targetPath = target ? normalizedPath(target.pathname) : undefined;
  if (!target || !basePath || !targetPath || target.origin !== base.origin) return false;
  return basePath === '/' || targetPath === basePath || targetPath.startsWith(`${basePath}/`);
}

// Authenticated reads never downgrade after a failure. External HTTP(S) URLs
// use the same bounded fetch pipeline without settings or connection headers.
// Native selected the streaming HTTP client so `response.body.getReader()`
// exists; web keeps its existing browser fetch.
export function createTrustedAttachmentTransport(settings: OpencodeConnectionSettings): AttachmentTransport {
  return async (uri, signal) => {
    const target = httpUrl(uri);
    if (!target) throw new Error('Attachment URL is invalid.');
    if (!isTrustedAttachmentUrl(settings, uri)) {
      return fetchConnection(target.toString(), { signal }, undefined, undefined, undefined, Platform.OS === 'web' ? undefined : expoFetch);
    }
    return fetchConnection(target.toString(), { headers: getRequestHeaders(settings), redirect: 'error', signal }, settings);
  };
}
