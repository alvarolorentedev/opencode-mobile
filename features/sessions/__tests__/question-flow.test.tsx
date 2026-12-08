// @vitest-environment happy-dom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { QuestionFlow } from '@/features/sessions/ui/approvals/question-flow';
import type { PendingQuestionRequest } from '@/shared/protocol/opencode/client';

vi.mock('@/shared/ui/cn', () => ({ cn: (...values: unknown[]) => values.filter(Boolean).join(' ') }));
vi.mock('@/shared/ui/portal', async () => {
  const React = await import('react');
  return { ModalSurface: ({ children }: any) => React.createElement('section', null, children) };
});
vi.mock('@/shared/ui/button', async () => {
  const React = await import('react');
  return { Button: ({ children, onPress, disabled }: any) => React.createElement('button', { disabled, onClick: onPress }, children) };
});
vi.mock('@/shared/ui/icon', () => ({ Icon: () => null }));
vi.mock('@/shared/ui/screen-header', async () => {
  const React = await import('react');
  return {
    ScreenHeader: ({ children }: any) => React.createElement('header', null, children),
    HeaderTitle: ({ title }: any) => React.createElement('h1', null, title),
  };
});
vi.mock('@/shared/ui/switch', async () => {
  const React = await import('react');
  return { Switch: ({ accessibilityLabel }: any) => React.createElement('button', { 'aria-label': accessibilityLabel }) };
});
vi.mock('@/shared/ui/text', async () => {
  const React = await import('react');
  return { Text: ({ children }: any) => React.createElement('span', null, children) };
});
vi.mock('@/shared/ui/text-field', async () => {
  const React = await import('react');
  return { TextField: ({ label }: any) => React.createElement('input', { 'aria-label': label }) };
});
vi.mock('@/shared/ui/spinner', () => ({ Spinner: () => null }));
vi.mock('@/shared/ui/theme/use-palette', () => ({ usePalette: () => ({ surface: '#fff', border: '#ccc' }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('react-native', async () => {
  const React = await import('react');
  return {
    KeyboardAvoidingView: ({ children }: any) => React.createElement('div', null, children),
    Linking: { openURL: vi.fn() },
    ScrollView: ({ children }: any) => React.createElement('div', null, children),
    View: ({ children }: any) => React.createElement('div', null, children),
  };
});
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));

const request: PendingQuestionRequest = {
  id: 'frm_test',
  sessionID: 'global',
  title: 'Confirmation',
  questions: [{ key: 'approve', header: 'Approve', question: 'Approve the operation?', options: [], type: 'boolean' }],
};

const onReply = vi.fn(async () => undefined);
const onReject = vi.fn(async () => undefined);

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

function render(next: PendingQuestionRequest) {
  act(() => root.render(<QuestionFlow request={next} visible onDismiss={() => undefined} onReply={onReply} onReject={onReject} />));
}

function button(label: string) {
  return [...host.querySelectorAll('button')].find((candidate) => candidate.textContent === label);
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  onReply.mockClear();
  onReject.mockClear();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('MCP confirmation preview', () => {
  it('explains a missing preview, blocks submission and keeps cancellation available', () => {
    render({ ...request, requiresMessage: true });
    expect(host.textContent).toContain('chat:cards.missingOperationPreview');
    expect(button('chat:cards.submitAnswer')?.disabled).toBe(true);
    expect(button('chat:cards.reject')?.disabled).toBe(false);
    act(() => button('chat:cards.reject')?.click());
    expect(onReject).toHaveBeenCalledOnce();
    expect(onReply).not.toHaveBeenCalled();
  });

  it('renders the preview and submits when it is present', () => {
    render({ ...request, requiresMessage: true, message: 'Preview: safe test operation' });
    expect(host.textContent).toContain('Preview: safe test operation');
    expect(host.textContent).not.toContain('chat:cards.missingOperationPreview');
    expect(button('chat:cards.submitAnswer')?.disabled).toBe(false);
    act(() => button('chat:cards.submitAnswer')?.click());
    expect(onReply).toHaveBeenCalledWith([['false']]);
  });

  it('leaves ordinary questions without a preview unchanged', () => {
    render(request);
    expect(host.textContent).not.toContain('chat:cards.missingOperationPreview');
    expect(button('chat:cards.submitAnswer')?.disabled).toBe(false);
  });

  it('keeps the question open with visible feedback when the reply fails', async () => {
    onReply.mockRejectedValueOnce(new Error('Answer failed'));
    render(request);
    await act(async () => {
      button('chat:cards.submitAnswer')?.click();
    });
    expect(host.textContent).toContain('Answer failed');
    expect(button('chat:cards.submitAnswer')?.disabled).toBe(false);
  });
});
