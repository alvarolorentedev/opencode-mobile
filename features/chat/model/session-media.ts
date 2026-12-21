import type { SessionMessageRecord, TranscriptEntry } from '@/shared/presentation/format';
import { toTranscriptEntry } from '@/shared/presentation/format';
import { attachmentKind } from '@/shared/presentation/attachment-kind';
import { mediaHashFromUri } from '@/shared/protocol/opencode/attachment';
import type { PromptAttachment } from '@/shared/protocol/opencode/prompt-inbox';
import { compareStrings } from '@/shared/utilities/compare-labels';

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
      const attachment = {
        uri: detail.uri,
        mime: detail.mime,
        filename: detail.filename || detail.label,
        ...(detail.bytes !== undefined ? { bytes: detail.bytes } : {}),
        ...(detail.width !== undefined ? { width: detail.width } : {}),
        ...(detail.height !== undefined ? { height: detail.height } : {}),
      };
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
  return items.sort((left, right) => left.createdAt - right.createdAt || compareStrings(left.messageId, right.messageId));
}

export function sessionMediaImages(items: readonly SessionMediaItem[]) {
  return items.filter((item) => item.kind === 'image');
}

export type SessionMediaMonth = {
  key: string;
  label?: string;
  items: SessionMediaItem[];
};

// Newest-first calendar groups. The current year is omitted from the label;
// older years remain visible so a long conversation does not look undated.
export function groupSessionMediaByMonth(items: readonly SessionMediaItem[], now = new Date(), locale = 'en'): SessionMediaMonth[] {
  const groups: SessionMediaMonth[] = [];
  const byKey = new Map<string, SessionMediaMonth>();
  for (const item of items) {
    const date = new Date(item.createdAt);
    const valid = Number.isFinite(date.getTime());
    const key = valid ? `${date.getFullYear()}-${date.getMonth()}` : 'unknown';
    let group = byKey.get(key);
    if (!group) {
      let label: string | undefined;
      if (valid) {
        const options: Intl.DateTimeFormatOptions = date.getFullYear() === now.getFullYear()
          ? { month: 'long' }
          : { month: 'long', year: 'numeric' };
        try {
          label = new Intl.DateTimeFormat(locale, options).format(date);
        } catch {
          label = date.toLocaleDateString(locale, options);
        }
      }
      group = { key, ...(label ? { label } : {}), items: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.items.push(item);
  }
  return groups;
}

export function chunkSessionMedia<T>(items: readonly T[], size = 3): T[][] {
  const rows: T[][] = [];
  for (let index = 0; index < items.length; index += size) rows.push(items.slice(index, index + size));
  return rows;
}
