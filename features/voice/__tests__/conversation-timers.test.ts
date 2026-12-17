// @vitest-environment happy-dom

import { act } from 'react';
import { expect, it, vi } from 'vitest';

import { createWakePhraseSession } from '@/shared/platform/voice/wake-phrase';
import { controlledClock } from '../../../tests/helpers/controlled-clock';
import { renderHook } from '../../../tests/helpers/render-hook';

const speechEvents = vi.hoisted(() => new Map<string, () => void>());
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
vi.mock('expo-speech-recognition', () => ({
  useSpeechRecognitionEvent: (event: string, handler: () => void) => {
    speechEvents.set(event, handler);
  },
}));

const { useConversationTimers } = await import('@/features/voice/state/conversation/use-conversation-timers');

it('gives a finalizing recognizer a longer grace period after speechend', async () => {
  const clock = controlledClock();
  const stopSpeechInput = vi.fn();
  const flushPendingConversationResultRef = { current: vi.fn() };
  const wakePhraseSession = createWakePhraseSession('hey code');
  wakePhraseSession.push('hey code open settings', false);
  const timers = renderHook(useConversationTimers, {
    abortSpeechInputRef: { current: vi.fn() },
    getConversationPhase: () => 'listening',
    flushPendingConversationResultRef,
    localWakeModeActiveRef: { current: false },
    setConversationFeedback: vi.fn(),
    setConversationFeedbackAction: vi.fn(),
    setConversationLatestHeardText: vi.fn(),
    setConversationPhase: vi.fn(),
    silenceTimeoutMs: 3000,
    startLocalWakeRef: { current: async () => false },
    stopSpeechInput,
    wakePhraseSessionRef: { current: wakePhraseSession },
  });
  await act(async () => { timers.result.current.scheduleSilence(); });
  expect(clock.countTimers(3000)).toBe(1);
  await clock.advance(2999);
  expect(stopSpeechInput).not.toHaveBeenCalled();

  await act(async () => { speechEvents.get('speechend')?.(); });
  expect(clock.countTimers(3000)).toBe(0);
  expect(clock.countTimers(6000)).toBe(1);
  await act(async () => { timers.result.current.clearResultTimeout(); });
  await act(async () => { timers.result.current.scheduleSilence(); });
  expect(clock.countTimers(3000)).toBe(0);
  expect(clock.countTimers(6000)).toBe(1);
  await clock.advance(3000);
  expect(stopSpeechInput).not.toHaveBeenCalled();
  await clock.advance(2999);
  expect(stopSpeechInput).not.toHaveBeenCalled();
  await clock.advance(1);
  expect(stopSpeechInput).toHaveBeenCalledOnce();
  expect(flushPendingConversationResultRef.current).toHaveBeenCalledOnce();
  timers.unmount();
});
