import { describe, expect, it } from 'vitest';

import { findForegroundShell, selectFamilyJobs, sortBackgroundJobs, summarizeBackgroundJobs } from '@/features/sessions/model/background-work';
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
      key: 'm1:p1', shellId: 'sh_1', command: 'bun run build', startedAt: 50,
    });
  });
});
