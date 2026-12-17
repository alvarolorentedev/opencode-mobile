// @vitest-environment happy-dom

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SessionArtifactsSheet } from '@/features/sessions/ui/session-artifacts-sheet';

const state = vi.hoisted(() => ({ connected: true, failure: undefined as string | undefined }));
const openURL = vi.hoisted(() => vi.fn(async () => undefined));
const artifact = {
  id: 'art_1',
  provider: 'external',
  title: 'Report',
  entry: 'index.html',
  url: 'https://files.example.net/report',
  time: { created: 1, updated: 2 },
};

vi.mock('@/features/connections/context', () => ({ useConnection: () => ({ settings: {} }) }));
vi.mock('@/features/sessions/state/use-session-artifacts', () => ({
  useSessionArtifacts: () => ({ artifacts: state.failure ? [] : [artifact], loading: false, failure: state.failure, connected: state.connected, serverName: 'Server', retry: () => undefined }),
  useArtifactContent: () => ({ content: { info: artifact, files: { 'index.html': '<h1>Report</h1>' } }, loading: false, failed: false }),
}));
vi.mock('@/shared/presentation/format', () => ({ formatRelativeTime: () => 'today' }));
vi.mock('@/shared/ui/theme/use-palette', () => ({ usePalette: () => ({ border: '#000', surfaceAlt: '#111', muted: '#888' }) }));
vi.mock('@/features/updates/index', async () => {
  const React = await import('react');
  return { UpdateBlockingSheet: ({ visible, children, testID }: any) => visible ? React.createElement('section', { 'data-testid': testID }, children) : null };
});
vi.mock('@/shared/ui/button', async () => {
  const React = await import('react');
  return { Button: ({ testID, onPress, children }: any) => React.createElement('button', { 'data-testid': testID, onClick: onPress }, children) };
});
vi.mock('@/shared/ui/text', async () => {
  const React = await import('react');
  return { Text: ({ children }: any) => React.createElement('span', null, children) };
});
vi.mock('@/shared/ui/icon', () => ({ Icon: () => null }));
vi.mock('@/shared/ui/spinner', () => ({ Spinner: () => null }));
vi.mock('@/shared/ui/cn', () => ({ cn: (...values: unknown[]) => values.filter(Boolean).join(' ') }));
vi.mock('react-native', () => ({
  View: 'div',
  ScrollView: 'div',
  Pressable: ({ testID, onPress, children }: any) => createElement('button', { 'data-testid': testID, onClick: onPress }, children),
  Linking: { openURL },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

function click(id: string) {
  const element = host.querySelector(`[data-testid="${id}"]`) as HTMLButtonElement | null;
  if (!element) throw new Error(`Missing ${id}`);
  act(() => element.click());
}

beforeEach(() => {
  state.connected = true;
  state.failure = undefined;
  openURL.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(createElement(SessionArtifactsSheet, { visible: true, sessionId: 'ses_1', onClose: () => undefined })));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('artifact external opening', () => {
  it('requires an explicit untrusted-link confirmation and passes no credentials', () => {
    click('session-artifact-row');
    click('session-artifact-open-external');

    expect(openURL).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="session-artifact-external-confirm"]')).not.toBeNull();

    click('session-artifact-open-external-confirm');
    expect(openURL).toHaveBeenCalledOnce();
    expect(openURL).toHaveBeenCalledWith('https://files.example.net/report');
  });
});

describe('artifact capability states', () => {
  it('explains an explicitly disabled capability with configuration guidance', () => {
    state.failure = 'disabled';
    act(() => root.render(createElement(SessionArtifactsSheet, { visible: true, sessionId: 'ses_1', onClose: () => undefined })));
    expect(host.textContent).toContain('chat:artifacts.disabledSummary');
    expect(host.textContent).toContain('chat:artifacts.configDocs');
  });

  it('shows reconnection when the server is disconnected', () => {
    state.connected = false;
    act(() => root.render(createElement(SessionArtifactsSheet, { visible: true, sessionId: 'ses_1', onClose: () => undefined })));
    expect(host.textContent).toContain('chat:artifacts.disconnected');
    expect(host.querySelector('[data-testid="session-artifact-row"]')).toBeNull();
  });
});
