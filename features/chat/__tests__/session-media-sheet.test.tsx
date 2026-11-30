// @vitest-environment happy-dom

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SessionMediaSheet } from '@/features/chat/ui/session-media-sheet';

const state = vi.hoisted(() => ({ items: [] as any[], loadOlder: vi.fn() }));
vi.mock('@/features/chat/model/session-media', () => ({
  collectSessionMedia: () => state.items,
  sessionMediaImages: (items: any[]) => items.filter((item) => item.kind === 'image'),
  groupSessionMediaByMonth: (items: any[]) => [{ key: 'month', label: 'November', items }],
  chunkSessionMedia: (items: any[]) => items.length ? [items] : [],
}));
vi.mock('@/features/sharing/index', () => ({ AttachmentPreview: () => null }));
vi.mock('@/shared/platform/attachments', () => ({ attachmentThumbnailUri: () => undefined }));
vi.mock('@/shared/presentation/format', () => ({ formatMessageTime: () => '10:30' }));
vi.mock('@/shared/ui/theme/use-palette', () => ({ usePalette: () => ({ border: '#000', surfaceAlt: '#111', muted: '#888' }) }));
vi.mock('@/features/updates/index', async () => {
  const React = await import('react');
  return { UpdateBlockingSheet: ({ visible, children, testID }: any) => visible ? React.createElement('section', { 'data-testid': testID }, children) : null };
});
vi.mock('@/shared/ui/button', async () => {
  const React = await import('react');
  return { Button: ({ testID, disabled, onPress, children }: any) => React.createElement('button', { 'data-testid': testID, disabled, onClick: onPress }, children) };
});
vi.mock('@/shared/ui/text', async () => {
  const React = await import('react');
  return { Text: ({ children }: any) => React.createElement('span', null, children) };
});
vi.mock('@/shared/ui/icon', () => ({ Icon: () => null }));
vi.mock('@/shared/ui/spinner', () => ({ Spinner: () => null }));
vi.mock('@/shared/ui/cn', () => ({ cn: (...values: unknown[]) => values.filter(Boolean).join(' ') }));
vi.mock('expo-image', () => ({ Image: () => null }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en', resolvedLanguage: 'en' } }) }));
vi.mock('react-native', async () => {
  const React = await import('react');
  return {
    View: 'div',
    Pressable: ({ testID, onPress, children }: any) => React.createElement('button', { 'data-testid': testID, onClick: onPress }, children),
    SectionList: ({ sections, renderSectionHeader, renderItem }: any) => React.createElement('div', null,
      sections.map((section: any) => React.createElement('div', { key: section.title }, renderSectionHeader({ section }), section.data.map((row: any, index: number) => React.createElement('div', { key: index }, renderItem({ item: row })))))),
  };
});

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

function render(hasOlder = true) {
  act(() => root.render(createElement(SessionMediaSheet, {
    visible: true,
    title: 'Media',
    messages: [],
    hasOlder,
    loadingOlder: false,
    onLoadOlder: state.loadOlder,
    onClose: () => undefined,
  })));
}

function click(id: string) {
  const element = host.querySelector(`[data-testid="${id}"]`) as HTMLButtonElement | null;
  if (!element) throw new Error(`Missing ${id}`);
  act(() => element.click());
}

beforeEach(() => {
  state.items = [];
  state.loadOlder.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('session media gallery', () => {
  it('shows filename, origin and timestamp visibly', () => {
    state.items = [{ id: 'media:1', kind: 'image', attachment: { uri: 'data:image/png;base64,AA==', filename: 'chart.png' }, role: 'user', createdAt: 1 }];
    render(false);

    expect(host.textContent).toContain('chart.png');
    expect(host.textContent).toContain('chat:sessionMedia.fromYou');
    expect(host.textContent).toContain('10:30');
  });

  it('stops after three consecutive history pages without new media and resets when media appears', () => {
    render();
    click('session-media-load-earlier');
    click('session-media-load-earlier');
    click('session-media-load-earlier');
    expect(state.loadOlder).toHaveBeenCalledTimes(3);
    expect((host.querySelector('[data-testid="session-media-load-earlier"]') as HTMLButtonElement).disabled).toBe(true);

    state.items = [{ id: 'media:1', kind: 'image', attachment: { uri: 'data:image/png;base64,AA==', filename: 'chart.png' }, role: 'user', createdAt: 1 }];
    render();
    expect((host.querySelector('[data-testid="session-media-load-earlier"]') as HTMLButtonElement).disabled).toBe(false);
  });
});
