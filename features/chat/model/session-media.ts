import type { SessionMessageRecord, TranscriptEntry } from '@/shared/presentation/format';
import { toTranscriptEntry } from '@/shared/presentation/format';
import { attachmentKind } from '@/shared/presentation/attachment-kind';
import { mediaHashFromUri } from '@/shared/protocol/opencode/attachment';
import type { PromptAttachment } from '@/shared/protocol/opencode/prompt-inbox';

type SessionMediaKind = 'image' | 'audio' | 'video';

export type SessionMediaItem = {
  // Stable dedupe key: a stored blob is one item no matter how often it was
  // shared, while every other attachment is identified by its own URI.
  id: string;
  attachment: PromptAttachment;
  kind: SessionMediaKind;
  messageId: string;
  role: TranscriptEntry['role'];
  createdAt: number;
  // Later mentions of the same blob, kept so a repeated reference is not lost.
  duplicates: { messageId: string; role: TranscriptEntry['role']; createdAt: number }[];
};

function mediaKey(attachment: PromptAttachment) {
  const hash = mediaHashFromUri(attachment.uri);
  return hash ? `media:${hash}` : attachment.uri;
}

// Derived on demand from the loaded transcript; attachments that are not
// pictures, sound or video stay out. The list never fetches content.
export function collectSessionMedia(records: readonly SessionMessageRecord[]): SessionMediaItem[] {
  const seen = new Map<string, SessionMediaItem>();
  const items: SessionMediaItem[] = [];
  for (const record of records) {
    const entry = toTranscriptEntry(record);
    for (const detail of entry.details) {
      if (detail.kind !== 'file' || !detail.uri) continue;
      const attachment = { uri: detail.uri, mime: detail.mime, filename: detail.filename || detail.label };
      const kind = attachmentKind(attachment);
      if (kind !== 'image' && kind !== 'audio' && kind !== 'video') continue;
      const id = mediaKey(attachment);
      const existing = seen.get(id);
      if (existing) {
        existing.duplicates.push({ messageId: entry.id, role: entry.role, createdAt: entry.createdAt });
        continue;
      }
      const item: SessionMediaItem = {
        id,
        attachment,
        kind,
        messageId: entry.id,
        role: entry.role,
        createdAt: entry.createdAt,
        duplicates: [],
      };
      seen.set(id, item);
      items.push(item);
    }
  }
  return items.sort((left, right) => left.createdAt - right.createdAt || left.messageId.localeCompare(right.messageId));
}

export function sessionMediaImages(items: readonly SessionMediaItem[]) {
  return items.filter((item) => item.kind === 'image');
}
