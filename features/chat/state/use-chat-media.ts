import { useCallback, useMemo } from 'react';

import { useProjectScope } from '@/runtime/core';
import type { MediaSource } from '@/features/sharing';
import { createTrustedAttachmentTransport } from '@/shared/protocol/opencode/client/trusted-attachment';
import { readSessionMedia } from '@/shared/protocol/opencode/media-service';

// Attachment content is read through the active connection only. A preview that
// survives a connection or project switch re-renders with the new scope, and a
// late read that no longer matches the current client is refused instead of
// resolving bytes from the previous server.
export function useChatMediaSource(): MediaSource {
  const { client, settings, isCurrentClient } = useProjectScope();
  const readMedia = useCallback((hash: string, signal?: AbortSignal) => {
    if (!isCurrentClient(client)) return Promise.reject(new Error('Attachment content is unavailable.'));
    return readSessionMedia(client, hash, signal);
  }, [client, isCurrentClient]);
  const transport = useMemo(() => createTrustedAttachmentTransport(settings), [settings]);
  return useMemo(() => ({ readMedia, transport }), [readMedia, transport]);
}
