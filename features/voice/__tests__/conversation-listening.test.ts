// @vitest-environment happy-dom

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createWakePhraseSession } from '@/shared/platform/voice/wake-phrase';
import { renderHook } from '../../../tests/helpers/render-hook';

vi.mock('react-native', async () => (await import('../../../tests/helpers/native-view-platform')).nativeViewPlatform({ platform: 'ios' }));
vi.mock('@/shared/platform/voice/permissions', () => ({ isVoicePermissionPromptActive: () => false }));
vi.mock('@/shared/platform/voice/working-sound', () => ({ stopWorkingSoundAsync: vi.fn(async () => undefined) }));
vi.mock('@/features/voice/state/use-conversation-keep-awake', () => ({ useConversationKeepAwake: () => undefined }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const { useConversationArming } = await import('@/features/voice/state/conversation/use-conversation-arming');
const { useConversationListeningEffects } = await import('@/features/voice/state/conversation/use-conversation-listening');

const startConversationListening = vi.fn(async () => true);
const restartTimeout = { current: undefined as ReturnType<typeof setTimeout> | undefined };
const phase = () => 'listening' as const;

function props(interactionPending: boolean) {
  return {
    conversationPhase: 'listening' as const,
    isConversationListening: false,
    isConversationListeningStarting: false,
    getConversationPhase: phase,
    conversationCancelRequestedRef: { current: false },
    conversationSubmittingRef: { current: false },
    conversationListeningRestartTimeoutRef: restartTimeout,
    interactionPending,
    localWakeModeRef: { current: false },
    readbackPhase: 'waiting' as const,
    shouldRestartConversation: () => true,
    startConversationListening,
    abortSpeechInput: vi.fn(),
    speechInputError: undefined,
    speechInputErrorAction: 'none' as const,
    speechInputErrorCode: undefined,
    speechInputStartFailed: false,
    stopConversationMode: vi.fn(async () => undefined),
    setConversationFeedback: vi.fn(),
    setConversationFeedbackAction: vi.fn(),
  };
}

function armingProps(pendingInteractionCount: number, startSpeechInput: () => Promise<boolean>, abortSpeechInput = vi.fn()) {
  return {
    abortSpeechInput,
    clearPendingConversationResult: vi.fn(),
    conversationCancelRequestedRef: { current: false },
    conversationListeningRestartTimeoutRef: restartTimeout,
    getConversationPhase: phase,
    conversationSessionId: 'session',
    conversationSubmittingRef: { current: false },
    conversationWakePhrase: 'hey code',
    pendingInteractionCount,
    localWakeModeActiveRef: { current: false },
    onSensorChange: vi.fn(),
    setConversationFeedback: vi.fn(),
    setConversationFeedbackAction: vi.fn(),
    setConversationLatestHeardText: vi.fn(),
    setConversationPhase: vi.fn(),
    setPendingConversationTurn: vi.fn(),
    setQueuedConversationPrompt: vi.fn(),
    startLocalCommandRef: { current: async () => false },
    startLocalWakeRef: { current: async () => false },
    startSpeechInput,
    stopLocalWakeRef: { current: async () => undefined },
    voiceWakeMode: 'phrase' as const,
    wakePhraseRequired: false,
    wakePhraseSessionRef: { current: createWakePhraseSession('hey code') },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  startConversationListening.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('conversation listening during pending interactions', () => {
  it.each(['confirming', 'submitting'] as const)('keeps conversation mode open for benign silence errors during %s', (phase) => {
    const stopConversationMode = vi.fn(async () => undefined);
    const view = renderHook(useConversationListeningEffects, {
      ...props(false),
      conversationPhase: phase,
      getConversationPhase: () => phase,
      speechInputError: 'No speech detected. Try again in a quieter spot.',
      speechInputErrorCode: 'no-speech',
      speechInputErrorAction: 'retry',
      stopConversationMode,
    });
    expect(stopConversationMode).not.toHaveBeenCalled();
    view.unmount();
  });
  it('keeps the recognizer stopped until the request settles', () => {
    const view = renderHook(useConversationListeningEffects, props(true));
    act(() => vi.advanceTimersByTime(1_000));
    expect(startConversationListening).not.toHaveBeenCalled();

    view.rerender(props(false));
    act(() => vi.advanceTimersByTime(1_000));
    expect(startConversationListening).toHaveBeenCalledOnce();
  });

  it('does not arm input while a pending interaction exists', async () => {
    const startSpeechInput = vi.fn(async () => true);
    const view = renderHook(useConversationArming, armingProps(1, startSpeechInput));
    await expect(view.result.current('session')).resolves.toBe(false);
    expect(startSpeechInput).not.toHaveBeenCalled();
  });

  it('aborts native capture but keeps the logical start when the request arrives', async () => {
    let resolveStart: (started: boolean) => void = () => undefined;
    const startSpeechInput = vi.fn(() => new Promise<boolean>((resolve) => { resolveStart = resolve; }));
    const abortSpeechInput = vi.fn();
    const view = renderHook(useConversationArming, armingProps(0, startSpeechInput, abortSpeechInput));

    const starting = view.result.current('session');
    await Promise.resolve();
    await Promise.resolve();
    expect(startSpeechInput).toHaveBeenCalledOnce();

    view.rerender(armingProps(1, startSpeechInput, abortSpeechInput));
    resolveStart(true);

    await expect(starting).resolves.toBe(true);
    expect(abortSpeechInput).toHaveBeenCalled();
  });
});
