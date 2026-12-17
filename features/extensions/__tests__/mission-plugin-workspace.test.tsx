// @vitest-environment happy-dom
import { act, createElement, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MissionPluginWorkspace } from '@/features/extensions/ui/mission-plugin-workspace';

const state = vi.hoisted(() => ({ plugins: [] as { id: string; label: string }[], resolved: false, navigate: vi.fn(), load: vi.fn() }));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' }, View: 'div', ScrollView: 'div',
  Pressable: ({ children, onPress, accessibilityLabel, accessibilityState }: any) => createElement('button', {
    onClick: onPress, 'aria-label': accessibilityLabel, 'aria-selected': accessibilityState?.selected,
  }, children),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('expo-router', () => ({ useRouter: () => ({ navigate: vi.fn() }) }));
vi.mock('@/runtime/workspace', () => ({ useWorkspaces: () => ({ navigate: state.navigate, connections: [{ id: 'server', name: 'Server' }] }) }));
vi.mock('@/features/extensions/context', () => ({ useExtensions: () => ({ extensions: { pluginGui: { plugins: state.plugins, resolved: state.resolved, retry: state.load } } }) }));
vi.mock('@/features/extensions/ui/plugin-gui-view', () => ({
  PluginGuiView: ({ pluginId }: { pluginId: string }) => createElement('div', null, `Panel ${pluginId}`),
}));
vi.mock('@/shared/ui/theme/use-palette', () => ({ usePalette: () => ({ tint: 'blue', background: 'black', text: 'white', border: 'gray' }) }));
vi.mock('@/shared/ui/button', () => ({
  Button: ({ children, onPress }: any) => createElement('button', { onClick: onPress }, children),
}));
vi.mock('@/shared/ui/text', () => ({ Text: ({ children }: any) => createElement('span', null, children) }));
vi.mock('@/shared/ui/spinner', () => ({ Spinner: () => null }));

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
function Workspace() {
  const [selected, setSelected] = useState<string>();
  return <MissionPluginWorkspace target={{ connectionId: 'server', projectPath: '/project' }}
    selectedPlugin={selected} onSelectPlugin={setSelected} showPluginContext={false}>Overview</MissionPluginWorkspace>;
}
function render() {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(<Workspace />));
}
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  state.plugins = [];
  state.resolved = false;
});

describe('mission plugin workspace', () => {
  it('shows the overview without a selector when no GUI is available', () => {
    render();
    expect(host.textContent).toBe('Overview');
    expect(host.querySelectorAll('button')).toHaveLength(0);
  });

  it('returns to overview when the server confirms the selected plugin was removed', () => {
    state.plugins = [{ id: 'one', label: 'One' }];
    render();
    act(() => (host.querySelectorAll('button')[1] as HTMLButtonElement).click());
    expect(host.textContent).toContain('Panel one');
    state.plugins = [];
    state.resolved = true;
    act(() => root.render(<Workspace />));
    expect(host.textContent).toBe('Overview');
    state.plugins = [{ id: 'one', label: 'One' }];
    act(() => root.render(<Workspace />));
    expect(host.querySelector('button[aria-label="chat:mission.overview"]')?.getAttribute('aria-selected')).toBe('true');
  });

  it('switches between discovered panels and the overview', () => {
    state.plugins = [{ id: 'one', label: 'One' }, { id: 'two', label: 'Two' }];
    render();
    const buttons = host.querySelectorAll('button');
    act(() => (buttons[2] as HTMLButtonElement).click());
    expect(buttons[2].getAttribute('aria-label')).toBe('Two');
    expect(buttons[2].getAttribute('aria-selected')).toBe('true');
    expect(host.textContent).toContain('Panel two');
    act(() => (buttons[0] as HTMLButtonElement).click());
    expect(host.textContent).toContain('Overview');
  });

  it('restores a selection after a temporary gap in discovery', () => {
    state.plugins = [{ id: 'one', label: 'One' }];
    render();
    act(() => host.querySelector<HTMLButtonElement>('button[aria-label="One"]')?.click());
    state.plugins = [];
    act(() => root.render(<Workspace />));
    expect(host.textContent).toBe('Overview');
    state.plugins = [{ id: 'one', label: 'One' }];
    act(() => root.render(<Workspace />));
    expect(host.textContent).toContain('Panel one');
  });
});
