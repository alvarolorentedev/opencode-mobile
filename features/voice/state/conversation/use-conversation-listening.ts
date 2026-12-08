import { useEffect, type Dispatch, type SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState } from 'react-native';

import { isVoicePermissionPromptActive } from '@/shared/platform/voice/permissions';
import type { VoiceRecoveryAction } from '@/shared/platform/voice/speech-errors';
import { CONVERSATION_KEEP_AWAKE_TAG, CONVERSATION_LISTENING_RESTART_MS, type ConversationInputPhase, type ConversationReadbackPhase } from '@/features/voice/model/types';
import { applyConversationFeedback } from '@/features/voice/state/conversation/feedback';
import { useConversationKeepAwake } from '@/features/voice/state/use-conversation-keep-awake';

export function useConversationListeningEffects({
  conversationPhase,
  isConversationListening,
  isConversationListeningStarting,
  getConversationPhase,
  conversationCancelRequestedRef,
  conversationSubmittingRef,
  conversationListeningRestartTimeoutRef,
  interactionPending,
  localWakeModeRef,
  readbackPhase,
  shouldRestartConversation,
  startConversationListening,
  abortSpeechInput,
  speechInputError,
  speechInputErrorAction,
  speechInputErrorCode,
  speechInputStartFailed,
  stopConversationMode,
  setConversationFeedback,
  setConversationFeedbackAction,
}: {
  conversationPhase: ConversationInputPhase;
  isConversationListening: boolean;
  isConversationListeningStarting: boolean;
  getConversationPhase: () => ConversationInputPhase;
  conversationCancelRequestedRef: { current: boolean };
  conversationSubmittingRef: { current: boolean };
  conversationListeningRestartTimeoutRef: { current: ReturnType<typeof setTimeout> | undefined };
  interactionPending: boolean;
  localWakeModeRef: { current: boolean };
  readbackPhase: ConversationReadbackPhase;
  shouldRestartConversation: () => boolean;
  startConversationListening: (sessionId?: string, options?: { preserveSession?: boolean }) => Promise<boolean | void>;
  abortSpeechInput: () => void;
  speechInputError?: string;
  speechInputErrorAction: VoiceRecoveryAction;
  speechInputErrorCode?: string;
  speechInputStartFailed: boolean;
  stopConversationMode: () => Promise<void>;
  setConversationFeedback: Dispatch<SetStateAction<string | undefined>>;
  setConversationFeedbackAction: Dispatch<SetStateAction<VoiceRecoveryAction>>;
}) {
  const { t } = useTranslation();
  useConversationKeepAwake(conversationPhase, CONVERSATION_KEEP_AWAKE_TAG);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background' && !isVoicePermissionPromptActive()) {
        if (getConversationPhase() === 'off') abortSpeechInput();
        else void stopConversationMode();
      }
    });
    return () => {
      subscription.remove();
      abortSpeechInput();
    };
  }, [abortSpeechInput, getConversationPhase, stopConversationMode]);

  useEffect(() => {
    // A pending permission/question pauses the microphone without changing the
    // logical phase. Do not let the restart timer reopen it behind the dialog.
    if (interactionPending) {
      if (conversationListeningRestartTimeoutRef.current) {
        clearTimeout(conversationListeningRestartTimeoutRef.current);
        conversationListeningRestartTimeoutRef.current = undefined;
      }
      return;
    }
    // Readback briefly owns the audio session. The logical input stays armed,
    // but the detector restarts only after speaking finishes.
    if (readbackPhase === 'speaking') {
      if (conversationListeningRestartTimeoutRef.current) {
        clearTimeout(conversationListeningRestartTimeoutRef.current);
        conversationListeningRestartTimeoutRef.current = undefined;
      }
      return;
    }
    // The local wake-word hook owns its capture lifecycle and re-arming. Do not
    // start the OS recognizer behind it.
    if (localWakeModeRef.current) {
      if (conversationListeningRestartTimeoutRef.current) {
        clearTimeout(conversationListeningRestartTimeoutRef.current);
        conversationListeningRestartTimeoutRef.current = undefined;
      }
      return;
    }
    if ((conversationPhase !== 'armed' && conversationPhase !== 'listening') || isConversationListening || isConversationListeningStarting) {
      if (conversationListeningRestartTimeoutRef.current) {
        clearTimeout(conversationListeningRestartTimeoutRef.current);
        conversationListeningRestartTimeoutRef.current = undefined;
      }
      return;
    }

    if (conversationCancelRequestedRef.current || conversationSubmittingRef.current) {
      return;
    }

    const preserveSession = true;
    conversationListeningRestartTimeoutRef.current = setTimeout(() => {
      conversationListeningRestartTimeoutRef.current = undefined;
      if (
        !shouldRestartConversation() ||
        conversationCancelRequestedRef.current ||
        conversationSubmittingRef.current
      ) {
        return;
      }
      void startConversationListening(undefined, { preserveSession });
    }, CONVERSATION_LISTENING_RESTART_MS);

    return () => {
      if (conversationListeningRestartTimeoutRef.current) {
        clearTimeout(conversationListeningRestartTimeoutRef.current);
        conversationListeningRestartTimeoutRef.current = undefined;
      }
    };
  }, [conversationCancelRequestedRef, conversationListeningRestartTimeoutRef, conversationPhase, getConversationPhase, conversationSubmittingRef, interactionPending, isConversationListening, isConversationListeningStarting, localWakeModeRef, readbackPhase, shouldRestartConversation, startConversationListening]);

  useEffect(() => {
    if (!speechInputError && !speechInputStartFailed) {
      return;
    }

    if (
      !speechInputStartFailed &&
      (getConversationPhase() === 'listening' || getConversationPhase() === 'armed') &&
      (speechInputErrorCode === 'client' || speechInputErrorCode === 'no-speech' || speechInputErrorCode === 'speech-timeout')
    ) {
      return;
    }

    applyConversationFeedback(
      setConversationFeedback,
      setConversationFeedbackAction,
      speechInputStartFailed ? t('common:voice.startFailed') : speechInputError,
      speechInputErrorAction,
    );
    if (getConversationPhase() !== 'off') {
      void stopConversationMode();
    }
  }, [getConversationPhase, setConversationFeedback, setConversationFeedbackAction, speechInputError, speechInputErrorAction, speechInputErrorCode, speechInputStartFailed, stopConversationMode, t]);
}
