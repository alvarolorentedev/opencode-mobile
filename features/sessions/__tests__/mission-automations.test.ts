// @vitest-environment happy-dom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, createElement, type PropsWithChildren } from 'react';
import { expect, it, vi } from 'vitest';

import { useMissionAutomations } from '@/features/sessions/state/use-mission-automations';
import type { AutomationSummary } from '@/shared/protocol/services/automation-service';
import { renderHook } from '../../../tests/helpers/render-hook';

const activity = vi.hoisted(() => ({ foreground: true }));
vi.mock('@/shared/server-data/client', () => ({ useQueryForeground: () => activity.foreground }));

it('uses one per-server inventory for filtered counts, grouped rows and foreground refresh', async () => {
  vi.useFakeTimers();
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const automation: AutomationSummary = {
    id: 'daily', name: 'Daily', projectId: 'project', directory: '/project',
    trigger: { type: 'every', every: '1 day' }, tz: 'UTC', action: 'prompt',
    status: 'active', runCount: 0, time: { created: 1, updated: 1 },
  };
  const makeServer = (id: string, rows: AutomationSummary[]) => ({
    id, name: id, revision: 1, phase: 'ready' as const, requests: 0,
    automations: {
      key: ['automation-test', id],
      read: vi.fn(async (_signal: AbortSignal) => rows),
      setPaused: vi.fn(async () => ({ ...automation, status: 'paused' as const })),
    },
  });
  const a = makeServer('A', [automation]);
  const b = makeServer('B', [{ ...automation, projectId: 'other' }]);
  const Wrapper = ({ children }: PropsWithChildren) => createElement(QueryClientProvider, { client: cache }, children);
  type Props = { visible: boolean; server: typeof a | undefined; project: { projectId: string; directory: string } | undefined; partial?: boolean };
  const all: Props = { visible: true, server: undefined, project: undefined };
  const driver = renderHook(({ visible, server, project, partial }: Props) =>
    useMissionAutomations(server ? [server] : [a, partial ? { ...b, phase: 'offline' } : b], project, visible), all, Wrapper);
  const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(1); });

  try {
    await settle();
    expect(driver.result.current.count).toBe(2);
    expect(driver.result.current.groups.map(({ rows }) => rows[0].id)).toEqual(['daily', 'daily']);
    driver.rerender({ ...all, server: a, project: { projectId: 'project', directory: '/project' } });
    expect(driver.result.current.count).toBe(1);
    expect(a.automations.read).toHaveBeenCalledOnce();
    await act(async () => { await driver.result.current.toggle(a, automation); });
    await settle();
    expect(driver.result.current.count).toBe(0);
    expect(driver.result.current.groups[0].rows[0].status).toBe('paused');
    expect(b.automations.setPaused).not.toHaveBeenCalled();
    driver.rerender({ ...all, partial: true });
    expect(driver.result.current.count).toBe('—');
    expect(driver.result.current.groups[1].state).toBe('unavailable');
    driver.rerender({ ...all, server: a });

    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(a.automations.read).toHaveBeenCalledTimes(2);
    expect(b.automations.read).toHaveBeenCalledOnce();
    activity.foreground = false;
    driver.rerender(all);
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(a.automations.read).toHaveBeenCalledTimes(2);
    activity.foreground = true;
    driver.rerender({ ...all, visible: false });
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(a.automations.read).toHaveBeenCalledTimes(2);
  } finally {
    driver.unmount();
    cache.clear();
    activity.foreground = true;
    vi.useRealTimers();
  }
});
