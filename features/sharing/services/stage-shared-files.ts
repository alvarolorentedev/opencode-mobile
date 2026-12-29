import { registerStagedAttachments, type StagedAttachmentFile } from '@/shared/platform/staged-attachments';
import type { PromptAttachment } from '@/shared/protocol/opencode/prompt-inbox';

import type { SharedPayload } from '../model/parse';

let stagedCounter = 0;

export type StagedSharedPayload = {
  payload: SharedPayload;
  cleanup: () => void;
  handoff: () => void;
};

function attachmentName(attachment: PromptAttachment) {
  return attachment.filename?.trim() || attachment.uri.split('/').pop() || 'attachment';
}

function safeFileName(attachment: PromptAttachment) {
  return attachmentName(attachment).replace(/[^\w.-]/g, '_').replace(/^\.+/, '') || 'attachment';
}

/**
 * `expo-sharing` deletes its cache copies whenever the native receipt is
 * cleared. Copy every resolved shared file into the app cache before exposing
 * the payload so the composer keeps a readable file after handoff. Discard,
 * expiry and replacement remove copies that never reach a composer draft;
 * handoff transfers surviving copies to the composer lifecycle.
 */
export async function stageSharedFiles(payload: SharedPayload): Promise<StagedSharedPayload> {
  if (!payload.attachments.length) {
    return { payload, cleanup: () => undefined, handoff: () => undefined };
  }

  const { File, Paths } = await import('expo-file-system');
  const staged: (StagedAttachmentFile & { exists: boolean })[] = [];
  const copies = new Map<string, string>();
  const attachments: PromptAttachment[] = [];
  const skipped = [...payload.skipped];

  for (const attachment of payload.attachments) {
    if (!/^file:/i.test(attachment.uri)) {
      attachments.push(attachment);
      continue;
    }
    const existing = copies.get(attachment.uri);
    if (existing) {
      attachments.push({ ...attachment, uri: existing });
      continue;
    }
    const destination = new File(Paths.cache, `shared-${Date.now()}-${++stagedCounter}-${safeFileName(attachment)}`);
    try {
      const source = new File(attachment.uri);
      if (!source.exists) throw new Error('Shared file is unavailable.');
      await source.copy(destination);
      staged.push({
        uri: destination.uri,
        exists: destination.exists,
        delete: () => destination.delete(),
      });
      copies.set(attachment.uri, destination.uri);
      attachments.push({ ...attachment, uri: destination.uri });
    } catch {
      try {
        if (destination.exists) destination.delete();
      } catch {
        // Best-effort cleanup of a partial copy.
      }
      skipped.push(attachmentName(attachment));
    }
  }

  let claimed = false;
  return {
    payload: { ...payload, attachments, skipped },
    cleanup: () => {
      if (claimed) return;
      claimed = true;
      for (const file of staged) {
        try {
          if (file.exists) file.delete();
        } catch {
          // Cache cleanup is best-effort.
        }
      }
    },
    handoff: () => {
      if (claimed) return;
      claimed = true;
      registerStagedAttachments(staged.map(({ uri, delete: remove }) => ({ uri, delete: remove })));
    },
  };
}
