// @vitest-environment happy-dom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import PluginGuiDom from '@/features/extensions/ui/plugin-gui-dom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const host = vi.hoisted(() => ({
  created: [] as any[],
  create: vi.fn((input: any) => {
    const runtime = {
      title: input.label,
      panels: [],
      selectPanel: vi.fn(),
      pushState: vi.fn(),
      pushEvents: vi.fn(),
      dispose: vi.fn(),
      input,
    };
    host.created.push(runtime);
    return runtime;
  }),
}));

vi.mock('@/features/extensions/ui/plugin-gui-runtime', () => ({
  createPluginHost: (input: any) => host.create(input),
}));

const bundle = (revision = 'r1') => ({
  pluginId: 'alpha',
  revision,
  options: { compact: true },
  manifest: {
    id: 'alpha', name: 'Alpha', version: '1.0.0', contract: '1.22', entry: 'init.ts',
    capabilities: ['server-rpc'], os: [], channels: [], stores: [],
  },
  files: [{ path: 'plugin.toml', content: 'id = "alpha"\n' }, { path: 'init.ts', content: '' }],
});

const theme = { mode: 'light' as const, background: '#fff', foreground: '#000', border: '#ccc', tint: '#00f', surface: '#eee' };

function props(overrides: Record<string, unknown> = {}) {
  return {
    bundle: bundle(),
    instanceId: 'alpha:r1',
    pluginId: 'alpha',
    label: 'Alpha',
    session: { id: 's1', directory: '/repo', title: 'Chat' },
    server: { id: 'server-a', name: 'Server', url: 'https://a.test', builtin: false },
    theme,
    locale: 'en',
    appVersion: '1.0.0',
    hostState: { visible: true },
    hostEvents: [],
    panelId: 'main',
    onPanels: vi.fn(async () => undefined),
    onError: vi.fn(async () => undefined),
    onEmpty: vi.fn(async () => undefined),
    onClose: vi.fn(async () => undefined),
    onOpenSession: vi.fn(async () => undefined),
    onOpenExternal: vi.fn(async () => undefined),
    onRpc: vi.fn(async () => undefined),
    onSessionGet: vi.fn(async () => undefined),
    onRendered: vi.fn(),
    ...overrides,
  };
}

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  host.created.length = 0;
  host.create.mockClear();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

describe('PluginGuiDom runtime identity', () => {
  it('does not recreate the sandbox for host state, events, callbacks, object identity or title changes', () => {
    act(() => root.render(<PluginGuiDom {...props()} />));
    expect(host.create).toHaveBeenCalledTimes(1);
    const created = host.created[0];

    const firstBundle = bundle();
    const nextBundle = { ...firstBundle, files: [...firstBundle.files], options: { compact: true } };
    act(() => root.render(<PluginGuiDom {...props({
      bundle: nextBundle,
      session: { id: 's1', directory: '/repo', title: 'Renamed chat' },
      label: 'Renamed',
      locale: 'fr',
      theme: { ...theme },
      onRpc: vi.fn(async () => undefined),
      onError: vi.fn(async () => undefined),
      onHostCall: vi.fn(async () => null),
      hostState: { visible: true, locale: 'fr' },
      hostEvents: [{ seq: 1, instanceId: 'alpha:r1', callback: { handler: 1, args: [] } }],
    })} />));
    expect(host.create).toHaveBeenCalledTimes(1);
    expect(created.dispose).not.toHaveBeenCalled();
    expect(created.pushState).toHaveBeenCalledWith({ visible: true, locale: 'fr' });
    expect(created.pushEvents).toHaveBeenCalledWith([{ seq: 1, instanceId: 'alpha:r1', callback: { handler: 1, args: [] } }]);

    act(() => root.render(<PluginGuiDom {...props({ panelId: 'other' })} />));
    expect(host.create).toHaveBeenCalledTimes(1);
    expect(created.selectPanel).toHaveBeenCalledWith('other');

    act(() => root.render(<PluginGuiDom {...props({ bundle: bundle('r2') })} />));
    expect(host.create).toHaveBeenCalledTimes(2);
    expect(created.dispose).toHaveBeenCalledOnce();
  });

  it('disposes the sandbox and bridge resources on unmount', () => {
    act(() => root.render(<PluginGuiDom {...props()} />));
    const created = host.created[0];
    act(() => root.unmount());
    expect(created.dispose).toHaveBeenCalledOnce();
    root = createRoot(container);
  });
});
