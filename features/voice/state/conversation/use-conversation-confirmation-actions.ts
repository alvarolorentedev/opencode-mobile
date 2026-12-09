import { useCallback, useLayoutEffect, useRef, type Dispatch, type SetStateAction } from 'react';

import type { VoiceRecoveryAction } from '@/shared/platform/voice/speech-errors';
import type { createWakePhraseSession } from '@/shared/platform/voice/wake-phrase';
import type { ConversationInputPhase } from '@/features/voice/model/types';
import { applyConversationFeedback } from '@/features/voice/state/conversation/feedback';

// Retry captures a command again without requiring the wake phrase. Re-arm
// returns to the normal wake state after cancel or timeout.
export function useConversationConfirmationActions({
  abortSpeechInput,
  clearPendingConversationResult,
  getConversationPhase,
  interactionPending,
  localWakeModeActiveRef,
  rearmConversationListening,
  setConversationFeedback,
  setConversationFeedbackAction,
  setConversationLatestHeardText,
  setConversationPhase,
  startConversationCommandTimeout,
  startLocalCommandRef,
  startLocalWakeRef,
  startSpeechInput,
  stopLocalCommandRef,
  wakePhraseRequired,
  wakePhraseSessionRef,
}: {
  abortSpeechInput: () => void;
  clearPendingConversationResult: () => void;
  getConversationPhase: () => ConversationInputPhase;
  interactionPending: boolean;
  localWakeModeActiveRef: { current: boolean };
  rearmConversationListening: () => Promise<boolean | void>;
  setConversationFeedback: Dispatch<SetStateAction<string | undefined>>;
  setConversationFeedbackAction: Dispatch<SetStateAction<VoiceRecoveryAction>>;
  setConversationLatestHeardText: Dispatch<SetStateAction<string | undefined>>;
  setConversationPhase: Dispatch<SetStateAction<ConversationInputPhase>>;
  startConversationCommandTimeout: () => void;
  startLocalCommandRef: { current: () => Promise<boolean> };
  startLocalWakeRef: { current: () => Promise<boolean> };
  startSpeechInput: (options?: { continuous?: boolean }) => Promise<boolean>;
  stopLocalCommandRef: { current: () => Promise<void> };
  wakePhraseRequired: boolean;
  wakePhraseSessionRef: { current: ReturnType<typeof createWakePhraseSession> };
}) {
  const interactionPendingRef = useRef(interactionPending);
  useLayoutEffect(() => { interactionPendingRef.current = interactionPending; }, [interactionPending]);
  const retryCommandCapture = useCallback(async () => {
    if (getConversationPhase() === 'off' || interactionPendingRef.current) {
      return false;
    }
    setConversationLatestHeardText(undefined);
    applyConversationFeedback(setConversationFeedback, setConversationFeedbackAction, undefined);
    if (localWakeModeActiveRef.current) {
      setConversationPhase('listening');
      const started = await startLocalCommandRef.current().catch(() => false);
      // Stop or background cleanup moved to off while capture started; discard
      // this capture instead of resurrecting the conversation.
      if (getConversationPhase() === 'off') {
        await stopLocalCommandRef.current().catch(() => undefined);
        return false;
      }
      // A request that arrived while capture started owns the microphone;
      // abort the fresh capture and stay paused until it settles.
      if (interactionPendingRef.current) {
        await stopLocalCommandRef.current().catch(() => undefined);
        // Stop/cleanup or a settlement that already resumed no-wake listening is
        // newer than this Retry; only a still-pending interaction may pause here.
        if (getConversationPhase() === 'off' || !interactionPendingRef.current) return false;
        setConversationPhase('armed');
        return false;
      }
      if (!started) {
        setConversationPhase('armed');
        applyConversationFeedback(
          setConversationFeedback,
          setConversationFeedbackAction,
          'Could not start on-device command capture. Try again.',
        );
        if (wakePhraseRequired) void startLocalWakeRef.current();
        else void rearmConversationListening();
        return false;
      }
      return true;
    }

    clearPendingConversationResult();
    wakePhraseSessionRef.current.reset();
    wakePhraseSessionRef.current.markMatched();
    setConversationPhase('listening');
    const started = await startSpeechInput({ continuous: true }).catch(() => false);
    // Stop or background cleanup moved to off while capture started; abort the
    // capture and leave the conversation off.
    if (getConversationPhase() === 'off') {
      abortSpeechInput();
      return false;
    }
    if (interactionPendingRef.current) {
      abortSpeechInput();
      setConversationPhase('armed');
      return false;
    }
    if (!started) {
      setConversationPhase('armed');
      applyConversationFeedback(
        setConversationFeedback,
        setConversationFeedbackAction,
        'Could not start command capture. Try again.',
      );
      void rearmConversationListening();
      return false;
    }
    if (wakePhraseRequired) {
      startConversationCommandTimeout();
    }
    return true;
  }, [
    abortSpeechInput,
    clearPendingConversationResult,
    getConversationPhase,
    localWakeModeActiveRef,
    rearmConversationListening,
    setConversationFeedback,
    setConversationFeedbackAction,
    setConversationLatestHeardText,
    setConversationPhase,
    startConversationCommandTimeout,
    startLocalCommandRef,
    startLocalWakeRef,
    startSpeechInput,
    stopLocalCommandRef,
    wakePhraseRequired,
    wakePhraseSessionRef,
  ]);

  const rearmConversation = useCallback(async () => {
    if (getConversationPhase() === 'off') {
      return;
    }
    setConversationLatestHeardText(undefined);
    applyConversationFeedback(setConversationFeedback, setConversationFeedbackAction, undefined);
    await rearmConversationListening();
  }, [
    getConversationPhase,
    rearmConversationListening,
    setConversationFeedback,
    setConversationFeedbackAction,
    setConversationLatestHeardText,
  ]);

  return { rearmConversation, retryCommandCapture };
}
