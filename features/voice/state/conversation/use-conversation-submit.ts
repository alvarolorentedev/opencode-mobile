import { useCallback, useEffect, useLayoutEffect, useRef, type Dispatch, type SetStateAction } from 'react';

import type { TranscriptEntry } from '@/shared/presentation/format';
import type { VoiceRecoveryAction } from '@/shared/platform/voice/speech-errors';
import type { ConversationInputPhase, ConversationReadbackPhase } from '@/features/voice/model/types';
import { applyConversationFeedback } from '@/features/voice/state/conversation/feedback';
import type { PromptAdmissionOutcome, SendPrompt } from '@/shared/contracts/prompt-actions';
import { i18n } from '@/shared/i18n/index';

// Sends one captured turn and immediately re-arms input. Readback is a separate
// state machine; it waits for the settled assistant reply independently.
export function useConversationSubmit({
  assistantReplyBaselineIdRef,
  conversationCancelRequestedRef,
  conversationInputPhase,
  conversationSessionId,
  pendingConversationTurn,
  speechLocale,
  conversationTurnSequence,
  latestAssistantRef,
  queuedConversationPrompt,
  queuedConversationTarget,
  sendPrompt: sendPromptAction,
  sendPromptWithOutcome,
  enqueueReadback,
  setConversationFeedback,
  setConversationFeedbackAction,
  setConversationPhase,
  setPendingConversationTurn,
  setQueuedConversationPrompt,
  setQueuedConversationTarget,
  setReadbackPhase,
  startConversationListening,
  stopConversationMode,
}: {
  assistantReplyBaselineIdRef: { current: string | undefined };
  conversationCancelRequestedRef: { current: boolean };
  conversationInputPhase: ConversationInputPhase;
  conversationSessionId?: string;
  pendingConversationTurn?: string;
  speechLocale?: string;
  conversationTurnSequence: number;
  latestAssistantRef: { current: (sessionId?: string) => TranscriptEntry | undefined };
  queuedConversationPrompt?: string;
  queuedConversationTarget?: { sessionId: string; title: string };
  sendPrompt: SendPrompt;
  sendPromptWithOutcome: (sessionId: string, prompt: string) => Promise<PromptAdmissionOutcome>;
  enqueueReadback: (text: string) => void;
  setConversationFeedback: Dispatch<SetStateAction<string | undefined>>;
  setConversationFeedbackAction: Dispatch<SetStateAction<VoiceRecoveryAction>>;
  setConversationPhase: Dispatch<SetStateAction<ConversationInputPhase>>;
  setPendingConversationTurn: Dispatch<SetStateAction<string | undefined>>;
  setQueuedConversationPrompt: Dispatch<SetStateAction<string | undefined>>;
  setQueuedConversationTarget: Dispatch<SetStateAction<{ sessionId: string; title: string } | undefined>>;
  setReadbackPhase: (phase: ConversationReadbackPhase) => void;
  startConversationListening: (sessionId?: string, options?: { preserveSession?: boolean }) => Promise<boolean | void>;
  stopConversationMode: () => Promise<void>;
}) {
  const sendPromptRef = useRef(sendPromptAction);
  useLayoutEffect(() => { sendPromptRef.current = sendPromptAction; }, [sendPromptAction]);
  const sendPrompt = useCallback<SendPrompt>((...args) => sendPromptRef.current(...args), []);
  const handledTurnRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (conversationInputPhase !== 'submitting' || !pendingConversationTurn || (!conversationSessionId && !queuedConversationTarget)) return;
    setQueuedConversationPrompt(pendingConversationTurn);
    setPendingConversationTurn(undefined);
  }, [conversationInputPhase, conversationSessionId, pendingConversationTurn, queuedConversationTarget, setPendingConversationTurn, setQueuedConversationPrompt]);

  useEffect(() => {
    const targetSessionId = queuedConversationTarget?.sessionId ?? conversationSessionId;
    if (conversationInputPhase !== 'submitting' || !queuedConversationPrompt || !targetSessionId) {
      return;
    }
    // Confirmation adds voice, touch and edit paths that can re-enter this
    // effect. One turn ID may only ever reach sendPrompt once.
    if (handledTurnRef.current === conversationTurnSequence) {
      return;
    }
    handledTurnRef.current = conversationTurnSequence;

    let cancelled = false;

    const submitPrompt = async () => {
      try {
        // Every accepted command supersedes the previous readback baseline.
        const delegated = Boolean(queuedConversationTarget);
        const readsConversationTarget = !delegated || targetSessionId === conversationSessionId;
        if (readsConversationTarget) {
          assistantReplyBaselineIdRef.current = latestAssistantRef.current(targetSessionId)?.id;
          setReadbackPhase('waiting');
        } else {
          setReadbackPhase('idle');
        }
        const outcome = delegated
          ? await sendPromptWithOutcome(targetSessionId, queuedConversationPrompt)
          : await sendPrompt(targetSessionId, queuedConversationPrompt).then((accepted) => accepted ? 'accepted' as const : 'not-submitted' as const);
        if (cancelled) {
          return;
        }

        if (conversationCancelRequestedRef.current) {
          setQueuedConversationPrompt(undefined);
          setQueuedConversationTarget(undefined);
          setPendingConversationTurn(undefined);
          return;
        }

        setQueuedConversationPrompt(undefined);
        setQueuedConversationTarget(undefined);
        setPendingConversationTurn(undefined);
        if (delegated) {
          const feedback = admissionFeedback(outcome, queuedConversationTarget?.title ?? '', speechLocale || i18n.language);
          setConversationFeedback(feedback);
          setConversationFeedbackAction('none');
          enqueueReadback(feedback);
          setReadbackPhase('waiting');
        }
        // Input and readback are independent. Re-arm the next turn immediately
        // so a steer or queued command can arrive while the assistant works.
        setConversationPhase('armed');
        void startConversationListening(conversationSessionId).catch(() => undefined);
      } catch (error) {
        if (cancelled) {
          return;
        }

        const message = error instanceof Error ? error.message : 'Voice conversation failed while sending your message.';
        setQueuedConversationPrompt(undefined);
        setQueuedConversationTarget(undefined);
        setPendingConversationTurn(undefined);
        applyConversationFeedback(setConversationFeedback, setConversationFeedbackAction, message);
        await stopConversationMode();
      }
    };

    void submitPrompt();

    return () => {
      cancelled = true;
    };
  }, [
    assistantReplyBaselineIdRef,
    conversationCancelRequestedRef,
    conversationInputPhase,
    conversationSessionId,
    speechLocale,
    conversationTurnSequence,
    latestAssistantRef,
    queuedConversationPrompt,
    queuedConversationTarget,
    sendPrompt,
    sendPromptWithOutcome,
    enqueueReadback,
    setConversationFeedback,
    setConversationFeedbackAction,
    setConversationPhase,
    setPendingConversationTurn,
    setQueuedConversationPrompt,
    setQueuedConversationTarget,
    setReadbackPhase,
    startConversationListening,
    stopConversationMode,
  ]);
}

function admissionFeedback(outcome: PromptAdmissionOutcome, session: string, locale: string) {
  const key = outcome === 'accepted' ? 'admissionAccepted'
    : outcome === 'queued' ? 'admissionQueued'
      : outcome === 'uncertain' ? 'admissionUncertain'
        : 'admissionFailed';
  const translate = i18n.getFixedT(locale, 'chat') as unknown as (key: string, options?: Record<string, unknown>) => string;
  return translate(`voiceSupervision.${key}`, { session });
}
