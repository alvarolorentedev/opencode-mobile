import type { MissionRow } from './mission-control';

type CatchUpReason = 'attention' | 'failed' | 'unread';
export type CatchUpEntry = { row: MissionRow; reason: CatchUpReason };
export type CatchUpVisit = { skipped: ReadonlySet<string> };

const ORDER: Record<CatchUpReason, number> = { attention: 0, failed: 1, unread: 2 };

// Temporary skips belong to one observed activity, not to the session forever.
// A new permission/question has a new request identity, and a new completed run
// has a new idle watermark, so both make the session eligible again.
export function catchUpIdentity(row: MissionRow) {
  if (row.interactionKey) return `${row.key}:interaction:${row.interactionKey}`;
  if (row.idle !== undefined) return `${row.key}:idle:${row.idle}`;
  return `${row.key}:updated:${row.updatedAt}`;
}

export function startCatchUpVisit(): CatchUpVisit {
  return { skipped: new Set() };
}

export function catchUpIsSkipped(visit: CatchUpVisit, entry: CatchUpEntry) {
  return visit.skipped.has(catchUpIdentity(entry.row));
}

export function catchUpSkip(visit: CatchUpVisit, entry: CatchUpEntry): CatchUpVisit {
  const skipped = new Set(visit.skipped);
  skipped.add(catchUpIdentity(entry.row));
  return { skipped };
}

// Manual supervision is independent of notification policies: muted and
// attention-only sessions stay in the queue. Pending interactions on archived
// or subagent sessions remain visible directly; unread-only rows stay root,
// active-project rows so the queue does not duplicate a family.
export function buildCatchUpQueue(rows: readonly MissionRow[]): CatchUpEntry[] {
  const entries: CatchUpEntry[] = [];
  for (const row of rows) {
    if (row.status === 'attention') {
      entries.push({ row, reason: 'attention' });
      continue;
    }
    if (row.status === 'running' || !row.unread) continue;
    // Failed runs stay visible even when they belong to a subagent or an
    // archived session; they are the reviewer's work, not a duplicate family
    // summary.
    if (row.status === 'failed') {
      entries.push({ row, reason: 'failed' });
      continue;
    }
    if (row.archived || row.parentID || row.stale) continue;
    entries.push({ row, reason: 'unread' });
  }
  return entries.sort((left, right) => ORDER[left.reason] - ORDER[right.reason]
    || right.row.updatedAt - left.row.updatedAt || left.row.key.localeCompare(right.row.key));
}
