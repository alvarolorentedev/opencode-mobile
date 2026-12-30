// @vitest-environment happy-dom

import '../../../tests/helpers/cloud-link-platform';
import { act, createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { WorkspaceTarget } from '@/shared/contracts/workspace';
import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import type { Command } from '@/shared/protocol/opencode/types';
import { renderHook } from '../../../tests/helpers/render-hook';
import { useDestinationCommands } from '../state/use-destination-commands';

const scopeMock = vi.hoisted(() => ({ useProjectScope: vi.fn() }));
vi.mock('@/runtime/core', () => ({ useProjectScope: scopeMock.useProjectScope }));

function queryFixture() {
  const cache = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } });
  function wrapper({ children }: { children?: React.ReactNode }) {
    return createElement(QueryClientProvider, { client: cache }, children);
  }
  onTestFinished(() => cache.clear());
  return wrapper;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function target(directory: string): WorkspaceTarget {
  return { connectionId: 'server', projectPath: directory };
}

function scope(directory: string, read: () => Promise<{ data: Command[] }>) {
  const list = vi.fn(read);
  const client = {
    __opencode: { contract: 'v2', directory },
    api: { command: { list } },
  } as unknown as ScopedOpencodeClient;
  return {
    identity: { connectionId: 'server', connectionScope: 'scope', authRevision: 0 },
    client,
    connected: true,
    list,
  };
}

describe('destination commands', () => {
  it('loads selected destination commands and never exposes previous suggestions while switching', async () => {
    const wrapper = queryFixture();
    const a = scope('/repo-a', async () => ({ data: [{ name: 'review', description: 'Review code' }] }));
    const pending = deferred<{ data: Command[] }>();
    const b = scope('/repo-b', () => pending.promise);
    scopeMock.useProjectScope.mockImplementation((selected?: WorkspaceTarget) => selected?.projectPath === '/repo-b' ? b : a);
    const driver = renderHook((props: { target: WorkspaceTarget; active: boolean }) =>
      useDestinationCommands(props.target, props.active), { target: target('/repo-a'), active: false }, wrapper);
    expect(a.list).not.toHaveBeenCalled();

    driver.rerender({ target: target('/repo-a'), active: true });
    await act(async () => { await vi.waitFor(() => expect(driver.result.current).toHaveLength(1)); });
    expect(driver.result.current).toEqual([{ name: 'review', description: 'Review code' }]);
    expect(a.list).toHaveBeenCalledWith({ location: { directory: '/repo-a' } });

    driver.rerender({ target: target('/repo-b'), active: true });
    expect(driver.result.current).toEqual([]);
    expect(b.list).toHaveBeenCalledWith({ location: { directory: '/repo-b' } });
    await act(async () => {
      pending.resolve({ data: [{ name: 'deploy', description: 'Deploy app' }] });
      await vi.waitFor(() => expect(driver.result.current).toHaveLength(1));
    });
    expect(driver.result.current).toEqual([{ name: 'deploy', description: 'Deploy app' }]);
    driver.unmount();
  });
});
