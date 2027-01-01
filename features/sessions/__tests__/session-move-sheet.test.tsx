// @vitest-environment happy-dom

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SessionMoveSheet } from '@/features/sessions/ui/session-move-sheet';
import type { LibrarySession } from '@/features/sessions/model/workspace-library';

const captured = vi.hoisted(() => ({ sheet: undefined as any, directoryPicker: undefined as any }));

vi.mock('react-native', async () => (await import('../../../tests/helpers/native-view-platform')).nativeViewPlatform({ platform: 'android' }));
vi.mock('react-i18next', async (original) => ({
  ...await original<typeof import('react-i18next')>(),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@/features/updates/index', async () => {
  const React = await import('react');
  return {
    UpdateBlockingSheet: (props: any) => {
      captured.sheet = props;
      return props.visible ? React.createElement('section', { 'data-testid': props.testID }, props.children) : null;
    },
  };
});
vi.mock('@/features/projects/index', async () => {
  const React = await import('react');
  const projects = Array.from({ length: 12 }, (_, index) => ({
    id: `project-${index + 1}`, label: `project-${index + 1}`, path: `/proj/${index + 1}`,
  }));
  return {
    useWorkspaceProjects: () => ({
      groups: [{ id: 'connection', projects }],
      listDirectories: async () => [],
    }),
    ProjectOptions: ({ projects: rows, onSelect }: any) => React.createElement('div', { 'data-testid': 'project-options' },
      rows.map((project: any) => React.createElement('button', {
        key: project.path, 'data-testid': `select-${project.label}`, onClick: () => onSelect(project.path),
      }, project.label))),
    ProjectDirectoryPicker: (props: any) => {
      captured.directoryPicker = props;
      return React.createElement('div', { 'data-testid': 'directory-picker', 'data-scrollable': String(props.scrollable) });
    },
  };
});
vi.mock('@/shared/ui/button', async () => {
  const React = await import('react');
  return { Button: ({ testID, disabled, onPress, children }: any) => React.createElement('button', {
    'data-testid': testID, disabled, onClick: onPress,
  }, children) };
});
vi.mock('@/shared/ui/text', async () => {
  const React = await import('react');
  return { Text: ({ children }: any) => React.createElement('span', null, children) };
});
vi.mock('@/shared/ui/spinner', () => ({ Spinner: () => null }));
vi.mock('@/shared/ui/cn', () => ({ cn: (...values: unknown[]) => values.filter(Boolean).join(' ') }));

const row = {
  connectionId: 'connection', projectPath: '/proj/1', sessionId: 'ses_1',
  session: { id: 'ses_1', directory: '/proj/1', title: 'Chat' },
  status: { type: 'idle' }, serverName: 'Server', current: true, favorite: false, unread: false,
  contract: 'v2', archived: false,
} as LibrarySession;

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  captured.sheet = undefined;
  captured.directoryPicker = undefined;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('SessionMoveSheet', () => {
  it('scrolls the sheet as a whole and lets the inner directory picker render inline', () => {
    act(() => root.render(createElement(SessionMoveSheet, {
      visible: true, row, onClose: () => undefined, onMove: async () => ({ confirmed: true }),
    })));

    expect(captured.sheet.scrollable).toBe(true);
    expect(captured.directoryPicker.scrollable).toBe(false);
  });

  it('selects a known project and confirms the destination', async () => {
    const onMove = vi.fn(async () => ({ confirmed: true }));
    act(() => root.render(createElement(SessionMoveSheet, {
      visible: true, row, onClose: () => undefined, onMove,
    })));
    const option = host.querySelector('[data-testid="select-project-12"]') as HTMLButtonElement;
    const confirm = host.querySelector('[data-testid="session-move-confirm"]') as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);

    act(() => option.click());
    expect(host.textContent).toContain('/proj/12');
    expect(confirm.disabled).toBe(false);

    await act(async () => { confirm.click(); await Promise.resolve(); });
    expect(onMove).toHaveBeenCalledWith('/proj/12');
  });
});
