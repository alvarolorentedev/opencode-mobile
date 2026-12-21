// @vitest-environment happy-dom

import { act, createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => {
  const listeners = new Set<(state: string) => void>();
  return {
    appState: 'active',
    listeners,
    platform: 'ios',
    pathname: '/',
  };
});

vi.mock('react-native', () => ({
  Platform: { get OS() { return native.platform; } },
  AppState: {
    get currentState() { return native.appState; },
    addEventListener: (_event: string, listener: (state: string) => void) => {
      native.listeners.add(listener);
      return { remove: () => native.listeners.delete(listener) };
    },
  },
}));
vi.mock('expo-router', () => ({ usePathname: () => native.pathname, router: { push: vi.fn(), navigate: vi.fn() } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ i18n: { language: 'en' } }) }));
vi.mock('expo-constants', () => ({ default: { expoConfig: { version: '1.0.0' } } }));
vi.mock('expo/fetch', () => ({ fetch: vi.fn() }));

const host = vi.hoisted(() => ({
  runtimes: [] as { scope: any; dispose: ReturnType<typeof vi.fn> }[],
  read: vi.fn(),
  pluginLists: {} as Record<string, unknown[]>,
  revision: 'r1',
}));

vi.mock('@/features/extensions/services/queries/extensions', () => ({
  pluginsOptions: (identity: { connectionId: string; authRevision: number }) => ({
    queryKey: ['test-plugins', identity.connectionId, identity.authRevision],
    queryFn: async () => host.pluginLists[identity.connectionId] ?? [],
    staleTime: 0,
  }),
}));
vi.mock('@/features/extensions/services/plugin-gui-service', () => ({
  readPluginGui: (...args: unknown[]) => host.read(...args),
}));
vi.mock('@/features/extensions/services/plugin-gui-host', () => ({
  createPluginGuiHostRuntime: (deps: any) => {
    const entry = { scope: deps.scope, dispose: vi.fn(async () => undefined) };
    host.runtimes.push(entry);
    return { handleCall: vi.fn(async () => null), dispose: entry.dispose, subscribe: vi.fn(), unsubscribe: vi.fn() };
  },
}));

import { usePluginGuiAppRuntime } from '@/features/extensions/state/use-plugin-gui-app-runtime';
import { AppCoreProvider } from '@/runtime/core/context';
import { createAppStore } from '@/runtime/core/store';
import { defaultConnectionSettings } from '@/shared/protocol/opencode/client/types';
import { defaultChatPreferences } from '@/shared/preferences/opencode-preferences';
import { renderHook } from '../../../tests/helpers/render-hook';
import { settleReact } from '../../../tests/helpers/controlled-clock';

function connection(id: string, authRevision = 0) {
  return {
    id, name: id.toUpperCase(), enabled: true, projects: ['/repo'], authRevision, revision: 1,
    settings: { ...defaultConnectionSettings, serverUrl: `https://${id}.test`, username: 'u', password: 'secret', directory: '/repo' },
    preferences: {},
  };
}

function bundle(pluginId: string, revision: string) {
  return {
    pluginId, revision, options: {},
    manifest: {
      id: pluginId, name: pluginId, version: '1.0.0', contract: '1.22', entry: 'init.ts', app: 'app.ts',
      capabilities: ['server-rpc'], os: [], channels: [], stores: [],
    },
    files: [
      { path: 'plugin.toml', content: 'id = "demo"\n' },
      { path: 'init.ts', content: '' },
      { path: 'app.ts', content: '' },
    ],
  };
}

function harness() {
  host.read.mockReset();
  host.read.mockImplementation(async (_client: unknown, pluginId: string) => bundle(pluginId, host.revision));
  host.runtimes.length = 0;
  host.pluginLists = {
    a: [{ id: 'demo', source: { type: 'package', target: 'demo' }, features: { gui: true }, state: { status: 'active' } }],
    b: [{ id: 'demo', source: { type: 'package', target: 'demo' }, features: { gui: true }, state: { status: 'active' } }],
  };
  const store = createAppStore({
    settings: { ...defaultConnectionSettings, serverUrl: 'https://a.test' },
    chatPreferences: defaultChatPreferences,
    controlPlaneUrl: '',
  });
  store.getState().setRegistry({ connections: [connection('a'), connection('b')], focus: { connectionId: 'a', projectPath: '/repo' }, ready: true });
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const listeners = new Set<() => void>();
  const lifecycles = new Map<string, any>([
    ['a', { connection: { status: 'connected' }, contract: 'v2' }],
    ['b', { connection: { status: 'connected' }, contract: 'v2' }],
  ]);
  const managers = new Map(['a', 'b'].map((id) => [id, {
    getCatalogClient: () => ({ api: {}, __opencode: { contract: 'v2', directory: '' } }),
    getState: () => lifecycles.get(id),
  }]));
  const core = {
    store,
    queryClient: cache,
    connections: {
      get: (id: string) => managers.get(id),
      getLifecycle: (id: string) => lifecycles.get(id),
      getLifecycles: () => lifecycles,
      subscribeState: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    },
  } as never;
  const driver = renderHook(
    () => usePluginGuiAppRuntime(),
    undefined,
    ({ children }) => createElement(AppCoreProvider, { core },
      createElement(QueryClientProvider, { client: cache }, children)),
  );
  const settle = async () => { for (let index = 0; index < 8; index += 1) { await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 0)); }); await settleReact(); } };
  return { driver, store, cache, managers, lifecycles, core, settle };
}

