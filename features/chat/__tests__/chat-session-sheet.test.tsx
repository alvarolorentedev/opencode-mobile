// @vitest-environment happy-dom

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ChatSessionSheet } from '@/features/chat/ui/chat-session-sheet';

const state = vi.hoisted(() => ({ mediaMounts: 0, artifactMounts: 0, backgroundRunning: 0, exportSession: vi.fn(async () => true) }));

vi.mock('@/features/updates/index', async () => {
  const React = await import('react');
  return {
    UpdateBlockingSheet: ({ visible, children, testID, title, subtitle }: any) => visible
      ? React.createElement('section', { 'data-testid': testID, 'data-title': title, 'data-subtitle': subtitle }, children)
      : null,
  };
});
vi.mock('@/shared/ui/list-row', async () => {
  const React = await import('react');
  return { ListRow: ({ testID, title, left, right, onPress }: any) => React.createElement('button', {
    'data-testid': testID,
    'data-title': title,
    'data-left-icon': left?.({ color: 'muted' })?.props?.name,
    'data-right-icon': right?.({ color: 'muted' })?.props?.name,
    onClick: onPress,
  }, title, right?.({ color: 'muted' })) };
});
vi.mock('@/shared/ui/button', async () => {
  const React = await import('react');
  return { Button: ({ testID, disabled, onPress, children }: any) => React.createElement('button', { 'data-testid': testID, disabled, onClick: onPress }, children) };
});
vi.mock('@/shared/ui/switch', async () => {
  const React = await import('react');
  return { Switch: ({ testID, checked, onCheckedChange }: any) => React.createElement('button', { 'data-testid': testID, 'data-checked': String(checked), onClick: () => onCheckedChange(!checked) }) };
});
vi.mock('@/shared/ui/text', async () => {
  const React = await import('react');
  return { Text: ({ children }: any) => React.createElement('span', null, children) };
});
vi.mock('@/shared/ui/icon', async () => {
  const React = await import('react');
  return { Icon: ({ name }: any) => React.createElement('i', { 'data-icon': name }) };
});
vi.mock('@/shared/ui/spinner', () => ({ Spinner: () => null }));
vi.mock('@/shared/ui/cn', () => ({ cn: (...values: unknown[]) => values.filter(Boolean).join(' ') }));
vi.mock('react-native', () => ({ View: 'div' }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key === 'chat:cards.filesChanged' ? 'Files changed' : key }) }));
vi.mock('@/features/extensions/index', async () => {
  const React = await import('react');
  return { PluginGuiLauncher: () => React.createElement('div', { 'data-testid': 'plugin-gui-child' }) };
});
vi.mock('@/features/chat/ui/chat-workspace-context', () => ({ useChatWorkspaceLabel: () => ({ location: 'Server · Project · main' }) }));
vi.mock('@/features/chat/ui/session-usage-screen', () => ({ SessionUsageScreen: () => null }));
vi.mock('@/features/chat/model/session-media', () => ({ collectSessionMedia: () => [] }));
vi.mock('@/features/chat/ui/session-media-sheet', async () => {
  const React = await import('react');
  return { SessionMediaSheet: () => { state.mediaMounts += 1; return React.createElement('div', { 'data-testid': 'media-child' }); } };
});
vi.mock('@/features/extensions/index', () => ({ PluginGuiLauncher: () => null }));
vi.mock('@/features/sessions/index', async () => {
  const React = await import('react');
  return {
    useSessionExport: () => ({ error: undefined, exporting: false, exportSession: state.exportSession }),
    useChatBackgroundActions: () => ({ running: state.backgroundRunning, open: () => undefined }),
    SessionImportAction: () => null,
    SessionArtifactsSheet: () => { state.artifactMounts += 1; return React.createElement('div', { 'data-testid': 'artifact-child' }); },
  };
});

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

function props(identity = 'connection-a:project-a:session-a') {
  return {
    visible: true,
    sessionIdentity: identity,
    title: 'Chat',
    session: undefined,
    sessionId: 'session-a',
    canExport: true,
    canUseArtifacts: true,
    canImport: false,
    canReviewChanges: true,
    diffCount: 0,
    diffs: [],
    diffAdditions: 0,
    diffDeletions: 0,
    onOpenChanges: () => undefined,
    messages: [],
    hasOlder: false,
    loadingOlder: false,
    onLoadOlder: () => undefined,
    onClose: () => undefined,
  };
}

function render(value: ReturnType<typeof props>) {
  act(() => root.render(createElement(ChatSessionSheet, value)));
}

function testId(id: string) {
  const element = host.querySelector(`[data-testid="${id}"]`);
  if (!element) throw new Error(`Missing ${id}`);
  return element as HTMLButtonElement;
}

function click(id: string) {
  act(() => testId(id).click());
}

beforeEach(() => {
  state.mediaMounts = 0;
  state.artifactMounts = 0;
  state.backgroundRunning = 0;
  state.exportSession.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('chat session sheet lifecycle', () => {
  it('shows the actions sheet without repeating the chat title in the header', () => {
    render(props());

    expect(testId('chat-session-sheet').dataset.title).toBeUndefined();
    expect(testId('chat-session-sheet').dataset.subtitle).toBeUndefined();
  });

  it('localizes Files changed and gives every navigating action a trailing chevron', () => {
    state.backgroundRunning = 1;
    render(props());

    expect(testId('chat-session-files-changed').dataset.title).toBe('Files changed');
    for (const id of [
      'chat-session-files-changed',
      'chat-background-work-menu',
      'chat-session-media',
      'chat-session-artifacts',
      'chat-session-export',
    ]) {
      expect(testId(id).querySelector('[data-icon="chevron-right"]')).not.toBeNull();
    }
    expect(testId('chat-session-export').dataset.leftIcon).toBe('tray-arrow-up');
  });

  it('remounts media when connection, project or session identity changes', () => {
    render(props());
    click('chat-session-media');
    expect(state.mediaMounts).toBe(1);

    render(props('connection-a:project-a:session-b'));
    expect(state.mediaMounts).toBe(2);
  });

  it('remounts artifact inspection when identity changes', () => {
    render(props());
    click('chat-session-artifacts');
    expect(state.artifactMounts).toBe(1);

    render(props('connection-b:project-a:session-a'));
    expect(state.artifactMounts).toBe(2);
  });

  it('defaults to sanitized export and requires a second confirmation for unredacted output', () => {
    render(props());
    click('chat-session-export');
    expect(testId('session-export-redacted').dataset.checked).toBe('true');

    click('session-export-redacted');
    click('session-export-run');
    expect(state.exportSession).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="session-export-unredacted-confirm"]')).not.toBeNull();

    click('session-export-confirm-full');
    expect(state.exportSession).toHaveBeenCalledWith('session-a', 'Chat', false);
  });

  it('exports the sanitized default without a second confirmation', () => {
    render(props());
    click('chat-session-export');
    click('session-export-run');

    expect(state.exportSession).toHaveBeenCalledWith('session-a', 'Chat', true);
    expect(host.querySelector('[data-testid="session-export-unredacted-confirm"]')).toBeNull();
  });

  it('resets export choices and confirmation when the session identity changes', () => {
    render(props());
    click('chat-session-export');
    click('session-export-redacted');
    click('session-export-run');

    render(props('connection-a:project-a:session-b'));
    expect(testId('session-export-redacted').dataset.checked).toBe('true');
    expect(host.querySelector('[data-testid="session-export-unredacted-confirm"]')).toBeNull();
  });
});
