// @vitest-environment happy-dom

import { act, createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  AppState: {
    currentState: 'active',
    addEventListener: () => ({ remove: () => undefined }),
  },
}));
vi.mock('expo-router', () => ({ usePathname: () => '/', useIsFocused: () => true }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ i18n: { language: 'en' } }) }));
vi.mock('expo/fetch', () => ({ fetch: vi.fn() }));
vi.mock('expo-constants', () => ({ default: { expoConfig: { version: '1.0.0' } } }));
vi.mock('expo-clipboard', () => ({ setStringAsync: vi.fn(), getStringAsync: vi.fn() }));

const host = vi.hoisted(() => ({
  runtimes: [] as { scope: any; dispose: ReturnType<typeof vi.fn> }[],
}));

vi.mock('@/features/extensions/services/plugin-gui-host', () => ({
  createPluginGuiHostRuntime: (deps: any) => {
    const entry = { scope: deps.scope, dispose: vi.fn(async () => undefined) };
    host.runtimes.push(entry);
    return { handleCall: vi.fn(async () => null), dispose: entry.dispose };
  },
}));

import { usePluginGuiWindowHost } from '@/features/extensions/state/use-plugin-gui-host';
import { AppCoreProvider } from '@/runtime/core/context';
import { createAppStore } from '@/runtime/core/store';
import { defaultConnectionSettings } from '@/shared/protocol/opencode/client/types';
import { defaultChatPreferences } from '@/shared/preferences/opencode-preferences';
import { renderHook } from '../../../tests/helpers/render-hook';
import { settleReact } from '../../../tests/helpers/controlled-clock';

function bundle(pluginId: string, revision = 'r1') {
  return {
    pluginId, revision, options: {},
    manifest: {
      id: pluginId, name: pluginId, version: '1.0.0', contract: '1.22', entry: 'init.ts',
      capabilities: ['server-rpc'], os: [], channels: [], stores: [],
    },
    files: [{ path: 'plugin.toml', content: 'id = "alpha"\n' }, { path: 'init.ts', content: '' }],
  };
}

function connection(id: string, project = '/repo') {
  return {
    id, name: id.toUpperCase(), enabled: true, projects: [project], authRevision: 0, revision: 1,
    settings: { ...defaultConnectionSettings, serverUrl: `https://${id}.test`, username: 'u', password: 'secret', directory: project },
    preferences: {},
  };
}

function harness() {
  host.runtimes.length = 0;
  const store = createAppStore({
    settings: { ...defaultConnectionSettings, serverUrl: 'https://a.test' },
    chatPreferences: defaultChatPreferences,
    controlPlaneUrl: '',
  });
  store.getState().setRegistry({ connections: [connection('a'), connection('b')], focus: { connectionId: 'a', projectPath: '/repo' }, ready: true });
  const listeners = new Set<() => void>();
  const lifecycles = new Map<string, any>([
    ['a', { connection: { status: 'connected' }, contract: 'v2' }],
    ['b', { connection: { status: 'connected' }, contract: 'v2' }],
  ]);
  const core = {
    store,
    queryClient: { getQueryCache: () => ({ getAll: () => [] }) },
    connections: {
      get: () => undefined,
      getLifecycle: (id: string) => lifecycles.get(id),
      getLifecycles: () => lifecycles,
      subscribeState: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    },
  } as never;
  const input = {
    bundle: bundle('alpha'),
    pluginId: 'alpha',
    label: 'Alpha',
    connectionId: 'a',
    connectionScope: 'scope-a',
    directory: '/repo',
    session: { id: 's1', directory: '/repo', title: 'Chat' },
    locale: 'en',
    onClose: vi.fn(),
  };
  const driver = renderHook(
    (value: typeof input) => usePluginGuiWindowHost(value),
    input,
    ({ children }) => createElement(AppCoreProvider, { core }, children),
  );
  return { driver, store, core, listeners, lifecycles, input };
}

describe('usePluginGuiWindowHost runtime identity', () => {
  it('keeps one window runtime across state, callback and object-reference updates', async () => {
    const h = harness();
    await settleReact();
    expect(host.runtimes).toHaveLength(1);
    expect(host.runtimes[0].scope.connectionId).toBe('a');
    const first = host.runtimes[0];

    act(() => {
      const entry = connection('a');
      h.store.getState().setCatalog(entry, {
        sessions: [{ id: 's1', title: 'Renamed chat', directory: '/repo', time: { created: 1, updated: 2 } }],
        statuses: { s1: { type: 'busy' } },
        refresh: async () => undefined,
        removeSession: () => undefined,
      });
      h.store.getState().setRegistry({
        connections: [
          entry,
          connection('b'),
        ],
        focus: { connectionId: 'a', projectPath: '/repo' },
        ready: true,
      });
    });
    h.driver.rerender({
      ...h.input,
      bundle: { ...bundle('alpha'), files: [...bundle('alpha').files] },
      session: { id: 's1', directory: '/repo', title: 'Renamed chat' },
      locale: 'fr',
      onClose: vi.fn(),
    });
    await settleReact();
    expect(host.runtimes).toHaveLength(1);
    expect(first.dispose).not.toHaveBeenCalled();

    h.driver.rerender({ ...h.input, bundle: bundle('alpha', 'r2') });
    await settleReact();
    expect(first.dispose).toHaveBeenCalledWith('window-close');
    expect(host.runtimes).toHaveLength(2);

    h.driver.rerender({ ...h.input, bundle: bundle('alpha', 'r2'), connectionId: 'b', connectionScope: 'scope-b' });
    await settleReact();
    expect(host.runtimes).toHaveLength(3);
    expect(host.runtimes[2].scope.connectionId).toBe('b');
    expect(host.runtimes[1].dispose).toHaveBeenCalledWith('window-close');

    h.driver.rerender({ ...h.input, bundle: bundle('alpha', 'r2'), connectionId: 'b', connectionScope: 'scope-b', directory: '/other', session: { id: 's1', directory: '/other', title: 'Chat' } });
    await settleReact();
    expect(host.runtimes).toHaveLength(4);
    expect(host.runtimes[3].scope.directory).toBe('/other');
    h.driver.unmount();
  });
});
