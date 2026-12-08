// @vitest-environment happy-dom

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderHook } from '../../../tests/helpers/render-hook';

vi.mock('react-native', async () => (await import('../../../tests/helpers/native-view-platform')).nativeViewPlatform({ platform: 'ios' }));
vi.mock('@/shared/platform/voice/permissions', () => ({ isVoicePermissionPromptActive: () => false }));
vi.mock('@/features/voice/state/use-conversation-keep-awake', () => ({ useConversationKeepAwake: () => undefined }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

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

beforeEach(() => {
  vi.useFakeTimers();
  startConversationListening.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('conversation listening during pending interactions', () => {
  it('keeps the recognizer stopped until the request settles', () => {
    const view = renderHook(useConversationListeningEffects, props(true));
    act(() => vi.advanceTimersByTime(1_000));
    expect(startConversationListening).not.toHaveBeenCalled();

    view.rerender(props(false));
    act(() => vi.advanceTimersByTime(1_000));
    expect(startConversationListening).toHaveBeenCalledOnce();
  });
});
