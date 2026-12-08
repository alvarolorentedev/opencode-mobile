// @vitest-environment happy-dom

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SessionImportAction } from '@/features/sessions/ui/session-import-action';

vi.mock('@/features/updates/index', () => ({ UpdateBlockingSheet: () => null }));
vi.mock('@/shared/ui/button', () => ({ Button: () => null }));
vi.mock('@/shared/ui/cn', () => ({ cn: (...values: unknown[]) => values.filter(Boolean).join(' ') }));
vi.mock('@/shared/ui/icon', async () => {
  const React = await import('react');
  return { Icon: ({ name }: any) => React.createElement('i', { 'data-icon': name }) };
});
vi.mock('@/shared/ui/list-row', async () => {
  const React = await import('react');
  return { ListRow: ({ testID, title, left, right }: any) => React.createElement('button', {
    'data-testid': testID,
    'data-title': title,
    'data-left-icon': left?.({ color: 'muted' })?.props?.name,
    'data-right-icon': right?.({ color: 'muted' })?.props?.name,
  }, title) };
});
vi.mock('@/shared/ui/spinner', () => ({ Spinner: () => null }));
vi.mock('@/shared/ui/text', () => ({ Text: () => null }));
vi.mock('react-native', () => ({ View: 'div' }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/features/sessions/context', () => ({ useCurrentSession: () => ({ openSession: vi.fn() }) }));
vi.mock('@/features/sessions/state/use-workspace-library', () => ({ useWorkspaceLibrary: () => ({ refresh: vi.fn() }) }));
vi.mock('@/features/sessions/state/use-session-import', () => ({
  useSessionImport: () => ({
    supported: true,
    busy: false,
    error: undefined,
    notice: undefined,
    candidate: undefined,
    chooseFile: vi.fn(),
  }),
}));

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(createElement(SessionImportAction, { visible: true, onCloseMenu: () => undefined })));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('session import action', () => {
  it('uses an incoming tray icon and a navigation chevron', () => {
    const row = host.querySelector('[data-testid="chat-session-import"]') as HTMLButtonElement | null;
    expect(row?.dataset.title).toBe('chat:sessionImport.action');
    expect(row?.dataset.leftIcon).toBe('tray-arrow-down');
    expect(row?.dataset.rightIcon).toBe('chevron-right');
  });
});
