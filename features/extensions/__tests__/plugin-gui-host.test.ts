const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  rpc: vi.fn(),
  prefixFetch: vi.fn(),
  notify: vi.fn(async (_input: unknown) => true),
  clearNotifications: vi.fn(),
  openUrl: vi.fn(async () => undefined),
  setClipboard: vi.fn(async () => undefined),
  getClipboard: vi.fn(async () => 'clip'),
}));

vi.mock('react-native', () => ({ Platform: { OS: 'ios' }, Linking: { openURL: mocks.openUrl } }));
vi.mock('expo/fetch', () => ({ fetch: vi.fn() }));
vi.mock('expo-constants', () => ({ default: {} }));
vi.mock('@/shared/protocol/opencode/client', () => ({
  createPrefixFetch: (...args: unknown[]) => { mocks.prefixFetch(...args); return mocks.fetch; },
  getRequestHeaders: () => ({}),
  getServerBase: (url: string) => {
    const parsed = new URL(url);
    const pathPrefix = parsed.pathname.replace(/\/$/, '');
    return { valid: true, origin: parsed.origin, pathPrefix: pathPrefix === '/' ? '' : pathPrefix };
  },
}));
vi.mock('@/features/notifications/runtime', () => ({
  notifyPlugin: mocks.notify,
  clearPluginNotificationCallbacks: mocks.clearNotifications,
}));
vi.mock('expo-clipboard', () => ({
  setStringAsync: mocks.setClipboard,
  getStringAsync: mocks.getClipboard,
}));

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createPluginGuiHostRuntime } from '@/features/extensions/services/plugin-gui-host';
import { pluginGuiUi } from '@/features/extensions/services/plugin-gui-ui';
import type { PluginGuiHostScope, PluginGuiHostState } from '@/features/extensions/model/plugin-gui-host';
import { createAppStore } from '@/runtime/core/store';
import { defaultConnectionSettings } from '@/shared/protocol/opencode/client/types';
import { defaultChatPreferences } from '@/shared/preferences/opencode-preferences';
import type { AppCore } from '@/runtime/core';
import type { ConnectionRecord } from '@/shared/contracts/workspace';
import { pluginSessionOwnerKey, mergePluginSessionOwners } from '@/shared/contracts/plugin-session-owner';
import { getConnectionScope } from '@/shared/contracts/connection-scope';

function connection(id: string, serverUrl: string, extra?: Partial<ConnectionRecord>): ConnectionRecord {
  return {
    id, name: id.toUpperCase(), enabled: true, projects: ['/repo'],
    settings: { ...defaultConnectionSettings, serverUrl, username: 'u', password: 'secret', directory: '/repo' },
    preferences: {}, authRevision: 0, revision: 1, ...extra,
  };
}

