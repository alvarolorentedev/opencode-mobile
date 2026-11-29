// @vitest-environment happy-dom

import { act, createElement, type PropsWithChildren } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { useJobActions } from '@/features/sessions/state/use-job-actions';
import type { BackgroundJob } from '@/shared/protocol/opencode/background-work';
import { backgroundJobsKey } from '@/shared/server-data/job-inventory';
import { bumpJobInventoryRevision } from '@/shared/server-data/job-revision';
import { renderHook } from '../../../tests/helpers/render-hook';

const service = vi.hoisted(() => ({ cancelBackgroundJob: vi.fn(), listBackgroundJobs: vi.fn() }));
vi.mock('@/shared/protocol/services/background-work-service', () => service);
vi.mock('@/shared/protocol/opencode/client', () => ({ withReadSignal: (client: unknown) => client }));

const job = (overrides: Partial<BackgroundJob> = {}): BackgroundJob => ({
  id: 'j1', sessionId: 's', kind: 'shell', status: 'running', startedAt: 1, shellId: 'sh1', command: 'build', ...overrides,
});
const client = { __opencode: { contract: 'v2' } } as never;
const identity = (connectionId = 'c') => ({ connectionId, connectionScope: 'scope', authRevision: 0 });

function wrapper() {
  const cache = new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } });
  const Wrapper = ({ children }: PropsWithChildren) => createElement(QueryClientProvider, { client: cache }, children);
  return { cache, Wrapper };
}

afterEach(() => {
  vi.useRealTimers();
  service.cancelBackgroundJob.mockReset();
  service.listBackgroundJobs.mockReset();
});

