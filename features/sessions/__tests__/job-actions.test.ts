// @vitest-environment happy-dom

import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useJobActions } from '@/features/sessions/state/use-job-actions';
import type { BackgroundJob } from '@/shared/protocol/opencode/background-work';

import { renderHook } from '../../../tests/helpers/render-hook';

const service = vi.hoisted(() => ({ cancelBackgroundJob: vi.fn() }));
vi.mock('@/shared/protocol/services/background-work-service', () => service);
vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));
vi.mock('expo-constants', () => ({ default: { expoConfig: { extra: {} } } }));

const job = (overrides: Partial<BackgroundJob> = {}): BackgroundJob => ({
  id: 'j1', sessionId: 's', kind: 'shell', status: 'running', startedAt: 1, shellId: 'sh1', ...overrides,
});

const client = { __opencode: { contract: 'v2' } } as never;

afterEach(() => {
  vi.useRealTimers();
  service.cancelBackgroundJob.mockReset();
});

describe('background job cancellation', () => {
  it('settles on an authoritative cancelled status', async () => {
    service.cancelBackgroundJob.mockResolvedValue(undefined);
    const refetch = vi.fn(async () => ({ data: [job({ status: 'cancelled' })] }));
    const driver = renderHook(useJobActions, { client, isCurrent: () => true, jobs: [job()], refetch });
    await act(async () => { await driver.result.current.cancel(job()); });
    expect(service.cancelBackgroundJob).toHaveBeenCalledOnce();
    expect(driver.result.current.cancelling.size).toBe(0);
    expect(driver.result.current.unconfirmed.size).toBe(0);
    expect(driver.result.current.cancelError).toBeUndefined();
  });

  it('ignores a duplicate tap while one cancellation is pending', async () => {
    const pending = Promise.withResolvers<void>();
    service.cancelBackgroundJob.mockReturnValue(pending.promise);
    const refetch = vi.fn(async () => ({ data: [job({ status: 'cancelled' })] }));
    const driver = renderHook(useJobActions, { client, isCurrent: () => true, jobs: [job()], refetch });
    act(() => { void driver.result.current.cancel(job()); });
    await act(async () => { await driver.result.current.cancel(job()); });
    expect(service.cancelBackgroundJob).toHaveBeenCalledOnce();
    pending.resolve();
    await act(async () => {});
  });

  it('does not treat a timeout as a confirmed cancellation', async () => {
    vi.useFakeTimers();
    service.cancelBackgroundJob.mockReturnValue(new Promise(() => undefined));
    const refetch = vi.fn(async () => ({ data: [job()] }));
    const driver = renderHook(useJobActions, { client, isCurrent: () => true, jobs: [job()], refetch });
    act(() => { void driver.result.current.cancel(job()); });
    await act(async () => { vi.advanceTimersByTime(10_000); });
    expect(driver.result.current.cancelling.size).toBe(0);
    expect(driver.result.current.unconfirmed.has('j1')).toBe(true);
    expect(driver.result.current.cancelError).toBe('unconfirmed');
  });

  it('classifies a 404 with a still-running job as unsupported', async () => {
    service.cancelBackgroundJob.mockRejectedValue({ status: 404 });
    const refetch = vi.fn(async () => ({ data: [job()] }));
    const driver = renderHook(useJobActions, { client, isCurrent: () => true, jobs: [job()], refetch });
    await act(async () => { await driver.result.current.cancel(job()); });
    expect(driver.result.current.cancelError).toBe('unsupported');
  });

  it('treats a missing job on a supported server as settled', async () => {
    service.cancelBackgroundJob.mockRejectedValue({ status: 404 });
    const refetch = vi.fn(async () => ({ data: [] }));
    const driver = renderHook(useJobActions, { client, isCurrent: () => true, jobs: [job()], refetch });
    await act(async () => { await driver.result.current.cancel(job()); });
    expect(driver.result.current.cancelError).toBeUndefined();
    expect(driver.result.current.unconfirmed.size).toBe(0);
  });
});
