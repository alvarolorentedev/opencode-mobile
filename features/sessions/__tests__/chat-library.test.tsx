// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ChatLibrary } from '@/features/sessions/ui/chat-library';

const state = vi.hoisted(() => ({
  preferences: { hideSubagentChats: true }, update: vi.fn(), onNewChat: vi.fn(), dismiss: undefined as (() => void) | undefined,
  library: { sessions: [], archivedSessions: [], servers: [{ id: 'c', name: 'Server' }], canArchive: true,
    refresh: vi.fn(), manage: vi.fn(), move: vi.fn(), notificationPolicy: vi.fn(() => 'default') },
}));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/shared/ui/drawer-surface', () => ({ DrawerSurface: ({ visible, children }: { visible: boolean; children: ReactNode }) => visible ? children : null }));
vi.mock('@/shared/ui/portal', () => ({ useOverlayDismiss: (_visible: boolean, close: () => void) => { state.dismiss = close; } }));
vi.mock('@/features/updates/context', () => ({ useUpdateBlocker: vi.fn() }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock('react-native', () => ({
  View: 'div', ScrollView: 'div', Keyboard: { dismiss: vi.fn() },
  Pressable: ({ children, onPress }: any) => createElement('button', { onClick: onPress }, children),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
vi.mock('@shopify/flash-list', () => ({ FlashList: ({ ListEmptyComponent }: any) => ListEmptyComponent }));
vi.mock('@/shared/ui/button', () => ({ Button: ({ children, onPress, testID, disabled }: any) =>
  createElement('button', { 'data-testid': testID, onClick: onPress, disabled }, children) }));
vi.mock('@/shared/ui/switch', () => ({ Switch: ({ testID, checked, onCheckedChange }: any) =>
  createElement('button', { 'data-testid': testID, 'data-checked': String(checked), onClick: () => onCheckedChange(!checked) }) }));
vi.mock('@/shared/ui/list-row', () => ({ ListRow: ({ title, onPress, testID }: any) => createElement('button', { onClick: onPress, 'data-testid': testID }, title) }));
vi.mock('@/shared/presentation/format', () => ({ formatRelativeTime: () => 'recently' }));
vi.mock('@/shared/ui/input', () => ({ Input: () => null }));
vi.mock('@/shared/ui/icon', () => ({ Icon: () => null }));
vi.mock('@/shared/ui/text', () => ({ Text: ({ children }: any) => createElement('span', null, children) }));
vi.mock('@/shared/ui/theme/use-palette', () => ({ usePalette: () => ({ muted: '#888', tint: '#00f', border: '#ccc', background: '#fff' }) }));
vi.mock('@/features/projects/index', () => ({ useWorkspaceProjects: () => ({ groups: [] }) }));
vi.mock('@/runtime/workspace', () => ({
  useWorkspacePreferences: () => ({ chatPreferences: state.preferences, updateChatPreferences: state.update }),
  useWorkspaces: () => ({ catalogs: {}, connections: [{ id: 'c', name: 'Server' }], navigate: vi.fn() }),
}));
vi.mock('@/features/sessions/state/use-workspace-library', () => ({ useWorkspaceLibrary: () => state.library }));
vi.mock('@/features/sessions/state/use-plugin-session-owners', () => ({ usePluginSessionOwners: () => ({}) }));
vi.mock('@/features/sessions/ui/library-action-sheet', () => ({ LibraryActionSheet: () => null }));
vi.mock('@/features/sessions/ui/session-move-sheet', () => ({ SessionMoveSheet: () => null }));

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
function toggle(id: string) {
  const button = host.querySelector(`[data-testid="${id}"]`) as HTMLButtonElement | null;
  if (!button) throw new Error(`Missing ${id}`);
  act(() => button.click());
}
function checked(id: string) { return host.querySelector(`[data-testid="${id}"]`)?.getAttribute('data-checked'); }
beforeEach(() => {
  state.update.mockReset(); state.onNewChat.mockReset();
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  act(() => root.render(createElement(ChatLibrary, { visible: true, onClose: () => undefined, onNewChat: state.onNewChat })));
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('conversation drawer', () => {
  it('backs out of filter options without discarding staged choices', () => {
    toggle('chat-filters-button');
    toggle('chat-show-archived');
    toggle('chat-scope-server');
    act(() => state.dismiss?.());
    expect(checked('chat-show-archived')).toBe('true');
    act(() => state.dismiss?.());
    expect(checked('chat-show-archived')).toBeUndefined();
  });
  it('stages independent archive and subagent visibility until Apply', () => {
    toggle('chat-filters-button');
    expect(checked('chat-show-archived')).toBe('false');
    expect(checked('chat-show-subagents')).toBe('false');
    toggle('chat-show-subagents'); toggle('chat-show-archived');
    expect(checked('chat-show-archived')).toBe('true');
    expect(state.update).not.toHaveBeenCalled();
    toggle('chat-apply-filters');
    expect(state.update).toHaveBeenLastCalledWith({ hideSubagentChats: false });
    toggle('chat-filters-button');
    expect(checked('chat-show-archived')).toBe('true');
    expect(checked('chat-show-subagents')).toBe('true');
  });
  it('starts a new chat from the drawer', () => {
    toggle('chat-library-new-chat');
    expect(state.onNewChat).toHaveBeenCalledOnce();
  });
});
