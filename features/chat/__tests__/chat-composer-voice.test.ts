// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { canToggleConversationMode } from '@/features/chat/model/conversation-mode';
import type { ModelOption } from '@/shared/contracts/model-options';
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

  it('keeps the compact empty row to attach, dictation and stop', () => {
    device.platform = 'android';
    const runtime = chatComposerProbe({ showSendAction: false });
    expect(find(runtime.result.current, 'chat-attach-button')).toBeDefined();
    expect(find(runtime.result.current, 'chat-secondary-button')).toBeDefined();
    expect(find(runtime.result.current, 'chat-primary-button')?.props.disabled).toBe(false);
    expect(find(runtime.result.current, 'chat-composer-approvals')).toBeUndefined();
    expect(find(runtime.result.current, 'chat-composer-agent')).toBeUndefined();
    expect(find(runtime.result.current, 'chat-composer-model')).toBeUndefined();
    runtime.update({ draft: 'Keep this draft' });
    expect(find(runtime.result.current, 'chat-composer-approvals')).toBeDefined();
    expect(find(runtime.result.current, 'chat-composer-agent')).toBeDefined();
  });

  it('opens agent and model pickers directly from the composer toolbar', () => {
    const model: ModelOption = {
      id: 'openai/gpt-4.1-mini', label: 'GPT-4.1 mini', providerID: 'openai', providerLabel: 'OpenAI',
      modelID: 'gpt-4.1-mini', variants: [], supportsReasoning: false, supportsAttachments: false,
      inputModalities: ['text'], supportsToolCalls: true,
    };
    const runtime = chatComposerProbe({ draft: 'Keep this draft', selectedModelId: model.id, visibleModels: [model] });
    act(() => find(runtime.result.current, 'chat-composer-agent')!.props.onPress());
    expect(find(runtime.result.current, 'chat-composer-agent')!.props.accessibilityState.expanded).toBe(true);
    act(() => find(runtime.result.current, 'chat-composer-model')!.props.onPress());
    expect(find(runtime.result.current, 'chat-composer-agent')!.props.accessibilityState.expanded).toBe(false);
    expect(find(runtime.result.current, 'chat-composer-model')!.props.accessibilityState.expanded).toBe(true);
  });

  it('keeps quotes visible without enabling Send for a quote alone', () => {
    const quotes = [{ id: 'quote-1', text: 'Quoted reply' }];
    const runtime = chatComposerProbe({ quotes });
    expect(find(runtime.result.current, 'chat-primary-button')?.props.disabled).toBe(true);
    runtime.update({ quotes, draft: 'Explain this' });
    expect(find(runtime.result.current, 'chat-primary-button')?.props.disabled).toBe(false);
  });

  it('passes the current policy to the approvals sheet without writing on open or close', () => {
    const onChangeApprovalMode = vi.fn(async () => {});
    const { result } = chatComposerProbe({ onChangeApprovalMode, approvalMode: 'auto', draft: 'Keep this draft' });
    const trigger = () => find(result.current, 'chat-composer-approvals')!;
    const sheet = () => find(result.current, 'chat-composer-approvals-sheet')!;
    expect(trigger().props.accessibilityLabel).toBe('chat:composer.approvals: chat:composer.autoApproveEnabled');
    expect(sheet()).toBeUndefined();
    act(() => trigger().props.onPress());
    expect(sheet().props.mode).toBe('auto');
    expect(sheet().props.onChangeMode).toBe(onChangeApprovalMode);
    act(() => sheet().props.onClose());
    expect(onChangeApprovalMode).not.toHaveBeenCalled();
    expect(sheet()).toBeUndefined();
  });

  it('shows the effective approval mode icon in the toolbar', () => {
    const iconName = (mode: 'manual' | 'auto' | 'unattended') => {
      const runtime = chatComposerProbe({ approvalMode: mode, draft: 'Keep this draft' });
      const icon = find(runtime.result.current, 'chat-composer-approvals-icon');
      return icon?.props.name;
    };
    expect(iconName('manual')).toBe('shield-outline');
    expect(iconName('auto')).toBe('alert-outline');
    expect(iconName('unattended')).toBe('lightning-bolt-outline');
  });

  it('omits the Approvals trigger and sheet without the server capability', () => {
    const { result } = chatComposerProbe({ autoApproveAvailable: false });
    expect(find(result.current, 'chat-composer-approvals')).toBeUndefined();
    expect(find(result.current, 'chat-composer-approvals-sheet')).toBeUndefined();
  });
});
