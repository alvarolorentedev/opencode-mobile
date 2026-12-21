import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) },
}));
vi.mock('expo-constants', () => ({ default: {} }));

import type { PluginGuiHostScope } from '@/features/extensions/model/plugin-gui-host';
import { readPluginGuiHostState } from '@/features/extensions/services/plugin-gui-state';
import type { AppCore } from '@/runtime/core';
import { createAppStore } from '@/runtime/core/store';
import { defaultConnectionSettings } from '@/shared/protocol/opencode/client/types';
import { defaultChatPreferences } from '@/shared/preferences/opencode-preferences';
import type { ConnectionLifecycle } from '@/features/connections/index';
import type { ConnectionRecord } from '@/shared/contracts/workspace';

function connection(id: string, directory = `/repo-${id}`): ConnectionRecord {
  return {
    id, name: id.toUpperCase(), enabled: true, projects: [directory],
    settings: { ...defaultConnectionSettings, serverUrl: `https://${id}.test`, username: 'u', password: 'secret', directory },
    preferences: {}, authRevision: 0, revision: 1,
  };
}

function lifecycle(status: 'idle' | 'connecting' | 'connected' | 'error'): ConnectionLifecycle {
  const phase = status === 'connected' ? 'connected' : status === 'error' ? 'failed' : status === 'connecting' ? 'probing' : 'idle';
  return { phase, operation: 1, connection: { status, message: '' }, contract: 'v2' };
}

function harness(records = [connection('a'), connection('b')]) {
  const store = createAppStore({
    settings: { ...defaultConnectionSettings, serverUrl: 'https://a.test' },
    chatPreferences: defaultChatPreferences,
    controlPlaneUrl: '',
  });
  store.getState().setRegistry({ connections: records, focus: { connectionId: records[0].id, projectPath: records[0].projects[0] }, ready: true });
  const lifecycles = new Map<string, ConnectionLifecycle>([
    ['a', lifecycle('connected')],
    ['b', lifecycle('connected')],
  ]);
  const core = { store, queryClient: { getQueryCache: () => ({ getAll: () => [] }) }, connections: { getLifecycle: (id: string) => lifecycles.get(id) } } as unknown as AppCore;
  return { store, lifecycles, core };
}

function scope(extra: Partial<PluginGuiHostScope> = {}): PluginGuiHostScope {
  return {
    instanceId: 'a:demo', pluginId: 'demo', half: 'window', capabilities: [],
    connectionId: 'a', connectionScope: 'scope-a', serverKey: 'a', locale: 'en',
    ...extra,
  };
}

describe('plugin GUI host state', () => {
  it('reports the owning server as current and reconciles its connection state', () => {
    const { lifecycles, core } = harness();
    lifecycles.set('a', lifecycle('connecting'));
    const connecting = readPluginGuiHostState(core, scope());
    expect(connecting.current).toBe('a');
    expect(connecting.connected).toBe(false);
    expect(connecting.servers.find((server) => server.key === 'a')?.state).toBe('starting');
    expect(connecting.route).toMatchObject({ kind: 'home', server: 'a', directory: '/repo-a' });
    expect(connecting.routed).toBeNull();

    lifecycles.set('a', lifecycle('connected'));
    const connected = readPluginGuiHostState(core, scope());
    expect(connected.connected).toBe(true);
    expect(connected.servers.find((server) => server.key === 'a')?.state).toBe('ready');
  });

  it('never redirects an unavailable owning server to another installation', () => {
    const { core } = harness([connection('b')]);
    const state = readPluginGuiHostState(core, scope());
    expect(state.current).toBe('a');
    expect(state.connected).toBe(false);
    expect(state.servers.map((server) => server.key)).toEqual(['b']);
    expect(state.route).toMatchObject({ kind: 'home', server: 'a' });
    expect(state.route.directory).toBeUndefined();
  });

  it('keeps the explicit directory and session routing for chat contexts', () => {
    const { core } = harness();
    const explicit = readPluginGuiHostState(core, scope({ directory: '/explicit' }));
    expect(explicit.route.directory).toBe('/explicit');

    const session = readPluginGuiHostState(core, scope({
      directory: '/repo-session',
      session: { id: 's1', directory: '/repo-session', title: 'Chat' },
    }));
    expect(session.routed).toMatchObject({ id: 's1', serverId: 'a', directory: '/repo-session' });
    expect(session.route).toMatchObject({ kind: 'session', server: 'a', sessionId: 's1', directory: '/repo-session' });
  });

  it('keeps application halves scoped to their own server and global route', () => {
    const { core } = harness();
    const state = readPluginGuiHostState(core, scope({ half: 'app' }));
    expect(state.servers.map((server) => server.key)).toEqual(['a']);
    expect(state.current).toBe('a');
    expect(state.routed).toBeNull();
    expect(state.route).toMatchObject({ kind: 'home', server: 'a', directory: '/repo-a' });
  });
});