describe('plugin GUI application runtime', () => {
  it('creates one app runtime per server installation without duplicating on rerender', async () => {
    const h = harness();
    await h.settle();
    expect(h.driver.result.current.instances.map((item) => item.instanceId).sort()).toEqual(['a:demo', 'b:demo']);
    expect(host.runtimes).toHaveLength(2);
    expect(host.runtimes.map((entry) => entry.scope.connectionId).sort()).toEqual(['a', 'b']);
    expect(host.runtimes.every((entry) => entry.scope.half === 'app')).toBe(true);
    expect(h.driver.result.current.states['a:demo'].servers.map((server) => server.key)).toEqual(['a']);
    expect(h.driver.result.current.states['b:demo'].servers.map((server) => server.key)).toEqual(['b']);
    h.driver.rerender(undefined);
    await h.settle();
    expect(host.runtimes).toHaveLength(2);
    expect(h.driver.result.current.instances).toHaveLength(2);
    h.driver.unmount();
  });

  it('reloads on plugin revision changes and disposes removed connections', async () => {
    const h = harness();
    await h.settle();
    const first = [...host.runtimes];
    host.revision = 'r2';
    await act(async () => { await h.cache.invalidateQueries(); });
    await h.settle();
    expect(h.driver.result.current.instances.every((item) => item.revision === 'r2')).toBe(true);
    expect(first.every((entry) => entry.dispose.mock.calls.some(([reason]) => reason === 'reload'))).toBe(true);
    expect(host.runtimes).toHaveLength(4);

    const current = host.runtimes.slice(2);
    const store = h.store;
    act(() => {
      const records = store.getState().registry.connections.filter((entry) => entry.id !== 'b');
      store.getState().setRegistry({ connections: records });
    });
    await h.settle();
    expect(h.driver.result.current.instances.map((item) => item.instanceId)).toEqual(['a:demo']);
    const removedRuntime = current.find((entry) => entry.scope.connectionId === 'b');
    expect(removedRuntime?.dispose).toHaveBeenCalledWith('disable');
    h.driver.unmount();
  });

  it('recreates the application half when the connection auth revision changes', async () => {
    const h = harness();
    await h.settle();
    const first = [...host.runtimes];
    const firstA = first.find((entry) => entry.scope.connectionId === 'a');
    act(() => {
      const records = h.store.getState().registry.connections.map((entry) => entry.id === 'a'
        ? { ...entry, authRevision: (entry.authRevision ?? 0) + 1 }
        : entry);
      h.store.getState().setRegistry({ connections: records });
    });
    await h.settle();
    expect(firstA?.dispose).toHaveBeenCalled();
    expect(host.runtimes.filter((entry) => entry.scope.connectionId === 'a')).toHaveLength(2);
    expect(host.runtimes.filter((entry) => entry.scope.connectionId === 'b')).toHaveLength(1);
    h.driver.unmount();
  });

  it('tracks foreground visibility in app runtime state', async () => {
    const h = harness();
    await h.settle();
    native.appState = 'background';
    act(() => { for (const listener of native.listeners) listener('background'); });
    expect(h.driver.result.current.states['a:demo'].visible).toBe(false);
    native.appState = 'active';
    act(() => { for (const listener of native.listeners) listener('active'); });
    expect(h.driver.result.current.states['a:demo'].visible).toBe(true);
    h.driver.unmount();
  });

  it('does not restart application halves when switching tabs or routes', async () => {
    const h = harness();
    await h.settle();
    const created = [...host.runtimes];
    expect(created).toHaveLength(2);
    native.pathname = '/session/session-two';
    h.driver.rerender(undefined);
    await h.settle();
    native.pathname = '/settings';
    h.driver.rerender(undefined);
    await h.settle();
    expect(host.runtimes).toHaveLength(2);
    expect(created.every((entry) => entry.dispose.mock.calls.length === 0)).toBe(true);
    h.driver.unmount();
  });
});