function harness(scopeExtra?: Partial<PluginGuiHostScope>, connectionRecords?: ConnectionRecord[]) {
  const records = connectionRecords ?? [connection('a', 'https://a.test'), connection('b', 'https://b.test')];
  const store = createAppStore({ settings: { ...defaultConnectionSettings, serverUrl: 'https://a.test' }, chatPreferences: defaultChatPreferences, controlPlaneUrl: '' });
  store.getState().setRegistry({ connections: records, focus: { connectionId: records[0].id, projectPath: '/repo' }, ready: true });
  for (const entry of records) {
    store.getState().setCatalog(entry, {
      sessions: [{ id: `session-${entry.id}`, title: 'Chat', directory: '/repo', time: { created: 1, updated: 2 } }],
      statuses: { [`session-${entry.id}`]: { type: 'idle' } },
      refresh: async () => undefined,
      removeSession: () => undefined,
    });
  }
  const observers = new Map<string, Set<(event: unknown) => void>>();
  const removed = vi.fn();
  const rpcCalls: { connection: string; input: Record<string, unknown> }[] = [];
  const managers = new Map(records.map((entry) => [entry.id, {
    getCatalogClient: () => {
      const current = store.getState().registry.connections.find((record) => record.id === entry.id) ?? entry;
      return {
        api: { rpc: { call: (input: Record<string, unknown>, options?: unknown) => { rpcCalls.push({ connection: entry.id, input }); return mocks.rpc(input, options); } } },
        __opencode: { contract: 'v2', directory: current.settings.directory },
      };
    },
    getState: () => ({ contract: 'v2', connection: { status: 'connected' } }),
    events: {
      observe: (listener: (event: unknown) => void) => {
        const set = observers.get(entry.id) ?? new Set();
        set.add(listener);
        observers.set(entry.id, set);
        return () => { set.delete(listener); removed(); };
      },
    },
  }]));
  const openSessionInProject = vi.fn(async () => undefined);
  const core = {
    store,
    queryClient: { getQueryCache: () => ({ getAll: () => [] }) },
    connections: {
      get: (id: string) => managers.get(id),
      getLifecycle: (id: string) => managers.get(id)?.getState(),
      subscribeState: () => () => undefined,
    },
    commands: {
      connection: { openSessionInProject },
      workspace: { navigate: vi.fn(async () => undefined), activate: vi.fn(async () => undefined) },
    },
  } as unknown as AppCore;
  const scope: PluginGuiHostScope = {
    instanceId: `${scopeExtra?.connectionId ?? records[0].id}:demo`,
    pluginId: 'alpha',
    half: 'window',
    capabilities: ['server-rpc'],
    connectionId: records[0].id,
    connectionScope: getConnectionScope(records[0].settings),
    serverKey: records[0].id,
    directory: '/repo',
    locale: 'en',
    ...scopeExtra,
  };
  const state: PluginGuiHostState = {
    servers: records.map((entry, index) => ({
      key: entry.id, id: entry.id, name: entry.name, url: entry.settings.serverUrl, builtin: false,
      state: 'ready', isLocal: false, current: index === 0,
    })),
    current: records[0].id,
    sessions: records.flatMap((entry) => [{
      id: `session-${entry.id}`, serverId: entry.id, directory: '/repo', title: 'Chat', busy: false, version: 2, updated: 2,
    }]),
    routed: { id: `session-${records[0].id}`, serverId: records[0].id, directory: '/repo', title: 'Chat', busy: false, version: 2, updated: 2 },
    route: { kind: 'session', server: records[0].id, sessionId: `session-${records[0].id}`, directory: '/repo' },
    connected: true,
    visible: true,
    locale: 'en',
  };
  const events: { subscriptionId: string; event: unknown }[] = [];
  const callbacks: { handler: number; args: unknown[] }[] = [];
  const runtime = createPluginGuiHostRuntime({
    core, scope, getState: () => state,
    emitEvent: (subscriptionId, event) => events.push({ subscriptionId, event }),
    emitCallback: (handler, args) => callbacks.push({ handler, args }),
    openPanel: vi.fn(),
    openSettings: vi.fn(),
    focusChat: vi.fn(),
  });
  return { runtime, core, store, scope, state, events, callbacks, observers, removed, openSessionInProject, rpcCalls };
}

