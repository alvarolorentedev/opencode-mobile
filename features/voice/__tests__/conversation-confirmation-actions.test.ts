// @vitest-environment happy-dom

import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type { ConversationInputPhase } from '@/features/voice/model/types';
import { useConversationConfirmationActions } from '@/features/voice/state/conversation/use-conversation-confirmation-actions';
import { createWakePhraseSession } from '@/shared/platform/voice/wake-phrase';
import { deferred, settleReact } from '../../../tests/helpers/controlled-clock';
import { renderHook } from '../../../tests/helpers/render-hook';

function actionsHarness({ interactionPending = false, localWakeMode = false } = {}) {
  let phase: ConversationInputPhase = 'confirming';
  const options = {
    abortSpeechInput: vi.fn(),
    clearPendingConversationResult: vi.fn(),
    getConversationPhase: () => phase,
    localWakeModeActiveRef: { current: localWakeMode },
    rearmConversationListening: vi.fn(async () => undefined),
    setConversationFeedback: vi.fn(),
    setConversationFeedbackAction: vi.fn(),
    setConversationLatestHeardText: vi.fn(),
    setConversationPhase: (value: ConversationInputPhase | ((current: ConversationInputPhase) => ConversationInputPhase)) => {
      phase = typeof value === 'function' ? value(phase) : value;
    },
    startConversationCommandTimeout: vi.fn(),
    startLocalCommandRef: { current: vi.fn(async () => true) },
    startLocalWakeRef: { current: vi.fn(async () => true) },
    startSpeechInput: vi.fn(async () => true),
    stopLocalCommandRef: { current: vi.fn(async (): Promise<void> => undefined) },
    wakePhraseRequired: false,
    wakePhraseSessionRef: { current: createWakePhraseSession('hey code') },
  };
  const props = (pending: boolean) => ({ ...options, interactionPending: pending });
  const view = renderHook(useConversationConfirmationActions, props(interactionPending));

  return {
    ...options,
    phase: () => phase,
    stop: () => { phase = 'off'; },
    resume: () => { phase = 'listening'; },
    rerender: (pending: boolean) => view.rerender(props(pending)),
    retry: () => view.result.current.retryCommandCapture(),
  };
}

describe('conversation confirmation retry capture', () => {
  it.each(['system', 'local'] as const)('does not start %s capture while a request is pending', async (source) => {
    const view = actionsHarness({ interactionPending: true, localWakeMode: source === 'local' });

    await expect(view.retry()).resolves.toBe(false);

    if (source === 'local') expect(view.startLocalCommandRef.current).not.toHaveBeenCalled();
    else expect(view.startSpeechInput).not.toHaveBeenCalled();
    expect(view.setConversationLatestHeardText).not.toHaveBeenCalled();
    expect(view.abortSpeechInput).not.toHaveBeenCalled();
    expect(view.stopLocalCommandRef.current).not.toHaveBeenCalled();
  });

  it('aborts a local capture that starts as a request becomes pending', async () => {
    const view = actionsHarness({ localWakeMode: true });
    const start = deferred<boolean>();
    view.startLocalCommandRef.current.mockImplementation(() => start.promise);
    let result: Promise<boolean> | undefined;
    act(() => { result = view.retry(); });
    await settleReact();

    view.rerender(true);
    start.resolve(true);
    await settleReact();

    await expect(result).resolves.toBe(false);
    expect(view.stopLocalCommandRef.current).toHaveBeenCalledOnce();
    expect(view.phase()).toBe('armed');
  });

  it('aborts a system capture that starts as a request becomes pending', async () => {
    const view = actionsHarness();
    const start = deferred<boolean>();
    view.startSpeechInput.mockImplementation(() => start.promise);
    let result: Promise<boolean> | undefined;
    act(() => { result = view.retry(); });
    await settleReact();

    view.rerender(true);
    start.resolve(true);
    await settleReact();

    await expect(result).resolves.toBe(false);
    expect(view.abortSpeechInput).toHaveBeenCalledOnce();
    expect(view.phase()).toBe('armed');
  });

  it('preserves off when stop happens during local capture startup', async () => {
    const view = actionsHarness({ localWakeMode: true });
    const start = deferred<boolean>();
    view.startLocalCommandRef.current.mockImplementation(() => start.promise);
    let result: Promise<boolean> | undefined;
    act(() => { result = view.retry(); });
    await settleReact();

    view.stop();
    start.resolve(true);
    await settleReact();

    await expect(result).resolves.toBe(false);
    expect(view.stopLocalCommandRef.current).toHaveBeenCalledOnce();
    expect(view.phase()).toBe('off');
    expect(view.rearmConversationListening).not.toHaveBeenCalled();
  });

  it('preserves off when stop happens during system capture startup', async () => {
    const view = actionsHarness();
    const start = deferred<boolean>();
    view.startSpeechInput.mockImplementation(() => start.promise);
    let result: Promise<boolean> | undefined;
    act(() => { result = view.retry(); });
    await settleReact();

    view.stop();
    start.resolve(true);
    await settleReact();

    await expect(result).resolves.toBe(false);
    expect(view.abortSpeechInput).toHaveBeenCalledOnce();
    expect(view.phase()).toBe('off');
    expect(view.rearmConversationListening).not.toHaveBeenCalled();
  });

  it('preserves off when stop happens during local teardown', async () => {
    const view = actionsHarness({ localWakeMode: true });
    const start = deferred<boolean>();
    const teardown = deferred<void>();
    view.startLocalCommandRef.current.mockImplementation(() => start.promise);
    view.stopLocalCommandRef.current.mockImplementation(() => teardown.promise);
    let result: Promise<boolean> | undefined;
    act(() => { result = view.retry(); });
    await settleReact();

    view.rerender(true);
    start.resolve(true);
    await settleReact();
    expect(view.stopLocalCommandRef.current).toHaveBeenCalledOnce();

    view.stop();
    teardown.resolve();
    await settleReact();

    await expect(result).resolves.toBe(false);
    expect(view.phase()).toBe('off');
  });

  it('keeps resumed listening when a request settles during local teardown', async () => {
    const view = actionsHarness({ localWakeMode: true });
    const start = deferred<boolean>();
    const teardown = deferred<void>();
    view.startLocalCommandRef.current.mockImplementation(() => start.promise);
    view.stopLocalCommandRef.current.mockImplementation(() => teardown.promise);
    let result: Promise<boolean> | undefined;
    act(() => { result = view.retry(); });
    await settleReact();

    view.rerender(true);
    start.resolve(true);
    await settleReact();
    expect(view.stopLocalCommandRef.current).toHaveBeenCalledOnce();

    view.rerender(false);
    view.resume(); // settlement resumed no-wake listening
    teardown.resolve();
    await settleReact();

    await expect(result).resolves.toBe(false);
    // 'listening' is the gate that accepts the next supervision command.
    expect(view.phase()).toBe('listening');
  });
});
