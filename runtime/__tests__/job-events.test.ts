import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { backgroundJobsOptions } from '@/features/sessions/services/jobs';
import type { BackgroundJob } from '@/shared/protocol/opencode/background-work';
import { createEventInvalidation } from '../connections/event-invalidation';

const service = vi.hoisted(() => ({ listBackgroundJobs: vi.fn() }));
vi.mock('@/shared/protocol/services/background-work-service', () => service);
vi.mock('@/shared/protocol/opencode/client', () => ({ withReadSignal: (client: unknown) => client }));

const identity = { connectionId: 'c', connectionScope: 'scope', authRevision: 0 };
const key = ['opencode', 'c', 'scope', 0, 'v2', 'server', 'jobs'];
const client = { __opencode: { contract: 'v2' } } as never;

const job = (id: string, status: 'running' | 'cancelled' | 'completed') => ({
  kind: 'shell' as const, id, sessionID: 's', status, time: { started: 1 }, shellID: `sh_${id}`, command: 'build',
});
const appJob = (id: string, status: BackgroundJob['status']): BackgroundJob => ({
  id, sessionId: 's', kind: 'shell', status, startedAt: 1, shellId: `sh_${id}`, command: 'build',
});

function mount() {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidation = createEventInvalidation(cache);
  const receive = (event: unknown, target = identity) => invalidation.receive(event as never, target);
  return { cache, invalidation, receive, options: backgroundJobsOptions(identity, client, cache) };
}

afterEach(() => { service.listBackgroundJobs.mockReset(); });

describe('background job events', () => {
  it('updates the cached inventory in place instead of invalidating it', () => {
    const cache = new QueryClient();
    const invalidate = vi.spyOn(cache, 'invalidateQueries');
    cache.setQueryData(key, [appJob('j1', 'running')]);
    const invalidation = createEventInvalidation(cache);
    invalidation.receive({ type: 'experimental.job.updated', data: { info: job('j1', 'cancelled') } } as never, identity);
    expect(cache.getQueryData(key)).toEqual([appJob('j1', 'cancelled')]);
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

describe('inventory reconciliation', () => {
  it('replaces stale cached rows when no event overlaps a read', async () => {
    const target = { ...identity, connectionId: 'empty-inventory' };
    const targetKey = ['opencode', target.connectionId, target.connectionScope, target.authRevision, 'v2', 'server', 'jobs'];
    const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    cache.setQueryData(targetKey, [appJob('stale', 'running')]);
    await cache.invalidateQueries({ queryKey: targetKey, exact: true });
    service.listBackgroundJobs.mockResolvedValueOnce([]);

    await expect(cache.fetchQuery(backgroundJobsOptions(target, client, cache))).resolves.toEqual([]);
    expect(cache.getQueryData(targetKey)).toEqual([]);
  });

  it('completes initial discovery and keeps an event that arrived during the read', async () => {
    const { cache, receive, options } = mount();
    const pending = Promise.withResolvers<BackgroundJob[]>();
    service.listBackgroundJobs.mockReturnValue(pending.promise);
    const fetch = cache.fetchQuery(options);
    receive({ type: 'experimental.job.updated', data: { info: job('j1', 'cancelled') } });
    expect(cache.getQueryData(key)).toEqual([appJob('j1', 'cancelled')]);
    pending.resolve([appJob('j1', 'running'), appJob('j2', 'running')]);
    await fetch;
    expect(cache.getQueryData(key)).toEqual(expect.arrayContaining([
      appJob('j1', 'cancelled'), appJob('j2', 'running'),
    ]));
    expect(cache.getQueryData(key)).toHaveLength(2);
  });

  it('does not regress a terminal event to the older running row', async () => {
    const { cache, receive, options } = mount();
    const pending = Promise.withResolvers<BackgroundJob[]>();
    service.listBackgroundJobs.mockReturnValue(pending.promise);
    const fetch = cache.fetchQuery(options);
    receive({ type: 'experimental.job.updated', data: { info: job('j1', 'completed') } });
    pending.resolve([appJob('j1', 'running')]);
    await fetch;
    expect(cache.getQueryData(key)).toEqual([appJob('j1', 'completed')]);
  });

  it('keeps a newly created job absent from an older response', async () => {
    const { cache, receive, options } = mount();
    const pending = Promise.withResolvers<BackgroundJob[]>();
    service.listBackgroundJobs.mockReturnValue(pending.promise);
    const fetch = cache.fetchQuery(options);
    receive({ type: 'experimental.job.updated', data: { info: job('j2', 'running') } });
    pending.resolve([appJob('j1', 'running')]);
    await fetch;
    expect(cache.getQueryData(key)).toEqual(expect.arrayContaining([appJob('j1', 'running'), appJob('j2', 'running')]));
    expect(cache.getQueryData(key)).toHaveLength(2);
  });

  it('merges multiple events arriving during initial discovery', async () => {
    const { cache, receive, options } = mount();
    const pending = Promise.withResolvers<BackgroundJob[]>();
    service.listBackgroundJobs.mockReturnValue(pending.promise);
    const fetch = cache.fetchQuery(options);
    receive({ type: 'experimental.job.updated', data: { info: job('j1', 'cancelled') } });
    receive({ type: 'experimental.job.updated', data: { info: job('j2', 'completed') } });
    pending.resolve([appJob('j1', 'running'), appJob('j2', 'running'), appJob('j3', 'running')]);
    await fetch;
    expect(cache.getQueryData(key)).toEqual(expect.arrayContaining([
      appJob('j1', 'cancelled'), appJob('j2', 'completed'), appJob('j3', 'running'),
    ]));
    expect(cache.getQueryData(key)).toHaveLength(3);
  });

  it('reconciles after a failed initial inventory', async () => {
    const { cache, receive, options } = mount();
    service.listBackgroundJobs.mockRejectedValueOnce(new Error('offline'));
    const failed = cache.fetchQuery(options).catch(() => undefined);
    receive({ type: 'experimental.job.updated', data: { info: job('j2', 'completed') } });
    await failed;
    expect(cache.getQueryData(key)).toEqual([appJob('j2', 'completed')]);
    service.listBackgroundJobs.mockResolvedValueOnce([appJob('j1', 'running'), appJob('j2', 'completed')]);
    await cache.fetchQuery(options);
    expect(cache.getQueryData(key)).toEqual(expect.arrayContaining([appJob('j1', 'running'), appJob('j2', 'completed')]));
  });

  it('does not reconcile one connection into another connection cache', async () => {
    const { cache, receive, options } = mount();
    const other = { ...identity, connectionId: 'other' };
    const otherKey = ['opencode', 'other', 'scope', 0, 'v2', 'server', 'jobs'];
    cache.setQueryData(otherKey, [appJob('j1', 'running')]);
    const pending = Promise.withResolvers<BackgroundJob[]>();
    service.listBackgroundJobs.mockReturnValue(pending.promise);
    const fetch = cache.fetchQuery(options);
    receive({ type: 'experimental.job.updated', data: { info: job('j1', 'cancelled') } }, other);
    pending.resolve([appJob('j1', 'running')]);
    await fetch;
    expect(cache.getQueryData(key)).toEqual([appJob('j1', 'running')]);
    expect(cache.getQueryData(otherKey)).toEqual([appJob('j1', 'cancelled')]);
  });
});
