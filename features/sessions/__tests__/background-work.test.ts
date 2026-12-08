import { describe, expect, it } from 'vitest';

import { backgroundJobKey, backgroundSessionKey, findForegroundShell, selectFamilyJobs, sortBackgroundJobs, summarizeBackgroundJobs } from '@/features/sessions/model/background-work';
import type { BackgroundJob } from '@/shared/protocol/opencode/background-work';
import type { Part } from '@/shared/protocol/opencode/message-types';
import type { SessionMessageRecord } from '@/shared/presentation/format';

const job = (id: string, sessionId: string, overrides: Partial<BackgroundJob> = {}): BackgroundJob => ({
  id, sessionId, kind: 'shell', status: 'running', startedAt: 1, shellId: `sh_${id}`, ...overrides,
});

const record = (id: string, parts: Part[]) => ({
  info: { id, sessionID: 'root', role: 'assistant', time: { created: 1 } },
  parts,
}) as unknown as SessionMessageRecord;

const shellPart = (overrides: Record<string, unknown> = {}) => ({
  id: 'p1', sessionID: 'root', messageID: 'm1', type: 'tool', callID: 'c1', tool: 'bash',
  state: { status: 'running', input: { command: 'bun run build' }, time: { start: 50 } },
  ...overrides,
}) as unknown as Part;

describe('background work model', () => {
  it('selects the owner session and its descendants only', () => {
    const sessions = [{ id: 'root' }, { id: 'child', parentID: 'root' }, { id: 'other' }];
    const jobs = [job('a', 'root'), job('b', 'child'), job('c', 'other')];
    expect(selectFamilyJobs(jobs, 'root', sessions).map(({ id }) => id)).toEqual(['a', 'b']);
    expect(selectFamilyJobs(jobs, 'child', sessions).map(({ id }) => id)).toEqual(['b']);
  });

  it('puts running jobs first and summarizes distinct sessions', () => {
    const jobs = [job('a', 's1', { status: 'completed' }), job('b', 's1'), job('c', 's2')];
    expect(sortBackgroundJobs(jobs).map(({ id }) => id)).toEqual(['b', 'c', 'a']);
    expect(summarizeBackgroundJobs(jobs)).toEqual({ running: 2, sessions: 2 });
  });

  it('finds only a running model shell, not a user shell record or another tool', () => {
    expect(findForegroundShell([])).toBeUndefined();
    expect(findForegroundShell([record('m1', [shellPart({ tool: 'read' })])])).toBeUndefined();
    expect(findForegroundShell([record('m1', [shellPart({ metadata: { shellRecord: true } })])])).toBeUndefined();
    expect(findForegroundShell([record('m1', [shellPart({ state: { status: 'completed', input: {}, output: '' } })])])).toBeUndefined();
    expect(findForegroundShell([record('m1', [shellPart({ metadata: { shellID: 'sh_1' } })])])).toEqual({
      key: 'm1:p1', detailId: 'm1-0', shellId: 'sh_1', command: 'bun run build', startedAt: 50,
    });
  });
});

describe('cross-server background identities', () => {
  it('does not collide identical job or session IDs on different servers', async () => {
    expect(backgroundJobKey('one', 'j1')).not.toBe(backgroundJobKey('two', 'j1'));
    expect(backgroundSessionKey('one', 's1')).not.toBe(backgroundSessionKey('two', 's1'));
    const running = [job('j1', 's1'), job('j1', 's1')].map((entry, index) => ({ serverId: index ? 'two' : 'one', job: entry }));
    expect(new Set(running.map(({ serverId, job: entry }) => backgroundSessionKey(serverId, entry.sessionId))).size).toBe(2);
  });
});
