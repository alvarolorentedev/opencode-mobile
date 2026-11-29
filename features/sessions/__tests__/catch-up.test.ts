import { describe, expect, it } from 'vitest';

import type { MissionRow } from '../model/mission-control';
import { buildCatchUpQueue, catchUpIdentity, catchUpIsSkipped, catchUpSkip, startCatchUpVisit } from '../model/catch-up';

const row = (id: string, overrides: Partial<MissionRow> = {}): MissionRow => ({
  key: id,
  target: { connectionId: 'c', projectPath: '/repo', sessionId: id },
  title: id,
  server: 'Server',
  project: 'Project',
  projectKey: 'c:/repo',
  updatedAt: 10,
  status: 'idle',
  permission: false,
  question: false,
  retrying: false,
  stale: false,
  unread: false,
  archived: false,
  ...overrides,
});

describe('catch-up queue', () => {
  it('includes attention rows on archived and subagent sessions directly', () => {
    const queue = buildCatchUpQueue([
      row('archived', { status: 'attention', archived: true, permission: true }),
      row('child', { status: 'attention', parentID: 'root', question: true }),
    ]);
    expect(queue.map(({ row: item, reason }) => [item.key, reason])).toEqual([['archived', 'attention'], ['child', 'attention']]);
  });

  it('includes muted and attention-only unread rows because policies do not gate supervision', () => {
    // No policy input exists: an unread root row is always eligible.
    expect(buildCatchUpQueue([row('muted', { unread: true })])).toHaveLength(1);
  });

  it('orders attention, failed then unread and excludes running, archived, subagent and stale unread-only rows', () => {
    const queue = buildCatchUpQueue([
      row('unread', { unread: true, updatedAt: 1 }),
      row('failed', { status: 'failed', unread: true, updatedAt: 2 }),
      row('attention', { status: 'attention', permission: true, updatedAt: 3 }),
      row('running', { status: 'running', unread: true }),
      row('archived', { unread: true, archived: true }),
      row('child', { unread: true, parentID: 'root' }),
      row('stale', { unread: true, stale: true }),
    ]);
    expect(queue.map(({ row: item, reason }) => [item.key, reason])).toEqual([
      ['attention', 'attention'], ['failed', 'failed'], ['unread', 'unread'],
    ]);
  });

  it('keeps failed subagent and archived rows visible for review', () => {
    const queue = buildCatchUpQueue([
      row('child', { status: 'failed', unread: true, parentID: 'root' }),
      row('archived', { status: 'failed', unread: true, archived: true }),
    ]);
    expect(queue.map(({ row: item, reason }) => [item.key, reason])).toEqual([
      ['archived', 'failed'], ['child', 'failed'],
    ]);
  });

  it('skips a viewed failed row and exposes the idle watermark for a receipt', () => {
    expect(buildCatchUpQueue([row('failed', { status: 'failed', unread: false, idle: 20 })])).toHaveLength(0);
    expect(buildCatchUpQueue([row('failed', { status: 'failed', unread: true, idle: 20 })])[0].row.idle).toBe(20);
  });
});

describe('catch-up visit identity', () => {
  const entry = (overrides: Partial<MissionRow> = {}) => ({ row: row('session', overrides), reason: 'unread' as const });

  it('associates a temporary skip with the observed idle watermark', () => {
    let visit = startCatchUpVisit();
    const first = entry({ idle: 20 });
    visit = catchUpSkip(visit, first);
    expect(catchUpIsSkipped(visit, first)).toBe(true);
    expect(catchUpIsSkipped(visit, entry({ idle: 21 }))).toBe(false);
    expect(catchUpIdentity(entry({ idle: 21 }).row)).not.toBe(catchUpIdentity(first.row));
  });

  it('associates a skip with the pending interaction identities', () => {
    let visit = startCatchUpVisit();
    const first = entry({ status: 'attention', permission: true, interactionKey: 'req_1' });
    visit = catchUpSkip(visit, first);
    expect(catchUpIsSkipped(visit, entry({ status: 'attention', permission: true, interactionKey: 'req_1' }))).toBe(true);
    expect(catchUpIsSkipped(visit, entry({ status: 'attention', permission: true, interactionKey: 'req_1,req_2' }))).toBe(false);
    expect(catchUpIsSkipped(visit, entry({ status: 'attention', permission: true, interactionKey: 'req_2' }))).toBe(false);
  });

  it('resets temporary skips for another visit', () => {
    let visit = startCatchUpVisit();
    const first = entry({ idle: 20 });
    visit = catchUpSkip(visit, first);
    expect(catchUpIsSkipped(visit, first)).toBe(true);
    visit = startCatchUpVisit();
    expect(catchUpIsSkipped(visit, first)).toBe(false);
  });

  it('removes reviewed activity from the queue even when the skip is unchanged', () => {
    const first = entry({ idle: 20 });
    expect(buildCatchUpQueue([{ ...first.row, unread: false }])).toHaveLength(0);
    expect(buildCatchUpQueue([{ ...first.row, unread: true }])).toHaveLength(1);
  });
});
