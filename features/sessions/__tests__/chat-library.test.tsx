// @vitest-environment happy-dom

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ChatLibrary } from '@/features/sessions/ui/chat-library';

const state = vi.hoisted(() => ({
  chatPreferences: { hideSubagentChats: false },
  updateChatPreferences: vi.fn(),
  onNewChat: vi.fn(),
  library: {
    sessions: [] as any[],
    archivedSessions: [{
      connectionId: 'c', projectPath: '/repo', sessionId: 'archived',
      session: { id: 'archived', title: 'Archived', directory: '/repo', time: { created: 1, updated: 1, archived: 2 } },
      status: { type: 'idle' }, serverName: 'Server', current: false, favorite: false, unread: false, contract: 'v2', archived: true,
    }],
    servers: [{ id: 'c', name: 'Server' }],
    canArchive: true,
    refresh: vi.fn(),
    manage: vi.fn(),
    move: vi.fn(),
    notificationPolicy: vi.fn(() => 'default'),
  },
}));

vi.mock('@/features/updates/index', async () => {
  const React = await import('react');
  return {
    UpdateBlockingSheet: ({ visible, children, testID }: any) => visible ? React.createElement('section', { 'data-testid': testID }, children) : null,
    UpdateBlockingWorkspaceSelect: () => null,
  };
});
vi.mock('@/shared/ui/cn', () => ({ cn: (...values: unknown[]) => values.filter(Boolean).join(' ') }));
vi.mock('@/shared/ui/spinner', () => ({ Spinner: () => null }));
vi.mock('@/shared/ui/text', async () => {
  const React = await import('react');
  return { Text: ({ children }: any) => React.createElement('span', null, children) };
});
vi.mock('@/shared/ui/text-field', async () => {
  const React = await import('react');
  return { TextField: (props: any) => React.createElement('input', { 'data-testid': props.testID }) };
});
vi.mock('@/shared/ui/button', async () => {
  const React = await import('react');
  return { Button: ({ children, onPress, testID, disabled }: any) => React.createElement('button', { 'data-testid': testID, disabled, onClick: onPress }, children) };
});
vi.mock('@/shared/ui/switch', async () => {
  const React = await import('react');
  return { Switch: ({ testID, checked, onCheckedChange }: any) => React.createElement('button', {
    'data-testid': testID, 'data-checked': String(checked), onClick: () => onCheckedChange(!checked),
  }) };
});
vi.mock('@shopify/flash-list', async () => {
  const React = await import('react');
  return { FlashList: ({ data, renderItem, ListEmptyComponent }: any) => React.createElement('div', null,
    data.length ? data.map((item: any) => renderItem({ item })) : ListEmptyComponent) };
});
vi.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null }));
vi.mock('@/shared/ui/icon', () => ({ Icon: () => null }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('react-native', async () => {
  const React = await import('react');
  return {
    Pressable: ({ children, onPress }: any) => React.createElement('button', { onClick: onPress }, children),
    View: 'div',
  };
});
vi.mock('@/shared/ui/swipe-row', async () => {
  const React = await import('react');
  return { SwipeRow: ({ children }: any) => React.createElement('div', null, children) };
});
vi.mock('@/features/sessions/ui/session-more-sheet', () => ({ SessionMoreSheet: () => null }));
vi.mock('@/features/sessions/ui/session-move-sheet', () => ({ SessionMoveSheet: () => null }));
vi.mock('@/features/projects/index', async () => {
  const React = await import('react');
  return {
    ProjectPicker: () => null,
    ProjectPickerButton: () => React.createElement('button'),
  };
});
vi.mock('@/shared/presentation/format', () => ({ formatRelativeTime: () => 'recently' }));
vi.mock('@/runtime/workspace', () => ({
  useWorkspacePreferences: () => ({ chatPreferences: state.chatPreferences, updateChatPreferences: state.updateChatPreferences }),
  useWorkspaces: () => ({ catalogs: {}, connections: [], focus: undefined, navigate: vi.fn() }),
}));
vi.mock('@/features/projects/context', () => ({ useProjects: () => ({ activeProject: undefined }) }));
vi.mock('@/features/sessions/state/use-library-operation', () => ({
  useLibraryOperation: () => ({ busy: undefined, error: undefined, setError: vi.fn(), reset: vi.fn(), run: vi.fn() }),
}));
vi.mock('@/features/sessions/state/use-workspace-library', () => ({ useWorkspaceLibrary: () => state.library }));
vi.mock('@/shared/ui/theme/use-palette', () => ({ usePalette: () => ({ muted: '#888', tint: '#00f', border: '#ccc', background: '#fff' }) }));

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

function render() {
  act(() => root.render(createElement(ChatLibrary, { visible: true, onClose: () => undefined, onNewChat: state.onNewChat })));
}

function filterChecked(id: string) {
  return host.querySelector(`[data-testid="${id}"]`)?.getAttribute('data-checked');
}

function toggle(id: string) {
  const button = host.querySelector(`[data-testid="${id}"]`) as HTMLButtonElement | null;
  if (!button) throw new Error(`Missing ${id}`);
  act(() => button.click());
}

beforeEach(() => {
  state.chatPreferences = { hideSubagentChats: false };
  state.updateChatPreferences.mockReset();
  state.updateChatPreferences.mockImplementation((next: Partial<typeof state.chatPreferences>) => {
    state.chatPreferences = { ...state.chatPreferences, ...next };
  });
  state.library.refresh.mockClear();
  state.onNewChat.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  render();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('chat library filters', () => {
  it('keeps archive and subagent toggles visible and independent in all combinations', () => {
    expect(filterChecked('chat-show-archived')).toBe('false');
    expect(filterChecked('chat-hide-subagents')).toBe('false');

    toggle('chat-hide-subagents');
    expect(state.updateChatPreferences).toHaveBeenLastCalledWith({ hideSubagentChats: true });
    render();
    expect(filterChecked('chat-show-archived')).toBe('false');
    expect(filterChecked('chat-hide-subagents')).toBe('true');

    toggle('chat-show-archived');
    expect(filterChecked('chat-show-archived')).toBe('true');
    expect(filterChecked('chat-hide-subagents')).toBe('true');

    toggle('chat-hide-subagents');
    expect(state.updateChatPreferences).toHaveBeenLastCalledWith({ hideSubagentChats: false });
    render();
    expect(filterChecked('chat-show-archived')).toBe('true');
    expect(filterChecked('chat-hide-subagents')).toBe('false');

    toggle('chat-show-archived');
    expect(filterChecked('chat-show-archived')).toBe('false');
    expect(filterChecked('chat-hide-subagents')).toBe('false');
  });
});

describe('chat library new chat', () => {
  it('starts a new chat from the footer button', () => {
    toggle('chat-library-new-chat');
    expect(state.onNewChat).toHaveBeenCalledOnce();
  });
});
