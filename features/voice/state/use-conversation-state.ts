import type { PromptAdmissionOutcome, SendPrompt, SendingState } from '@/shared/contracts/prompt-actions';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type Dispatch, type SetStateAction } from 'react';
import type { PendingPermissionRequest, PendingQuestionRequest } from '@/shared/protocol/opencode/client';
import type { SessionMessageRecord } from '@/shared/presentation/format';
import type { SessionStatus } from '@/shared/protocol/opencode/types';
import { confirmationContextualStrings } from '@/shared/platform/voice/confirmation';
import { stopSpeaking } from '@/shared/platform/voice/speech-output';
import { useSpeechInput } from '@/shared/platform/voice/use-speech-input';
import { LOCAL_WAKE_PHRASES, normalizeLocalCommandModel, normalizeLocalWakePhrase } from '@/shared/platform/voice/local-wake-word/types';
import { createWakePhraseSession, normalizeWakePhrase } from '@/shared/platform/voice/wake-phrase';
import { recordWakeDiagnostic } from '@/shared/platform/voice/voice-diagnostics';
import { playWakePhraseCue } from '@/shared/platform/voice/wake-feedback';
import type { ChatPreferences } from '@/shared/preferences/opencode-preferences';
import type { ConnectionState } from '@/features/connections/index';
import type { VoiceSupervisionCommand, VoiceSupervisionResult, VoiceSupervisionTranslate } from '@/features/voice/model/supervision-command';
import { applyConversationFeedback } from '@/features/voice/state/conversation/feedback';
import { useConversationArming } from '@/features/voice/state/conversation/use-conversation-arming';
import { useConversationAssistantEntries } from '@/features/voice/state/conversation/use-conversation-assistant-entries';
import { useConversationConfirmation } from '@/features/voice/state/conversation/use-conversation-confirmation';
import { useConversationConfirmationActions } from '@/features/voice/state/conversation/use-conversation-confirmation-actions';
import { useConversationListeningEffects } from '@/features/voice/state/conversation/use-conversation-listening';
import { useConversationPlayback } from '@/features/voice/state/conversation/use-conversation-playback';
import { useConversationReadbackInput } from '@/features/voice/state/conversation/use-conversation-readback-input';
import { useConversationSessionControl } from '@/features/voice/state/conversation/use-conversation-session-control';
import { useConversationSubmit } from '@/features/voice/state/conversation/use-conversation-submit';
import { useConversationConnectionFeedback } from '@/features/voice/state/conversation/use-conversation-connection';
import { useConversationSnapshot } from '@/features/voice/state/conversation/use-conversation-snapshot';
import { useConversationTimers, useConversationCleanup } from '@/features/voice/state/conversation/use-conversation-timers';
import { useLocalWakeController } from '@/features/voice/state/conversation/use-local-wake-controller';
import { useConversationRuntimeState } from '@/features/voice/state/conversation/use-conversation-runtime-state';
import { useVoiceSupervisionCommand } from '@/features/voice/state/conversation/use-voice-supervision-command';