describe('Psychoscript host services', () => {
  beforeEach(() => {
    mocks.fetch.mockReset();
    mocks.rpc.mockReset();
    mocks.prefixFetch.mockReset();
    mocks.notify.mockReset().mockResolvedValue(true);
    mocks.clearNotifications.mockReset();
    pluginGuiUi.dispose();
  });

  it('keeps server contexts isolated and routes explicit directory and server options', async () => {
    mocks.fetch.mockImplementation(async () => ({ ok: true, status: 200, text: async () => '{"ok":true}' }));
    const { runtime } = harness({ capabilities: ['server-rpc', 'server-write'] });
    const response = await runtime.handleCall('server-request', {
      method: 'GET', path: '/api/project?archived=true', options: { server: 'b', directory: '/repo/b', timeout: 5 },
    });
    expect(response).toMatchObject({ ok: true, status: 200, json: { ok: true } });
    const [url, init] = mocks.fetch.mock.calls[0] as [string, { method: string; headers: Record<string, string>; signal: AbortSignal }];
    const parsed = new URL(url);
    expect(parsed.origin).toBe('https://b.test');
    expect(parsed.pathname).toBe('/api/project');
    expect(parsed.searchParams.get('archived')).toBe('true');
    expect(parsed.searchParams.get('location[directory]')).toBe('/repo/b');
    expect(init.method).toBe('GET');
    expect(init.headers.authorization).toBeUndefined();
    expect(init.signal).toBeInstanceOf(AbortSignal);

    const app = harness({ half: 'app', connectionId: 'a', serverKey: 'a', session: undefined });
    await expect(app.runtime.handleCall('server-request', { method: 'GET', path: '/api/project', options: { server: 'b' } }))
      .rejects.toThrow('own server context');
    const limited = harness({ capabilities: ['server-rpc'] });
    await expect(limited.runtime.handleCall('server-request', { method: 'POST', path: '/api/x' }))
      .rejects.toThrow('server-write');
  });

  it('re-resolves the authorized connection and keeps Desktop Tunnel prefixes', async () => {
    mocks.fetch.mockImplementation(async () => ({ ok: true, status: 200, text: async () => '{"ok":true}' }));
    mocks.rpc.mockResolvedValue({ output: true });
    const tunnel = connection('a', 'https://tunnel.test/connect/machine-1');
    const { runtime, store, rpcCalls } = harness(undefined, [tunnel]);
    await runtime.handleCall('server-request', { method: 'GET', path: '/api/project' });
    expect(mocks.prefixFetch).toHaveBeenLastCalledWith('https://tunnel.test', '/connect/machine-1', expect.anything());

    const updated = store.getState().registry.connections.map((entry) => entry.id === 'a'
      ? { ...entry, authRevision: 1, revision: 2, settings: { ...entry.settings, serverUrl: 'https://a2.test' } }
      : entry);
    store.getState().setRegistry({ connections: updated });
    await runtime.handleCall('server-rpc', { rpcId: 'alpha', method: 'inspect', options: { directory: '/next' } });
    expect(rpcCalls.at(-1)?.connection).toBe('a');
    expect(rpcCalls.at(-1)?.input.location).toEqual({ directory: '/next' });
    await runtime.handleCall('server-request', { method: 'GET', path: '/api/project' });
    expect(new URL(mocks.fetch.mock.calls.at(-1)?.[0] as string).origin).toBe('https://a2.test');
  });

  it('sends RPC arguments through the scoped SDK client with the documented envelope', async () => {
    mocks.rpc.mockResolvedValue({ output: { runID: 'r1' } });
    const { runtime, rpcCalls } = harness({ capabilities: ['server-rpc'] });
    await expect(runtime.handleCall('server-rpc', { rpcId: 'other', method: 'get', input: {} })).rejects.toThrow('cannot call');
    const result = await runtime.handleCall('server-rpc', {
      rpcId: 'alpha', method: 'inspectProject', input: { id: 'p' }, options: { directory: '/repo' },
    });
    expect(result).toEqual({
      ok: true, status: 200,
      json: { output: { runID: 'r1' } },
      text: '{"output":{"runID":"r1"}}',
    });
    expect(rpcCalls[0].input).toEqual({
      rpcID: 'alpha', method: 'inspectProject', input: { id: 'p' }, location: { directory: '/repo' },
    });
    await runtime.handleCall('server-rpc', { rpcId: 'alpha', method: 'empty', input: {} });
    expect(rpcCalls[1].input.input).toEqual({});
    await runtime.handleCall('server-rpc', { rpcId: 'alpha', method: 'none' });
    expect(rpcCalls[2].input.input).toBeUndefined();
  });

  it('preserves structured RPC errors and separates transport failures', async () => {
    mocks.rpc.mockRejectedValueOnce(Object.assign(new Error('OpenCode request failed (400): bad input'), {
      status: 400, cause: { error: 'bad input' },
    }));
    const { runtime } = harness({ capabilities: ['server-rpc'] });
    await expect(runtime.handleCall('server-rpc', { rpcId: 'alpha', method: 'inspect', input: { id: 1 } }))
      .resolves.toEqual({ ok: false, status: 400, json: { error: 'bad input' }, text: '{"error":"bad input"}', error: 'bad input' });
    mocks.rpc.mockRejectedValueOnce(new TypeError('Network request failed'));
    await expect(runtime.handleCall('server-rpc', { rpcId: 'alpha', method: 'inspect', input: {} }))
      .resolves.toMatchObject({ ok: false, status: 0, error: 'Network request failed' });
  });

  it('keeps RPC identity canonical across local, explicit and unknown servers', async () => {
    mocks.rpc.mockResolvedValue({});
    const { runtime, state, rpcCalls } = harness({ capabilities: ['server-rpc'] });
    // `local` follows the owning connection even when another server is current.
    state.current = 'b';
    await runtime.handleCall('server-rpc', { rpcId: 'alpha', method: 'local', options: { server: 'local' } });
    expect(rpcCalls.at(-1)?.connection).toBe('a');
    await runtime.handleCall('server-rpc', { rpcId: 'alpha', method: 'other', options: { server: 'b' } });
    expect(rpcCalls.at(-1)?.connection).toBe('b');
    await expect(runtime.handleCall('server-rpc', { rpcId: 'alpha', method: 'missing', options: { server: 'missing' } }))
      .rejects.toThrow('not configured');
    const app = harness({ half: 'app', connectionId: 'a', serverKey: 'a', session: undefined });
    await expect(app.runtime.handleCall('server-rpc', { rpcId: 'alpha', method: 'other', options: { server: 'b' } }))
      .rejects.toThrow('own server context');
  });

  it('times out an RPC request without losing its abort signal', async () => {
    vi.useFakeTimers();
    try {
      mocks.rpc.mockImplementation((_input: unknown, options: { signal: AbortSignal }) => new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })));
      }));
      const { runtime } = harness({ capabilities: ['server-rpc'] });
      const pending = runtime.handleCall('server-rpc', { rpcId: 'alpha', method: 'slow', options: { timeout: 1 } });
      await vi.advanceTimersByTimeAsync(1000);
      await expect(pending).resolves.toMatchObject({ ok: false, status: 0, error: 'The plugin RPC request timed out.' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('subscribes to server events with prefix/server filtering and disposes the observer', async () => {
    const { runtime, observers, removed, events } = harness({ capabilities: ['server-rpc'] });
    await runtime.handleCall('subscribe', {
      subscriptionId: 'sub-1', topic: 'server-event', params: { prefix: 'rpc.alpha.', options: { server: 'a' } },
    });
    const listeners = [...(observers.get('a') ?? [])];
    expect(listeners).toHaveLength(1);
    listeners[0]({ type: 'rpc.alpha.changed', data: { directory: '/repo' }, location: { directory: '/repo' } });
    listeners[0]({ type: 'session.updated', data: {}, location: { directory: '/repo' } });
    expect(events).toEqual([{
      subscriptionId: 'sub-1',
      event: { type: 'rpc.alpha.changed', data: { directory: '/repo' }, serverId: 'a', server: 'a', directory: '/repo' },
    }]);
    await runtime.dispose('disable');
    expect(removed).toHaveBeenCalledOnce();
    expect(events).toHaveLength(1);
  });

  it('isolates session owners by plugin and clears only the disposed plugin', async () => {
    const first = harness({ pluginId: 'alpha' });
    const second = createPluginGuiHostRuntime({
      core: first.core,
      scope: { ...first.scope, pluginId: 'beta', instanceId: 'beta' },
      getState: () => first.state,
      emitEvent: (subscriptionId, event) => first.events.push({ subscriptionId, event }),
      emitCallback: (handler, args) => first.callbacks.push({ handler, args }),
    });
    await first.runtime.handleCall('sessions-set-owner', { sessionId: 'session-a', spec: { badge: 'Alpha · working' } });
    await second.handleCall('sessions-set-owner', { sessionId: 'session-a', spec: { badge: 'Beta · blocked', hideFromList: true } });
    const owners = first.store.getState().pluginSessionOwners[pluginSessionOwnerKey('a', 'session-a')];
    expect(Object.keys(owners).sort()).toEqual(['alpha', 'beta']);
    expect(mergePluginSessionOwners(owners)).toEqual({ badges: ['Alpha · working', 'Beta · blocked'], hideFromList: true, icon: undefined });
    await first.runtime.dispose('disable');
    expect(Object.keys(first.store.getState().pluginSessionOwners[pluginSessionOwnerKey('a', 'session-a')])).toEqual(['beta']);
    await second.handleCall('sessions-set-owner', { sessionId: 'session-a', spec: null });
    expect(first.store.getState().pluginSessionOwners[pluginSessionOwnerKey('a', 'session-a')]).toBeUndefined();
    await second.dispose('disable');
  });

  it('maps notifications to plugin-scoped callbacks and hides server credentials', async () => {
    const { runtime, callbacks } = harness({ pluginId: 'alpha' });
    await runtime.handleCall('notification-notify', {
      id: 'blocked-1', title: 'Alpha', body: 'Needs attention', sessionId: 'session-a', server: 'a', sound: false, onClick: { __handler: 9 },
    });
    const input = (mocks.notify.mock.calls[0] as unknown[])[0] as Record<string, any>;
    expect(input).toMatchObject({
      pluginId: 'alpha', id: 'blocked-1', title: 'Alpha', body: 'Needs attention', sessionId: 'session-a',
      projectPath: '/repo', sound: false, connectionScope: getConnectionScope({ serverUrl: 'https://a.test', username: 'u' }),
    });
    expect(JSON.stringify(input)).not.toContain('secret');
    input.onClick();
    expect(callbacks).toEqual([{ handler: 9, args: [] }]);
    await runtime.dispose('disable');
    expect(mocks.clearNotifications).toHaveBeenCalledWith(getConnectionScope({ serverUrl: 'https://a.test', username: 'u' }), 'alpha');
  });

  it('renders dialogs and toasts through the shared mobile host UI', async () => {
    const { runtime, callbacks } = harness();
    const pending = runtime.handleCall('dialog', { kind: 'confirm', title: 'Delete job?', body: 'Permanent', destructive: true });
    const dialog = pluginGuiUi.snapshot().dialog!;
    expect(dialog.spec).toMatchObject({ kind: 'confirm', title: 'Delete job?', destructive: true });
    pluginGuiUi.resolveDialog(dialog.id, true);
    await expect(pending).resolves.toBe(true);

    await runtime.handleCall('toast-show', {
      id: 'toast-1',
      spec: { title: 'Alpha', description: 'Saved', variant: 'success', actions: [{ label: 'Retry', run: { __handler: 3 } }] },
    });
    const toast = pluginGuiUi.snapshot().toasts[0];
    expect(toast.spec).toMatchObject({ title: 'Alpha', description: 'Saved', variant: 'success' });
    toast.actions[0].onPress?.();
    expect(callbacks).toEqual([{ handler: 3, args: [] }]);
    await runtime.handleCall('toast-dismiss', { id: 'toast-1' });
    expect(pluginGuiUi.snapshot().toasts).toHaveLength(0);
  });

  it('validates external links and clipboard requests', async () => {
    const { runtime } = harness();
    await expect(runtime.handleCall('system-open-external', { url: 'javascript:alert(1)' })).rejects.toThrow('Unsupported');
    await runtime.handleCall('system-open-external', { url: 'https://example.test/pr/1' });
    expect(mocks.openUrl).toHaveBeenCalledWith('https://example.test/pr/1');
    await runtime.handleCall('system-copy-text', { text: 'hello' });
    expect(mocks.setClipboard).toHaveBeenCalledWith('hello');
    await expect(runtime.handleCall('system-clipboard-text', {})).rejects.toThrow('clipboard-read');
  });

  it('opens plugin panels through the generic navigation callback', async () => {
    const openPanel = vi.fn();
    const { runtime, core, events } = harness();
    const depsRuntime = createPluginGuiHostRuntime({
      core, scope: harness().scope, getState: () => harness().state,
      emitEvent: (subscriptionId, event) => events.push({ subscriptionId, event }),
      emitCallback: () => undefined,
      openPanel,
    });
    await depsRuntime.handleCall('layout-open-panel', { panelId: 'graph', options: { sessionId: 'session-a' } });
    expect(openPanel).toHaveBeenCalledWith({ pluginId: 'alpha', panelId: 'graph', connectionId: 'a', directory: '/repo', sessionId: 'session-a' });
    await expect(runtime.handleCall('unknown-service', {})).rejects.toThrow('does not support');
  });
});