describe('shared background job cancellation', () => {
  const flush = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };

  it('shares pending state and prevents a second request from another surface', async () => {
    const pending = Promise.withResolvers<void>();
    service.cancelBackgroundJob.mockReturnValue(pending.promise);
    service.listBackgroundJobs.mockResolvedValue([job({ status: 'cancelled' })]);
    const { Wrapper } = wrapper();
    const props = { client, identity: identity(), isCurrent: () => true, jobs: [job()] };
    const runtime = renderHook((value: typeof props) => ({ first: useJobActions(value), second: useJobActions(value) }), props, Wrapper);
    act(() => { runtime.result.current.first.cancel(job()); });
    await flush();
    expect(runtime.result.current.first.cancelling.has('j1')).toBe(true);
    expect(runtime.result.current.second.cancelling.has('j1')).toBe(true);
    act(() => { runtime.result.current.second.cancel(job()); });
    await act(async () => {});
    expect(service.cancelBackgroundJob).toHaveBeenCalledOnce();
    pending.resolve();
    await flush();
  });

  it('blocks simultaneous taps in the same tick across surfaces', async () => {
    const pending = Promise.withResolvers<void>();
    service.cancelBackgroundJob.mockReturnValue(pending.promise);
    service.listBackgroundJobs.mockResolvedValue([job({ status: 'cancelled' })]);
    const { Wrapper } = wrapper();
    const props = { client, identity: identity(), isCurrent: () => true, jobs: [job()] };
    const runtime = renderHook((value: typeof props) => ({ first: useJobActions(value), second: useJobActions(value) }), props, Wrapper);
    act(() => {
      runtime.result.current.first.cancel(job());
      runtime.result.current.second.cancel(job());
    });
    await flush();
    expect(service.cancelBackgroundJob).toHaveBeenCalledOnce();
    pending.resolve();
    await flush();
  });

  it('keeps identical job IDs separate across connections', async () => {
    service.cancelBackgroundJob.mockResolvedValue(undefined);
    service.listBackgroundJobs.mockResolvedValue([job({ status: 'cancelled' })]);
    const { Wrapper } = wrapper();
    const left = { client, identity: identity('one'), isCurrent: () => true, jobs: [job()] };
    const right = { client, identity: identity('two'), isCurrent: () => true, jobs: [job()] };
    const runtime = renderHook((value: { left: typeof left; right: typeof right }) => ({
      left: useJobActions(value.left), right: useJobActions(value.right),
    }), { left, right }, Wrapper);
    await act(async () => {
      runtime.result.current.left.cancel(job());
      runtime.result.current.right.cancel(job());
    });
    expect(service.cancelBackgroundJob).toHaveBeenCalledTimes(2);
    expect(runtime.result.current.left.cancelling.size).toBe(0);
    expect(runtime.result.current.right.cancelling.size).toBe(0);
  });

  it('keeps cancellation unconfirmed when the confirmation read fails', async () => {
    service.cancelBackgroundJob.mockResolvedValue(undefined);
    service.listBackgroundJobs.mockRejectedValue(new Error('network'));
    const { Wrapper } = wrapper();
    const props = { client, identity: identity(), isCurrent: () => true, jobs: [job()] };
    const runtime = renderHook(useJobActions, props, Wrapper);
    await act(async () => { runtime.result.current.cancel(job()); });
    await flush();
    expect(runtime.result.current.cancelling.size).toBe(0);
    expect(runtime.result.current.unconfirmed.has('j1')).toBe(true);
    expect(runtime.result.current.cancelError).toBe('unconfirmed');
  });

  it('treats a concurrent normal completion as settled, not as a cancellation', async () => {
    service.cancelBackgroundJob.mockResolvedValue(undefined);
    service.listBackgroundJobs.mockResolvedValue([job({ status: 'completed', completedAt: 2 })]);
    const { Wrapper } = wrapper();
    const props = { client, identity: identity(), isCurrent: () => true, jobs: [job()] };
    const runtime = renderHook(useJobActions, props, Wrapper);
    await act(async () => { runtime.result.current.cancel(job()); });
    await flush();
    expect(runtime.result.current.cancelling.size).toBe(0);
    expect(runtime.result.current.unconfirmed.size).toBe(0);
    expect(runtime.result.current.cancelError).toBeUndefined();
  });

  it('settles a concurrent failed outcome without a cancellation error', async () => {
    service.cancelBackgroundJob.mockResolvedValue(undefined);
    service.listBackgroundJobs.mockResolvedValue([job({ status: 'failed', completedAt: 2 })]);
    const { Wrapper } = wrapper();
    const props = { client, identity: identity(), isCurrent: () => true, jobs: [job()] };
    const runtime = renderHook(useJobActions, props, Wrapper);
    await act(async () => { runtime.result.current.cancel(job()); });
    await flush();
    expect(runtime.result.current.unconfirmed.size).toBe(0);
    expect(runtime.result.current.cancelError).toBeUndefined();
  });

  it('keeps a timeout unconfirmed and clears it when authoritative state is terminal', async () => {
    vi.useFakeTimers();
    service.cancelBackgroundJob.mockImplementation((_client, _id, signal: AbortSignal) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    }));
    service.listBackgroundJobs.mockResolvedValue([job()]);
    const { Wrapper } = wrapper();
    const props = { client, identity: identity(), isCurrent: () => true, jobs: [job()] };
    const runtime = renderHook(useJobActions, props, Wrapper);
    act(() => { runtime.result.current.cancel(job()); });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
      vi.runAllTimers();
    });
    vi.useRealTimers();
    await flush();
    expect(runtime.result.current.unconfirmed.has('j1')).toBe(true);
    runtime.rerender({ ...props, jobs: [job({ status: 'cancelled' })] });
    await act(async () => {});
    expect(runtime.result.current.unconfirmed.size).toBe(0);
  });

  it('does not treat a 404 with a still-running job as a missing job', async () => {
    service.cancelBackgroundJob.mockRejectedValue({ status: 404 });
    service.listBackgroundJobs.mockResolvedValue([job()]);
    const { Wrapper } = wrapper();
    const props = { client, identity: identity(), isCurrent: () => true, jobs: [job()] };
    const runtime = renderHook(useJobActions, props, Wrapper);
    await act(async () => { runtime.result.current.cancel(job()); });
    await flush();
    expect(runtime.result.current.cancelError).toBe('unsupported');
  });

  it('does not confirm a cancellation after ownership changes', async () => {
    const pending = Promise.withResolvers<void>();
    service.cancelBackgroundJob.mockReturnValue(pending.promise);
    service.listBackgroundJobs.mockResolvedValue([job()]);
    const { Wrapper } = wrapper();
    let current = true;
    const props = { client, identity: identity(), isCurrent: () => current, jobs: [job()] };
    const runtime = renderHook(useJobActions, props, Wrapper);
    act(() => { runtime.result.current.cancel(job()); });
    current = false;
    pending.resolve();
    await flush();
    expect(service.listBackgroundJobs).not.toHaveBeenCalled();
    expect(runtime.result.current.unconfirmed.has('j1')).toBe(true);
  });

  it('does not treat absence in a reconciled confirmation read as authoritative', async () => {
    const pending = Promise.withResolvers<BackgroundJob[]>();
    service.cancelBackgroundJob.mockResolvedValue(undefined);
    service.listBackgroundJobs.mockReturnValue(pending.promise);
    const { Wrapper, cache } = wrapper();
    const jobsKey = backgroundJobsKey(identity(), 'v2');
    cache.setQueryData(jobsKey, [job()]);
    const props = { client, identity: identity(), isCurrent: () => true, jobs: [job()] };
    const runtime = renderHook(useJobActions, props, Wrapper);
    act(() => { runtime.result.current.cancel(job()); });
    await flush();
    act(() => { bumpJobInventoryRevision(identity()); });
    pending.resolve([]);
    await flush();
    expect(runtime.result.current.unconfirmed.has('j1')).toBe(true);
    expect(cache.getQueryData(jobsKey)).toEqual([job()]);
  });

  it('settles a terminal event received during confirmation', async () => {
    const pending = Promise.withResolvers<BackgroundJob[]>();
    service.cancelBackgroundJob.mockResolvedValue(undefined);
    service.listBackgroundJobs.mockReturnValue(pending.promise);
    const { Wrapper, cache } = wrapper();
    const jobsKey = backgroundJobsKey(identity(), 'v2');
    cache.setQueryData(jobsKey, [job()]);
    const props = { client, identity: identity(), isCurrent: () => true, jobs: [job()] };
    const runtime = renderHook(useJobActions, props, Wrapper);
    act(() => { runtime.result.current.cancel(job()); });
    await flush();
    act(() => {
      bumpJobInventoryRevision(identity());
      cache.setQueryData(jobsKey, [job({ status: 'cancelled', completedAt: 2 })]);
    });
    pending.resolve([]);
    await flush();
    expect(runtime.result.current.unconfirmed.size).toBe(0);
    expect(runtime.result.current.cancelError).toBeUndefined();
  });
});

it('does not start a request when connection ownership is no longer valid', async () => {
  service.cancelBackgroundJob.mockResolvedValue(undefined);
  service.listBackgroundJobs.mockResolvedValue([job()]);
  const { Wrapper } = wrapper();
  const props = { client, identity: identity(), isCurrent: () => false, jobs: [job()] };
  const runtime = renderHook(useJobActions, props, Wrapper);
  await act(async () => { runtime.result.current.cancel(job()); });
  expect(service.cancelBackgroundJob).not.toHaveBeenCalled();
});
