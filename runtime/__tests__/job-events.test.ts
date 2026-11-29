import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

import { createEventInvalidation } from '../connections/event-invalidation';

const identity = { connectionId: 'c', connectionScope: 'scope', authRevision: 0 };
const key = ['opencode', 'c', 'scope', 0, 'v2', 'server', 'jobs'];

const job = (id: string, status: 'running' | 'cancelled' | 'completed') => ({
  kind: 'shell' as const, id, sessionID: 's', status, time: { started: 1 }, shellID: `sh_${id}`, command: 'build',
});

describe('background job events', () => {
  it('updates the cached inventory in place instead of invalidating it', () => {
    const cache = new QueryClient();
    const invalidate = vi.spyOn(cache, 'invalidateQueries');
    cache.setQueryData(key, [{ id: 'j1', sessionId: 's', kind: 'shell', status: 'running', startedAt: 1, shellId: 'sh_j1', command: 'build' }]);
    const invalidation = createEventInvalidation(cache);
    invalidation.receive({ type: 'experimental.job.updated', data: { info: job('j1', 'cancelled') } } as never, identity);
    expect(cache.getQueryData(key)).toEqual([{ id: 'j1', sessionId: 's', kind: 'shell', status: 'cancelled', startedAt: 1, shellId: 'sh_j1', command: 'build' }]);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it('adds a new job from an event and ignores a foreign connection', () => {
    const cache = new QueryClient();
    cache.setQueryData(key, []);
    const invalidation = createEventInvalidation(cache);
    invalidation.receive({ type: 'experimental.job.updated', data: { info: job('j2', 'running') } } as never, identity);
    expect(cache.getQueryData(key)).toHaveLength(1);
    invalidation.receive({ type: 'experimental.job.updated', data: { info: job('j3', 'running') } } as never, { ...identity, connectionId: 'other' });
    expect(cache.getQueryData(key)).toHaveLength(1);
  });
});
