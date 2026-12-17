// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { canToggleConversationMode } from '@/features/chat/model/conversation-mode';
import { chatComposerProbe } from '../../../tests/helpers/chat-composer-probe';

const device = vi.hoisted(() => ({ platform: 'web' }));
vi.mock('react-native', async () => (await import('../../../tests/helpers/native-view-platform')).nativeViewPlatform(device));

type Element = { type: unknown; props: Record<string, any> };
function find(root: Element, id: string): Element | undefined {
  if (root?.props?.testID === id) return root;
  for (const child of [root?.props?.children].flat(Infinity)) {
    if (child && typeof child === 'object') {
      const match = find(child, id);
      if (match) return match;
    }
  }
}

describe('conversation mode and dictation', () => {
  it.each([
    ['connected', false, false, 'local', true],
    ['connected', false, false, 'phrase', false],
    ['connected', false, true, 'phrase', true],
    ['idle', true, false, 'local', true],
    ['idle', false, true, 'phrase', false],
  ])('keeps the header control available when appropriate', (status, active, speech, mode, expected) => {
    expect(canToggleConversationMode(status, active, speech, mode)).toBe(expected);
  });

  it('keeps dictation separate from conversation mode', () => {
    device.platform = 'android';
    const unavailable = chatComposerProbe();
    expect(find(unavailable.result.current, 'chat-secondary-button')?.props.disabled).toBe(true);
    const available = chatComposerProbe({ isSpeechInputAvailable: true });
    expect(find(available.result.current, 'chat-secondary-button')?.props.disabled).toBe(false);
    expect(find(available.result.current, 'chat-primary-button')).toBeUndefined();
  });

  it('retains the stop action during a running turn', () => {
    device.platform = 'android';
    const runtime = chatComposerProbe({ showSendAction: false });
    expect(find(runtime.result.current, 'chat-primary-button')?.props.disabled).toBe(false);
  });

  it('keeps quotes visible without enabling Send for a quote alone', () => {
    const quotes = [{ id: 'quote-1', text: 'Quoted reply' }];
    const runtime = chatComposerProbe({ quotes });
    expect(find(runtime.result.current, 'chat-primary-button')?.props.disabled).toBe(true);
    runtime.update({ quotes, draft: 'Explain this' });
    expect(find(runtime.result.current, 'chat-primary-button')?.props.disabled).toBe(false);
  });
});
