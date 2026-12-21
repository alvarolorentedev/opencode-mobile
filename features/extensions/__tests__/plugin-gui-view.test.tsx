// @vitest-environment happy-dom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PluginGuiView } from '@/features/extensions/ui/plugin-gui-view';
import { PluginGuiError } from '@/features/extensions/model/plugin-gui';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const sandbox = vi.hoisted(() => ({
  read: vi.fn(),
  resolveRead: undefined as ((bundle: unknown) => void) | undefined,
  rejectRead: undefined as ((error: unknown) => void) | undefined,
  props: undefined as any,
  mounts: 0,
  unmounts: 0,
  hostInputs: [] as any[],
  bundle: (pluginId: string, revision = 'r1') => ({
    pluginId, revision, options: {},
    manifest: {
      id: pluginId, name: pluginId, version: '1.0.0', contract: '1.22', entry: 'init.ts',
      capabilities: ['server-rpc'], os: [], channels: [], stores: [],
    },
    files: [{ path: 'plugin.toml', content: `id = "${pluginId}"\n` }, { path: 'init.ts', content: '' }],
  }),
}));

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  View: ({ children }: any) => children ?? null,
  Linking: { openURL: vi.fn(async () => undefined) },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) => params?.message ? `${key}:${String(params.message)}` : key,
    i18n: { language: 'en' },
  }),
}));
vi.mock('expo-constants', () => ({ default: { expoConfig: { version: '9.9.9' } } }));
vi.mock('@/features/extensions/context', () => ({
  useExtensions: () => ({
    extensions: {
      pluginGui: {
        plugins: [{ id: 'alpha', label: 'Alpha' }, { id: 'beta', label: 'Beta' }],
        read: sandbox.read,
        rpc: vi.fn(),
        sessionGet: vi.fn(),
      },
    },
  }),
}));
vi.mock('@/features/connections/context', () => ({
  useConnection: () => ({ settings: { serverUrl: 'https://server.test', directory: '/repo' } }),
}));
vi.mock('@/runtime/workspace', () => ({
  useWorkspaces: () => ({ connections: [{ id: 'connection', name: 'Server', settings: {} }], focus: { connectionId: 'connection', projectPath: '/repo' } }),
}));
vi.mock('@/shared/contracts/connection-scope', () => ({ getConnectionScope: () => 'scope' }));
vi.mock('@/shared/ui/theme/appearance-context', () => ({ useAppearance: () => ({ scheme: 'light' }) }));
vi.mock('@/shared/ui/theme/use-palette', () => ({
  usePalette: () => ({ background: '#fff', text: '#000', border: '#ccc', tint: '#00f', surface: '#eee' }),
}));
vi.mock('@/shared/ui/select', () => ({
  Select: ({ children }: any) => children ?? null,
  SelectContent: ({ children }: any) => children ?? null,
  SelectGroup: ({ children }: any) => children ?? null,
  SelectItem: () => null,
  SelectTrigger: ({ children }: any) => children ?? null,
  SelectValue: () => null,
}));
vi.mock('@/shared/ui/button', () => ({
  Button: ({ children, onPress }: any) => <button onClick={onPress}>{children}</button>,
}));
vi.mock('@/shared/ui/spinner', () => ({ Spinner: () => <span>spinner</span> }));
vi.mock('@/shared/ui/text', () => ({ Text: ({ children }: any) => <span>{children}</span> }));
vi.mock('@/shared/ui/text-field', () => ({ FieldDescription: ({ children }: any) => <span>{children}</span> }));
vi.mock('@/features/extensions/state/use-plugin-gui-host', () => ({
  usePluginGuiWindowHost: (input: any) => {
    sandbox.hostInputs.push(input);
    return { instanceId: 'instance', state: {}, events: [], onHostCall: vi.fn() };
  },
}));
vi.mock('@/features/extensions/ui/plugin-gui-dom', async () => {
  const { useEffect: useDomEffect } = await import('react');
  function SandboxDom(props: any) {
    sandbox.props = props;
    useDomEffect(() => {
      sandbox.mounts += 1;
      return () => { sandbox.unmounts += 1; };
    }, []);
    return <div data-testid="plugin-dom" />;
  }
  return { default: SandboxDom };
});

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

function render(pluginId = 'alpha') {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(<PluginGuiView pluginId={pluginId} session={{ id: 'session', directory: '/repo' }} onClose={vi.fn()} onOpenSession={async () => undefined} />));
}

async function flush() {
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  sandbox.props = undefined;
  sandbox.mounts = 0;
  sandbox.unmounts = 0;
  sandbox.hostInputs = [];
  sandbox.resolveRead = undefined;
  sandbox.rejectRead = undefined;
  sandbox.read.mockReset();
  vi.useRealTimers();
});

beforeEach(() => {
  sandbox.read.mockImplementation(() => new Promise((resolve, reject) => {
    sandbox.resolveRead = resolve;
    sandbox.rejectRead = reject;
  }));
});

