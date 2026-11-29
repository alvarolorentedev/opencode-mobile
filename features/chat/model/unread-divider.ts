import type { TranscriptRow } from '@/shared/presentation/transcript';

function isUserPrompt(row: TranscriptRow) {
  return row.type === 'message' && row.entry.role === 'user' && !row.entry.notice;
}

/** Stable local row key for the last content the reader has seen. */
export function nextSeenKey(rows: readonly TranscriptRow[]): string | undefined {
  return rows.at(-1)?.key;
}

/**
 * The first row after the locally observed seen row that is not the reader's
 * own prompt. No timestamp fallback: without a reliable local row identity the
 * existing unread indicators remain the only signal.
 */
export function resolveUnreadBoundary(rows: readonly TranscriptRow[], seenKey: string | undefined): string | undefined {
  if (!seenKey) return undefined;
  const index = rows.findIndex((row) => row.key === seenKey);
  if (index < 0) return undefined;
  for (let cursor = index + 1; cursor < rows.length; cursor += 1) {
    const row = rows[cursor];
    if (!isUserPrompt(row)) return row.key;
  }
  return undefined;
}
