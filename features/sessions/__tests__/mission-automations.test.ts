// @vitest-environment happy-dom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, createElement, type PropsWithChildren } from 'react';
import { expect, it, vi } from 'vitest';

import { useMissionAutomations } from '@/features/sessions/state/use-mission-automations';
import type { AutomationCreateInput, AutomationDetail, AutomationSummary } from '@/shared/protocol/services/automation-service';
import { automationDetailKey } from '@/features/sessions/services/automations';
import { renderHook } from '../../../tests/helpers/render-hook';

const activity = vi.hoisted(() => ({ foreground: true }));
vi.mock('@/shared/server-data/client', () => ({ useQueryForeground: () => activity.foreground }));
vi.mock('@/runtime/core', () => ({ useConnectedProjectScopes: () => ({ servers: [] }) }));
vi.mock('@/features/ai/runtime', () => ({ agentsOptions: vi.fn() }));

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

it('creates and deletes through one server inventory and seeds or removes its on-demand detail query', async () => {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const initial: AutomationSummary = {
    id: 'existing', name: 'Existing', projectId: 'project', directory: '/project',
    trigger: { type: 'every', every: '1 day' }, tz: 'UTC', action: 'prompt', status: 'active', runCount: 0,
    time: { created: 1, updated: 1 },
  };
  const created: AutomationDetail = {
    id: 'new', name: 'Created', projectID: 'project', sessionID: 'ses_1', directory: '/project',
    trigger: { type: 'at', at: '2026-12-03T09:00', tz: 'UTC' }, tz: 'UTC',
    action: { type: 'prompt', prompt: 'Check the project', to: { session: 'ses_1' } }, status: 'active', runCount: 0,
    time: { created: 2, updated: 2 },
  };
  const createdSummary: AutomationSummary = {
    id: 'new', name: 'Created', projectId: 'project', sessionId: 'ses_1', directory: '/project',
    trigger: { type: 'at', at: '2026-12-03T09:00', tz: 'UTC' }, tz: 'UTC', action: 'prompt', status: 'active', runCount: 0,
    time: { created: 2, updated: 2 },
  };
  let rows = [initial];
  const server = {
    id: 'A', name: 'A', revision: 1, phase: 'ready' as const, requests: 0,
    automations: {
      key: ['automation-test', 'create-delete'] as const,
      read: vi.fn(async () => rows),
      setPaused: vi.fn(async (id: string, paused: boolean) => ({ ...(id === 'new' ? createdSummary : initial), status: paused ? 'paused' as const : 'active' as const })),
      create: vi.fn(async (_input: AutomationCreateInput) => { rows = [createdSummary, ...rows]; return created; }),
      get: vi.fn(async () => created),
      remove: vi.fn(async (id: string) => { rows = rows.filter(({ id: rowId }) => rowId !== id); }),
    },
  };
  const Wrapper = ({ children }: PropsWithChildren) => createElement(QueryClientProvider, { client: cache }, children);
  const driver = renderHook(({ visible }: { visible: boolean }) => useMissionAutomations([server], undefined, visible), { visible: true }, Wrapper);

  try {
    await act(async () => { await vi.waitFor(() => expect(driver.result.current.groups[0].rows).toHaveLength(1)); });
    const request = { name: 'Created', trigger: { type: 'at', at: '2026-12-03T09:00', tz: 'UTC' },
      action: { type: 'prompt', prompt: 'Check the project', to: { session: 'ses_1' } }, directory: '/project' } as AutomationCreateInput;
    await act(async () => { await expect(driver.result.current.create(server, request)).resolves.toEqual({ detail: created, summary: createdSummary }); });
    const detailKey = automationDetailKey(server.automations.key, created.id);
    expect(cache.getQueryData<AutomationSummary[]>(server.automations.key)?.map(({ id }) => id)).toEqual(['new', 'existing']);
    expect(cache.getQueryData(detailKey)).toBe(created);
    await expect(driver.result.current.getDetail(server, 'new')).resolves.toBe(created);
    expect(server.automations.get).not.toHaveBeenCalled();

    await act(async () => { await driver.result.current.remove(server, createdSummary); });
    expect(cache.getQueryData<AutomationSummary[]>(server.automations.key)?.map(({ id }) => id)).toEqual(['existing']);
    expect(cache.getQueryData(detailKey)).toBeUndefined();
    expect(server.automations.remove).toHaveBeenCalledWith('new');
  } finally {
    driver.unmount();
    cache.clear();
  }
});
