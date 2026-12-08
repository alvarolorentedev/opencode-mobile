import { useCallback, type Dispatch, type SetStateAction } from 'react';

import type { ConversationInputPhase } from '@/features/voice/model/types';
import { parseVoiceSupervisionCommand, type VoiceSupervisionCommand, type VoiceSupervisionResult, type VoiceSupervisionTemplates, type VoiceSupervisionTranslate } from '@/features/voice/model/supervision-command';
import type { VoiceRecoveryAction } from '@/shared/platform/voice/speech-errors';
import { applyConversationFeedback } from '@/features/voice/state/conversation/feedback';
import { i18n } from '@/shared/i18n/index';

type Target = { sessionId: string; title: string };

export function useVoiceSupervisionCommand({
  conversationCancelRequestedRef,
  conversationSubmittingRef,
  conversationSessionId,
  speechLocale,
  confirmVoiceCommands,
  getConversationPhase,
  confirmation,
  runVoiceSupervision,
  setConversationFeedback,
  setConversationFeedbackAction,
  setConversationPhase,
  setConversationSessionId,
  setCurrentSessionId,
  startConversationListening,
  submitCommand,
  enqueueReadback,
}: {
  conversationCancelRequestedRef: { current: boolean };
  conversationSubmittingRef: { current: boolean };
  conversationSessionId?: string;
  speechLocale?: string;
  confirmVoiceCommands: boolean;
  getConversationPhase: () => ConversationInputPhase;
  confirmation: { begin: (text: string, source: 'system' | 'local', target?: Target) => boolean };
  runVoiceSupervision: (command: VoiceSupervisionCommand, voiceTargetSessionId: string | undefined, translate: VoiceSupervisionTranslate) => Promise<VoiceSupervisionResult>;
  setConversationFeedback: Dispatch<SetStateAction<string | undefined>>;
  setConversationFeedbackAction: Dispatch<SetStateAction<VoiceRecoveryAction>>;
  setConversationPhase: Dispatch<SetStateAction<ConversationInputPhase>>;
  setConversationSessionId: Dispatch<SetStateAction<string | undefined>>;
  setCurrentSessionId: Dispatch<SetStateAction<string | undefined>>;
  startConversationListening: (sessionId?: string) => Promise<boolean | void>;
  submitCommand: (text: string, target?: Target) => void;
  enqueueReadback: (text: string) => void;
}) {
  return useCallback((text: string, source: 'system' | 'local') => {
    const utterance = text.trim();
    if (!utterance || getConversationPhase() !== 'listening') return;
    const locale = speechLocale || i18n.language;
    const commandT = i18n.getFixedT(locale, 'chat') as unknown as VoiceSupervisionTranslate;
    const templates: VoiceSupervisionTemplates = {
      listActive: commandT('voiceSupervision.grammar.listActive'),
      whichWorking: commandT('voiceSupervision.grammar.whichWorking'),
      switchSession: commandT('voiceSupervision.grammar.switchSession'),
      delegate: commandT('voiceSupervision.grammar.delegate'),
      delegateSession: commandT('voiceSupervision.grammar.delegateSession'),
      readLatest: commandT('voiceSupervision.grammar.readLatest'),
      status: commandT('voiceSupervision.grammar.status'),
      returnToTarget: commandT('voiceSupervision.grammar.returnToTarget'),
    };
    const command = parseVoiceSupervisionCommand(utterance, templates);
    if (!command) {
      if (confirmVoiceCommands) {
        // A failed confirmation start must not silently submit the utterance.
        confirmation.begin(utterance, source);
      } else {
        submitCommand(utterance);
      }
      return;
    }

    setConversationPhase('submitting');
    conversationSubmittingRef.current = true;
    void (async () => {
      try {
        const result = await runVoiceSupervision(command, conversationSessionId, commandT);
        if (conversationCancelRequestedRef.current || getConversationPhase() === 'off') return;
        if (result.kind === 'delegation') {
          if (command.type !== 'delegate') throw new Error('Voice supervision returned an unexpected delegation.');
          conversationSubmittingRef.current = false;
          if (confirmVoiceCommands) {
            if (confirmation.begin(command.instruction, source, {
              sessionId: result.targetSessionId,
              title: result.targetTitle,
            })) return;
            setConversationPhase('armed');
            void startConversationListening(conversationSessionId).catch(() => undefined);
            return;
          }
          submitCommand(command.instruction, { sessionId: result.targetSessionId, title: result.targetTitle });
          return;
        }
        if (result.kind === 'response' && result.switchTargetId) {
          setCurrentSessionId(result.switchTargetId);
          setConversationSessionId(result.switchTargetId);
        }
        conversationSubmittingRef.current = false;
        setConversationFeedback(result.text);
        setConversationFeedbackAction('none');
        enqueueReadback(result.text);
        const nextTarget = result.kind === 'response' ? result.switchTargetId ?? conversationSessionId : conversationSessionId;
        setConversationPhase('armed');
        void startConversationListening(nextTarget).catch(() => undefined);
      } catch (error) {
        if (conversationCancelRequestedRef.current || getConversationPhase() === 'off') return;
        conversationSubmittingRef.current = false;
        const message = error instanceof Error ? error.message : (i18n.getFixedT(locale, 'chat') as (key: string) => string)('voiceSupervision.commandFailed');
        applyConversationFeedback(setConversationFeedback, setConversationFeedbackAction, message);
        setConversationPhase('armed');
        void startConversationListening(conversationSessionId).catch(() => undefined);
      }
    })();
    return true;
  }, [confirmVoiceCommands, conversationCancelRequestedRef, conversationSessionId, conversationSubmittingRef, confirmation, enqueueReadback, getConversationPhase, runVoiceSupervision, setConversationFeedback, setConversationFeedbackAction, setConversationPhase, setConversationSessionId, setCurrentSessionId, speechLocale, startConversationListening, submitCommand]);
}