export function useConversationState({ scopeKey, connection, chatPreferences, currentSessionId, setCurrentSessionId,
  pendingInteractionCount, sessionStatuses, messagesBySession, readMessages, pendingPermissionsBySession, pendingQuestionsBySession,
  sendingState, ensureActiveSession, sendPrompt: sendPromptAction, sendPromptWithOutcome: sendPromptWithOutcomeAction,
  runVoiceSupervision,
}: {
  scopeKey: string;
  connection: ConnectionState;
  chatPreferences: ChatPreferences;
  currentSessionId?: string;
  setCurrentSessionId: Dispatch<SetStateAction<string | undefined>>;
  pendingInteractionCount: number;
  sessionStatuses: Record<string, SessionStatus>;
  messagesBySession: Record<string, SessionMessageRecord[]>;
  readMessages?: (id: string) => SessionMessageRecord[];
  pendingPermissionsBySession: Record<string, PendingPermissionRequest[]>;
  pendingQuestionsBySession: Record<string, PendingQuestionRequest[]>;
  sendingState: SendingState;
  ensureActiveSession: () => Promise<string | undefined>;
  sendPrompt: SendPrompt;
  sendPromptWithOutcome: (sessionId: string, prompt: string) => Promise<PromptAdmissionOutcome>;
  runVoiceSupervision: (command: VoiceSupervisionCommand, voiceTargetSessionId: string | undefined, translate: VoiceSupervisionTranslate) => Promise<VoiceSupervisionResult>;
}) {
  const {
    conversationPhase, setConversationPhase, getConversationPhase,
    conversationReadbackPhase, setReadbackPhase, getReadbackPhase,
    conversationTurnSequence, setConversationTurnSequence,
    conversationSessionId, setConversationSessionId, queuedConversationPrompt, setQueuedConversationPrompt,
    queuedConversationTarget, setQueuedConversationTarget,
    pendingConversationTurn, setPendingConversationTurn, conversationFeedback, setConversationFeedback,
    conversationFeedbackAction, setConversationFeedbackAction, conversationLatestHeardText, setConversationLatestHeardText,
    conversationWakeSensor, setConversationWakeSensor,
  } = useConversationRuntimeState(scopeKey);
  const assistantReplyBaselineIdRef = useRef<string | undefined>(undefined);
  const conversationListeningRestartTimeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const conversationCancelRequestedRef = useRef(false);
  const conversationStartingRef = useRef(false);
  const conversationSubmittingRef = useRef(false);
  const conversationWakePhrase = normalizeWakePhrase(chatPreferences.conversationWakePhrase);
  const localWakePhrase = normalizeLocalWakePhrase(chatPreferences.localWakePhrase);
  const localCommandModel = normalizeLocalCommandModel(chatPreferences.localCommandModel);
  const localCommandLanguage = chatPreferences.speechLocale?.split('-')[0];
  const activeWakePhrase = conversationWakeSensor === 'local'
    ? LOCAL_WAKE_PHRASES[localWakePhrase].label
    : conversationWakePhrase;
  const localWakeModeActiveRef = useRef(false);
  const startLocalWakeRef = useRef<() => Promise<boolean>>(async () => false);
  const stopLocalWakeRef = useRef<() => Promise<void>>(async () => undefined);
  const startLocalCommandRef = useRef<(samples?: Float32Array) => Promise<boolean>>(async () => false);
  const stopLocalCommandRef = useRef<() => Promise<void>>(async () => undefined);
  const startLocalConfirmationRef = useRef<() => Promise<boolean>>(async () => false);
  const stopLocalConfirmationRef = useRef<() => Promise<void>>(async () => undefined);
  const confirmationRef = useRef<ReturnType<typeof useConversationConfirmation> | undefined>(undefined);
  const handleCapturedCommandRef = useRef<(text: string, source: 'system' | 'local') => void>(() => undefined);
  const abortSpeechInputRef = useRef<() => void>(() => undefined);
  const stopSpeechInputRef = useRef<() => void>(() => undefined); const ignoreFinalizedCaptureEventsRef = useRef(false);
  // Every arm starts a fresh session. The phrase used for that turn is fixed at
  // arm time, so editing the setting never rewrites an in-flight command.
  const wakePhraseSessionRef = useRef(createWakePhraseSession(conversationWakePhrase));
  const speechContextualStrings = useMemo(() => [conversationWakePhrase], [conversationWakePhrase]);
  const flushPendingConversationResultRef = useRef<() => void>(() => undefined);
  const enqueueReadbackRef = useRef<(text: string) => void>(() => undefined);
  const {
    clearCommandTimeout,
    clearPending: clearPendingConversationResult,
    clearResultTimeout: clearConversationResultTimeout,
    hasCommandTimeout,
    scheduleResult: scheduleConversationResult,
    scheduleSilence: scheduleConversationSilenceTimeout,
    startCommandTimeout: startConversationCommandTimeout,
  } = useConversationTimers({
    abortSpeechInputRef,
    getConversationPhase,
    flushPendingConversationResultRef,
    localWakeModeActiveRef,
    setConversationFeedback,
    setConversationFeedbackAction,
    setConversationLatestHeardText,
    setConversationPhase,
    silenceTimeoutMs: chatPreferences.conversationSilenceTimeoutMs,
    startLocalWakeRef,
    stopSpeechInput: () => stopSpeechInputRef.current(),
    wakePhraseSessionRef,
  });
  const speechInput = useSpeechInput({
    source: 'conversation',
    contextualStrings: speechContextualStrings,
    levelStep: 2,
    locale: chatPreferences.speechLocale,
    onEnd: (heardTranscript) => {
      if (ignoreFinalizedCaptureEventsRef.current) return;
      if (getConversationPhase() === 'confirming') {
        confirmationRef.current?.handleEnd();
        return;
      }
      if (getConversationPhase() === 'armed') {
        if (heardTranscript) recordWakeDiagnostic('system', 'phrase-not-matched');
        wakePhraseSessionRef.current.checkpoint();
        return;
      }
      if (getConversationPhase() !== 'listening') {
        return;
      }
      wakePhraseSessionRef.current.checkpoint();
      if (!wakePhraseSessionRef.current.command()) {
        if (!chatPreferences.wakePhraseRequired) {
          // The listening effect restarts a no-wake system recognizer. The local
          // controller owns its own no-wake re-arm.
          return;
        }
        if (localWakeModeActiveRef.current) {
          clearPendingConversationResult();
          setConversationPhase('armed');
          setConversationLatestHeardText(undefined);
          void startLocalWakeRef.current();
          return;
        }
        // Keep the matched phrase and let the listening effect restart the
        // recognizer. The command window stays open without asking the user to
        // repeat the phrase, which matters on platforms that end a segment.
        if (!hasCommandTimeout()) {
          startConversationCommandTimeout();
        }
        return;
      }
      scheduleConversationResult();
    },
    onSpeechStart: () => {
      if (getConversationPhase() === 'confirming') return;
      clearConversationResultTimeout();
      if (getConversationPhase() === 'listening') clearCommandTimeout();
      scheduleConversationSilenceTimeout();
    },
    onResult: (transcript, isFinal, alternatives) => {
      if (ignoreFinalizedCaptureEventsRef.current) return;
      const phase = getConversationPhase();
      if (phase === 'confirming') {
        confirmationRef.current?.handleResult(transcript, isFinal);
        return;
      }
      if (phase !== 'armed' && phase !== 'listening') {
        return;
      }
      const result = wakePhraseSessionRef.current.pushAll([transcript, ...(alternatives ?? [])], isFinal);
      if (!result.matched) {
        return;
      }
      if (getConversationPhase() === 'armed') {
        recordWakeDiagnostic('system', 'detected');
        setConversationPhase('listening');
        applyConversationFeedback(setConversationFeedback, setConversationFeedbackAction, undefined);
        playWakePhraseCue();
      }
      const command = result.command.trim();
      if (!command) {
        if (chatPreferences.wakePhraseRequired && !hasCommandTimeout()) {
          startConversationCommandTimeout();
        }
        return;
      }
      clearCommandTimeout();
      setConversationLatestHeardText(command);
      // A new interim is unfinished speech, even if an earlier segment was final.
      clearConversationResultTimeout();
      if (isFinal) scheduleConversationResult(); else scheduleConversationSilenceTimeout();
    },
    preferOnDevice: chatPreferences.preferOnDeviceRecognition,
    volumeUpdateIntervalMillis: 400,
  });
  const {
    abort: abortSpeechInput,
    error: speechInputError,
    errorAction: speechInputErrorAction,
    errorCode: speechInputErrorCode,
    isListening: isConversationListening,
    isStarting: isConversationListeningStarting,
    level: conversationListeningLevel,
    start: startSpeechInput, stop: stopSpeechInput,
    startFailed: speechInputStartFailed,
  } = speechInput;
  useLayoutEffect(() => { abortSpeechInputRef.current = abortSpeechInput; stopSpeechInputRef.current = stopSpeechInput; }, [abortSpeechInput, stopSpeechInput]);
  const startSpeechInputTracked = useCallback((options?: Parameters<typeof startSpeechInput>[0]) => { ignoreFinalizedCaptureEventsRef.current = false; return startSpeechInput(options); }, [startSpeechInput]);
  const submitCommand = useCallback((text: string, target?: { sessionId: string; title: string }) => {
    const trimmed = text.trim();
    if (!trimmed || conversationSubmittingRef.current || getConversationPhase() === 'off') {
      return;
    }
    clearPendingConversationResult();
    conversationSubmittingRef.current = true;
    setConversationTurnSequence((value) => value + 1);
    setPendingConversationTurn(trimmed);
    setQueuedConversationTarget(target);
    setConversationPhase('submitting');
  }, [clearPendingConversationResult, getConversationPhase, setConversationPhase, setConversationTurnSequence, setPendingConversationTurn, setQueuedConversationTarget]);
  const flushPendingConversationResult = useCallback((finalized = false) => {
    const transcript = wakePhraseSessionRef.current.command().trim();
    clearPendingConversationResult();
    if (!transcript || getConversationPhase() !== 'listening') {
      return;
    }
    if (finalized) ignoreFinalizedCaptureEventsRef.current = true; handleCapturedCommandRef.current(transcript, 'system');
  }, [clearPendingConversationResult, getConversationPhase]);
  useLayoutEffect(() => { flushPendingConversationResultRef.current = flushPendingConversationResult; }, [flushPendingConversationResult]);
  const submitLocalCommand = useCallback((text: string) => {
    handleCapturedCommandRef.current(text, 'local');
  }, []);
  const startConversationListening = useConversationArming({
    abortSpeechInput,
    clearPendingConversationResult,
    conversationCancelRequestedRef,
    conversationListeningRestartTimeoutRef,
    getConversationPhase,
    conversationSessionId,
    conversationSubmittingRef,
    conversationWakePhrase,
    pendingInteractionCount,
    localWakeModeActiveRef,
    onSensorChange: setConversationWakeSensor,
    setConversationFeedback,
    setConversationFeedbackAction,
    setConversationLatestHeardText,
    setConversationPhase,
    setPendingConversationTurn,
    setQueuedConversationPrompt,
    startLocalCommandRef,
    startLocalWakeRef,
    startSpeechInput: startSpeechInputTracked, stopLocalWakeRef,
    voiceWakeMode: chatPreferences.voiceWakeMode,
    wakePhraseRequired: chatPreferences.wakePhraseRequired,
    wakePhraseSessionRef,
  });
  const { rearmConversation, retryCommandCapture } = useConversationConfirmationActions({
    abortSpeechInput,
    clearPendingConversationResult,
    getConversationPhase,
    interactionPending: pendingInteractionCount > 0,
    localWakeModeActiveRef,
    rearmConversationListening: startConversationListening,
    setConversationFeedback,
    setConversationFeedbackAction,
    setConversationLatestHeardText,
    setConversationPhase,
    startConversationCommandTimeout,
    startLocalCommandRef,
    startLocalWakeRef,
    startSpeechInput: startSpeechInputTracked,
    stopLocalCommandRef,
    wakePhraseRequired: chatPreferences.wakePhraseRequired,
    wakePhraseSessionRef,
  });
  const confirmation = useConversationConfirmation({
    scopeKey,
    chatPreferences,
    connectionStatus: connection.status,
    conversationSessionId,
    rearmConversation,
    retryCommand: retryCommandCapture,
    setConversationFeedback,
    setConversationFeedbackAction,
    setConversationLatestHeardText,
    setConversationPhase, interactionPending: pendingInteractionCount > 0,
    startLocalConfirmation: () => startLocalConfirmationRef.current(),
    startSystemConfirmation: () => startSpeechInputTracked({
      contextualStrings: confirmationContextualStrings(chatPreferences.speechLocale),
      continuous: false,
    }),
    stopLocalConfirmation: () => stopLocalConfirmationRef.current(),
    stopSystemInput: abortSpeechInput,
    submitCommand,
  });
  useLayoutEffect(() => { confirmationRef.current = confirmation; }, [confirmation]);
  const handleVoiceSupervisionCommand = useVoiceSupervisionCommand({
    conversationCancelRequestedRef,
    conversationSubmittingRef,
    conversationSessionId,
    speechLocale: chatPreferences.speechLocale,
    confirmVoiceCommands: chatPreferences.confirmVoiceCommands,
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
    enqueueReadback: (text) => enqueueReadbackRef.current(text),
  });
  useLayoutEffect(() => { handleCapturedCommandRef.current = handleVoiceSupervisionCommand; }, [handleVoiceSupervisionCommand]);
  useLocalWakeController({
    commandModel: localCommandModel,
    commandLanguage: localCommandLanguage,
    getConversationPhase,
    localSpeakerThreshold: chatPreferences.localSpeakerThreshold,
    localSpeakerVerification: chatPreferences.localSpeakerVerification,
    localWakeModeActiveRef,
    localWakePhrase,
    setConversationFeedback,
    setConversationFeedbackAction,
    setConversationLatestHeardText,
    setConversationPhase,
    startLocalCommandRef,
    startLocalConfirmationRef,
    startLocalWakeRef,
    stopLocalCommandRef,
    stopLocalConfirmationRef,
    stopLocalWakeRef,
    submitLocalCommand,
    onLocalConfirmation: (text) => confirmationRef.current?.handleResult(text, true),
    onLocalConfirmationEnd: () => confirmationRef.current?.handleEnd(),
    onLocalConfirmationError: (message) => confirmationRef.current?.handleError(message),
    wakePhraseRequired: chatPreferences.wakePhraseRequired,
  });
  const {
    getConversationAssistantEntries, getLatestConversationAssistantEntry, latestAssistantRef,
  } = useConversationAssistantEntries(messagesBySession, readMessages);
  const clearConversationFeedback = useCallback(() => {
    applyConversationFeedback(setConversationFeedback, setConversationFeedbackAction, undefined);
  }, [setConversationFeedback, setConversationFeedbackAction]);
  const { stopConversationMode, toggleConversationMode } = useConversationSessionControl({
    abortSpeechInput,
    assistantReplyBaselineIdRef,
    cancelConfirmation: confirmation.reset,
    clearPendingConversationResult,
    connectionStatus: connection.status,
    conversationCancelRequestedRef,
    conversationListeningRestartTimeoutRef,
    getConversationPhase,
    conversationSessionId,
    conversationStartingRef,
    conversationSubmittingRef,
    currentSessionId,
    ensureActiveSession,
    getLatestConversationAssistantEntry,
    localWakeModeActiveRef,
    pendingPermissionsBySession,
    pendingQuestionsBySession,
    sendingStateActive: sendingState.active,
    setConversationFeedback,
    setConversationFeedbackAction,
    setConversationLatestHeardText,
    setConversationPhase,
    setConversationSessionId,
    setConversationWakeSensor,
    setCurrentSessionId,
    setPendingConversationTurn,
    setQueuedConversationPrompt,
    setQueuedConversationTarget,
    setReadbackPhase,
    startConversationListening,
    stopLocalWakeRef,
    stopSpeaking,
  });
  const shouldRestartConversation = useCallback(() => {
    const phase = getConversationPhase();
    return phase === 'armed' || (phase === 'listening' && !wakePhraseSessionRef.current.command());
  }, [getConversationPhase]);
  const { canRead, pauseInput, resumeInput } = useConversationReadbackInput({
    abortSpeechInput,
    getConversationPhase,
    getReadbackPhase,
    conversationSessionId,
    startConversationListening,
    stopLocalWakeRef,
  });
  useEffect(() => {
    if (conversationPhase !== 'submitting') {
      conversationSubmittingRef.current = false;
    }
  }, [conversationPhase]);

  useConversationListeningEffects({
    conversationPhase,
    isConversationListening,
    isConversationListeningStarting,
    getConversationPhase,
    conversationCancelRequestedRef,
    conversationSubmittingRef,
    conversationListeningRestartTimeoutRef,
    interactionPending: pendingInteractionCount > 0,
    localWakeModeRef: localWakeModeActiveRef,
    readbackPhase: conversationReadbackPhase,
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
  });

  useConversationSubmit({
    assistantReplyBaselineIdRef,
    conversationCancelRequestedRef,
    conversationInputPhase: conversationPhase,
    conversationSessionId,
    pendingConversationTurn,
    speechLocale: chatPreferences.speechLocale,
    conversationTurnSequence,
    latestAssistantRef,
    queuedConversationPrompt,
    queuedConversationTarget,
    sendPrompt: sendPromptAction,
    sendPromptWithOutcome: sendPromptWithOutcomeAction,
    enqueueReadback: (text) => enqueueReadbackRef.current(text),
    setConversationFeedback,
    setConversationFeedbackAction,
    setConversationPhase,
    setPendingConversationTurn,
    setQueuedConversationPrompt,
    setQueuedConversationTarget,
    setReadbackPhase,
    startConversationListening,
    stopConversationMode,
  });

  const { enqueueReadback } = useConversationPlayback({
    scopeKey,
    active: conversationPhase !== 'off',
    chatPreferences,
    conversationSessionId,
    inputPhase: conversationPhase,
    readbackPhase: conversationReadbackPhase,
    turnSequence: conversationTurnSequence,
    inputBusy: Boolean(conversationLatestHeardText),
    wakePhraseRequired: chatPreferences.wakePhraseRequired,
    pendingInteractionCount,
    sessionStatuses,
    sendingState,
    getConversationAssistantEntries,
    assistantReplyBaselineIdRef,
    canRead,
    pauseInput,
    resumeInput,
    setReadbackPhase,
    setConversationFeedback,
    setConversationFeedbackAction,
  });
  useLayoutEffect(() => { enqueueReadbackRef.current = enqueueReadback; }, [enqueueReadback]);

  useConversationConnectionFeedback({ connection, conversationPhase, setConversationFeedback, setConversationFeedbackAction });

  const conversation = useConversationSnapshot({
    conversationConfirmation: confirmation.confirmation,
    conversationFeedback,
    conversationFeedbackAction,
    conversationLatestHeardText,
    conversationListeningLevel,
    conversationInputPhase: conversationPhase,
    conversationReadbackPhase,
    conversationSessionId,
    messagesBySession,
    wakePhrase: activeWakePhrase,
    wakePhraseRequired: chatPreferences.wakePhraseRequired,
  });

  useConversationCleanup(conversationListeningRestartTimeoutRef, stopSpeaking);

  const pause = useCallback(async () => {
    if (conversationPhase !== 'off' || getConversationPhase() !== 'off' || conversationStartingRef.current) await stopConversationMode();
  }, [conversationPhase, getConversationPhase, stopConversationMode]);

  return { conversation, clearConversationFeedback, toggleConversationMode, pause, confirmationActions: confirmation.actions };
}
