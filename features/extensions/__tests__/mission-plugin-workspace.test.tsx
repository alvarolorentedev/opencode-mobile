// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MissionPluginWorkspace } from '@/features/extensions/ui/mission-plugin-workspace';

const state = vi.hoisted(() => ({ plugins: [] as { id: string; label: string }[], navigate: vi.fn(), load: vi.fn() }));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' }, View: 'div', ScrollView: 'div' }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('expo-router', () => ({ useRouter: () => ({ navigate: vi.fn() }) }));
vi.mock('@/runtime/workspace', () => ({ useWorkspaces: () => ({ navigate: state.navigate, connections: [{ id: 'server', name: 'Server' }] }) }));
vi.mock('@/features/extensions/context', () => ({ useExtensions: () => ({ extensions: { pluginGui: { plugins: state.plugins, retry: state.load } } }) }));
vi.mock('@/features/extensions/ui/plugin-gui-view', () => ({
  PluginGuiView: ({ pluginId }: { pluginId: string }) => createElement('div', null, `Panel ${pluginId}`),
}));
vi.mock('@/shared/ui/button', () => ({
  Button: ({ children, onPress }: any) => createElement('button', { onClick: onPress }, children),
}));
vi.mock('@/shared/ui/text', () => ({ Text: ({ children }: any) => createElement('span', null, children) }));
vi.mock('@/shared/ui/spinner', () => ({ Spinner: () => null }));

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
function render() {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(<MissionPluginWorkspace target={{ connectionId: 'server', projectPath: '/project' }}>Overview</MissionPluginWorkspace>));
}
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  state.plugins = [];
});

describe('mission plugin workspace', () => {
  it('keeps the native overview without a tab strip when no GUI is available', () => {
    render();
    expect(host.textContent).toBe('Overview');
    expect(host.querySelectorAll('button')).toHaveLength(0);
  });

  it('switches between discovered panels and the overview', () => {
    state.plugins = [{ id: 'one', label: 'One' }, { id: 'two', label: 'Two' }];
    render();
    const buttons = host.querySelectorAll('button');
    act(() => (buttons[2] as HTMLButtonElement).click());
    expect(host.textContent).toContain('Panel two');
    expect(host.textContent).not.toContain('Overview');
    act(() => (buttons[0] as HTMLButtonElement).click());
    expect(host.textContent).toContain('Overview');
  });
});
