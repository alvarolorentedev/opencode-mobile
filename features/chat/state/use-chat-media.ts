import { useCallback, useMemo } from 'react';

import { useProjectScope } from '@/runtime/core';
import type { MediaSource } from '@/features/sharing';
import type { PromptAttachment } from '@/shared/protocol/opencode/prompt-inbox';
import { createTrustedAttachmentTransport } from '@/shared/protocol/opencode/client/trusted-attachment';
import { readSessionMedia } from '@/shared/protocol/opencode/media-service';
import { preserveMediaAttachment } from '@/shared/platform/attachments';

export type ChatMediaSource = MediaSource & {
  lifecycleKey: string;
  // Copies lifetime-bound refs into self-contained data URLs before a
  // destructive operation can release their server blobs.
  preserve: (attachments: PromptAttachment[]) => Promise<PromptAttachment[]>;
};

// Attachment content is read through the active connection only. A preview that
// survives a connection or project switch re-renders with the new scope, and a
// late read that no longer matches the current client is refused instead of
// resolving bytes from the previous server.
export function useChatMediaSource(): ChatMediaSource {
  const { client, settings, isCurrentClient, identity, revision, scopeKey } = useProjectScope();
  const readMedia = useCallback((hash: string, signal?: AbortSignal) => {
    if (!isCurrentClient(client)) return Promise.reject(new Error('Attachment content is unavailable.'));
    return readSessionMedia(client, hash, signal);
  }, [client, isCurrentClient]);
  const transport = useMemo(() => createTrustedAttachmentTransport(settings), [settings]);
  const preserve = useCallback(async (attachments: PromptAttachment[]) => {
    const preserved: PromptAttachment[] = [];
    for (const attachment of attachments) preserved.push(await preserveMediaAttachment(attachment, { readMedia }));
    return preserved;
  }, [readMedia]);
  const lifecycleKey = JSON.stringify([
    identity.connectionId,
    identity.connectionScope,
    identity.authRevision,
    revision,
    scopeKey,
    client.__opencode.contract,
    client.__opencode.directory,
  ]);
  return useMemo(() => ({ readMedia, transport, preserve, lifecycleKey }), [lifecycleKey, preserve, readMedia, transport]);
}