describe('PluginGuiView initialization lifecycle', () => {
  it('mounts the renderer while initializing and finishes when the first render arrives', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    render();
    await flush();
    expect(sandbox.mounts).toBe(0);

    sandbox.resolveRead?.(sandbox.bundle('alpha'));
    await flush();
    expect(sandbox.mounts).toBe(1);
    expect(host.querySelector('[data-testid="plugin-dom"]')).not.toBeNull();
    expect(host.textContent).toContain('settings:extensions.gui.loading');

    act(() => sandbox.props.onRendered());
    await flush();
    expect(host.textContent).not.toContain('settings:extensions.gui.loading');

    act(() => vi.advanceTimersByTime(20_000));
    await flush();
    expect(host.textContent).not.toContain('settings:extensions.gui.renderTimeout');
    expect(host.textContent).not.toContain('settings:extensions.gui.bootstrapTimeout');
    expect(sandbox.mounts).toBe(1);
  });

  it('reports the stage that timed out instead of replacing initialization errors', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    render();
    await flush();
    sandbox.resolveRead?.(sandbox.bundle('alpha'));
    await flush();

    act(() => vi.advanceTimersByTime(12_000));
    await flush();
    expect(host.textContent).toContain('settings:extensions.gui.bootstrapTimeout');
    expect(host.textContent).toContain('sandbox-bootstrap');
    expect(sandbox.unmounts).toBe(1);

    act(() => [...host.querySelectorAll('button')].find((button) => button.textContent?.includes('common:actions.retry'))?.click());
    await flush();
    expect(sandbox.read).toHaveBeenCalledTimes(2);
    sandbox.resolveRead?.(sandbox.bundle('alpha', 'r2'));
    await flush();
    expect(sandbox.mounts).toBe(2);

    act(() => sandbox.props.onStage('panel-registration'));
    await act(async () => { await sandbox.props.onPanels([{ id: 'main', title: 'Main' }]); });
    await flush();
    act(() => vi.advanceTimersByTime(12_000));
    await flush();
    expect(host.textContent).toContain('settings:extensions.gui.registrationTimeout');
  });

  it('retries with a fresh runtime and ignores stale callbacks from the previous attempt', async () => {
    render();
    await flush();
    sandbox.rejectRead?.(new Error('package unavailable'));
    await flush();
    expect(host.textContent).toContain('package unavailable');

    act(() => [...host.querySelectorAll('button')].find((button) => button.textContent?.includes('common:actions.retry'))?.click());
    await flush();
    sandbox.resolveRead?.(sandbox.bundle('alpha', 'r2'));
    await flush();
    expect(sandbox.mounts).toBe(1);
    const stale = sandbox.props;

    act(() => root.render(<PluginGuiView pluginId="beta" session={{ id: 'session', directory: '/repo' }} onClose={vi.fn()} onOpenSession={async () => undefined} />));
    await flush();
    expect(sandbox.unmounts).toBe(1);
    sandbox.resolveRead?.(sandbox.bundle('beta', 'r1'));
    await flush();
    expect(sandbox.mounts).toBe(2);
    expect(sandbox.props.pluginId).toBe('beta');

    act(() => stale.onRendered());
    await flush();
    expect(host.textContent).toContain('settings:extensions.gui.loading');
  });
});

describe('PluginGuiView cached refresh and failure preservation', () => {
  it('shows a cached panel immediately, revalidates without replacing the bundle, and keeps content on transient failures', async () => {
    let calls = 0;
    sandbox.read.mockImplementation((_id: string, _signal?: AbortSignal, options?: { preferCache?: boolean }) => {
      calls += 1;
      if (calls === 1) return Promise.resolve({ ...sandbox.bundle('alpha', 'r1'), cached: Boolean(options?.preferCache) });
      return new Promise((resolve, reject) => {
        sandbox.resolveRead = resolve;
        sandbox.rejectRead = reject;
      });
    });
    render();
    await flush();
    expect(sandbox.read).toHaveBeenNthCalledWith(1, 'alpha', expect.any(AbortSignal), { preferCache: true });
    await flush();
    expect(sandbox.mounts).toBe(1);
    act(() => sandbox.props.onRendered());
    await flush();
    expect(sandbox.props.bundle.cached).toBe(true);
    expect(host.textContent).toContain('spinner');

    sandbox.rejectRead?.(new Error('temporary offline'));
    await flush();
    expect(sandbox.mounts).toBe(1);
    expect(sandbox.unmounts).toBe(0);
    expect(host.querySelector('[data-testid="plugin-dom"]')).not.toBeNull();
    expect(host.textContent).not.toContain('settings:extensions.gui.failed');

    act(() => { void sandbox.props.onError(new PluginGuiError('rpc-connection-failed', 'temporary RPC failure')); });
    await flush();
    expect(sandbox.mounts).toBe(1);
    expect(host.querySelector('[data-testid="plugin-dom"]')).not.toBeNull();
    expect(host.textContent).not.toContain('settings:extensions.gui.failed');
  });

  it('replaces the cached bundle only when background validation finds a new revision', async () => {
    let calls = 0;
    sandbox.read.mockImplementation(() => {
      calls += 1;
      if (calls === 1) return Promise.resolve({ ...sandbox.bundle('alpha', 'r1'), cached: true });
      return new Promise((resolve) => { sandbox.resolveRead = resolve; });
    });
    render();
    for (let index = 0; index < 4; index += 1) await flush();
    act(() => sandbox.props.onRendered());
    await flush();
    const first = sandbox.props.bundle;
    sandbox.resolveRead?.(sandbox.bundle('alpha', 'r2'));
    await flush();
    expect(sandbox.props.bundle).not.toBe(first);
    expect(sandbox.props.bundle.revision).toBe('r2');
    expect(sandbox.mounts).toBe(1);
  });
});
