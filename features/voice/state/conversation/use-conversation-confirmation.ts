import { useCallback, useEffect, useMemo, useRef } from 'react';

import { useAppCore, useAppStore } from '@/runtime/core';
import { i18n } from '@/shared/i18n/index';
import { classifyConfirmation, compactConfirmationCommand, isLongConfirmationCommand } from '@/shared/platform/voice/confirmation';
import { getSpeechPlayback } from '@/shared/platform/voice/speech-config';
import { speakText, stopSpeaking } from '@/shared/platform/voice/speech-output';
import type { ConversationConfirmationState } from '@/features/voice/model/types';
import { CONFIRMATION_DISMISS_TIMEOUT_MS, CONFIRMATION_ECHO_GUARD_MS, CONFIRMATION_LISTEN_TIMEOUT_MS, CONFIRMATION_PROMPT_SETTLE_MS, CONFIRMATION_RETRY_DELAY_MS, MAX_CONFIRMATION_ATTEMPTS, type ConfirmationOptions, type ConfirmationSource, type PendingConfirmation } from '@/features/voice/state/conversation/confirmation-types';
import { applyConversationFeedback } from '@/features/voice/state/conversation/feedback';
import { useConfirmationInteractionPause } from '@/features/voice/state/conversation/use-confirmation-interaction-pause';
import { useLatest } from '@/features/voice/state/conversation/use-latest';
/**
 * Owns the optional pre-submission confirmation step. It is deliberately a
 * provider hook: the pending command never enters chat state, and only the
 * confirm action calls the existing submission path.
 */
export function useConversationConfirmation({
  scopeKey,
  chatPreferences,
  connectionStatus,
  conversationSessionId,
  interactionPending,
  rearmConversation,
  retryCommand,
  setConversationFeedback,
  setConversationFeedbackAction,
  setConversationLatestHeardText,
  setConversationPhase,
  startLocalConfirmation,
  startSystemConfirmation,
  stopLocalConfirmation,
  stopSystemInput,
  submitCommand,
}: ConfirmationOptions) {
  const { store } = useAppCore();
  const pending = useAppStore((state) => state.conversation[scopeKey]?.confirmation);
  const speaking = useAppStore((state) => state.conversation[scopeKey]?.confirmationSpeaking ?? false);
  const readPending = useCallback(() => store.getState().conversation[scopeKey]?.confirmation, [scopeKey, store]);
  const setPending = useCallback((value: PendingConfirmation | undefined) => store.getState().setConversationValue(scopeKey, 'confirmation', value), [scopeKey, store]);
  const setSpeaking = useCallback((value: boolean) => store.getState().setConversationValue(scopeKey, 'confirmationSpeaking', value), [scopeKey, store]);
  const listeningActiveRef = useRef(false);
  const attemptRef = useRef(0);
  const captureOwnerRef = useRef(0);
  const idRef = useRef(0);
  const mountedRef = useRef(true);
  const listenTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const dismissTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const echoTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const sessionIdRef = useRef(conversationSessionId);
  const connectionStatusRef = useRef(connectionStatus);
  const rearmRef = useLatest(rearmConversation);
  const retryCommandRef = useLatest(retryCommand);
  const startLocalRef = useLatest(startLocalConfirmation);
  const startSystemRef = useLatest(startSystemConfirmation);
  const stopLocalRef = useLatest(stopLocalConfirmation);
  const stopSystemRef = useLatest(stopSystemInput);
  const submitRef = useLatest(submitCommand);
  const interactionPendingRef = useLatest(interactionPending);
  const localeRef = useLatest(chatPreferences.speechLocale);
  const playback = useMemo(() => getSpeechPlayback({
    localTtsPackId: chatPreferences.localTtsPackId,
    localTtsSpeakerId: chatPreferences.localTtsSpeakerId,
    speechVoiceId: chatPreferences.speechVoiceId,
    ttsEngine: chatPreferences.ttsEngine,
  }), [
    chatPreferences.localTtsPackId,
    chatPreferences.localTtsSpeakerId,
    chatPreferences.speechVoiceId,
    chatPreferences.ttsEngine,
  ]);
  useEffect(() => { sessionIdRef.current = conversationSessionId; }, [conversationSessionId]);
  useEffect(() => { connectionStatusRef.current = connectionStatus; }, [connectionStatus]);
  const clearTimers = useCallback(() => {
    if (listenTimerRef.current) {
      clearTimeout(listenTimerRef.current);
      listenTimerRef.current = undefined;
    }
    if (dismissTimerRef.current) {
      clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = undefined;
    }
    if (echoTimerRef.current) {
      clearTimeout(echoTimerRef.current);
      echoTimerRef.current = undefined;
    }
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = undefined;
    }
  }, []);
  // A newer capture owner supersedes stale async startups.
  const claimCapture = useCallback(() => ++captureOwnerRef.current, []);
  const ownsCapture = useCallback((owner: number) => captureOwnerRef.current === owner, []);
  const update = useCallback((patch: Partial<PendingConfirmation>) => {
    const current = readPending();
    if (!current) {
      return;
    }
    const next = { ...current, ...patch };

    if (mountedRef.current) {
      setPending(next);
    }
  }, [readPending, setPending]);
  const isCurrent = useCallback((id: number) => (
    mountedRef.current && readPending()?.id === id
  ), [readPending]);
  const stopCapture = useCallback(async () => {
    listeningActiveRef.current = false;
    stopSystemRef.current();
    await stopLocalRef.current().catch(() => undefined);
  }, [stopLocalRef, stopSystemRef]);
  const cancelInternal = useCallback((options: { rearm: boolean }) => {
    const hadPending = Boolean(readPending());
    claimCapture();
    clearTimers();
    listeningActiveRef.current = false;

    if (mountedRef.current) {
      setPending(undefined);
      setSpeaking(false);
    }
    void stopSpeaking().catch(() => undefined);
    void (async () => {
      await stopCapture();
      if (hadPending && options.rearm && !readPending()) {
        await rearmRef.current().catch(() => undefined);
      }
    })();
  }, [claimCapture, clearTimers, readPending, rearmRef, setPending, setSpeaking, stopCapture]);
  const startDismissTimer = useCallback((id: number) => {
    if (dismissTimerRef.current) {
      clearTimeout(dismissTimerRef.current);
    }
    dismissTimerRef.current = setTimeout(() => {
      dismissTimerRef.current = undefined;
      if (!isCurrent(id)) {
        return;
      }
      applyConversationFeedback(
        setConversationFeedback,
        setConversationFeedbackAction,
        i18n.t('chat:confirmation.timeout'),
      );
      cancelInternal({ rearm: true });
    }, CONFIRMATION_DISMISS_TIMEOUT_MS);
  }, [cancelInternal, isCurrent, setConversationFeedback, setConversationFeedbackAction]);
  const expire = useCallback((id: number, message: string) => {
    if (!isCurrent(id)) {
      return;
    }
    claimCapture();
    clearTimers();
    listeningActiveRef.current = false;
    update({ phase: 'expired', error: message });
    setSpeaking(false);
    applyConversationFeedback(setConversationFeedback, setConversationFeedbackAction, message);
    void stopCapture();
    startDismissTimer(id);
  }, [claimCapture, clearTimers, isCurrent, setConversationFeedback, setConversationFeedbackAction, setSpeaking, startDismissTimer, stopCapture, update]);
  const startListenTimer = useCallback((id: number) => {
    if (listenTimerRef.current) {
      clearTimeout(listenTimerRef.current);
    }
    listenTimerRef.current = setTimeout(() => {
      listenTimerRef.current = undefined;
      expire(id, i18n.t('chat:confirmation.timeout'));
    }, CONFIRMATION_LISTEN_TIMEOUT_MS);
  }, [expire]);
  const startListening = useCallback(async (id: number) => {
    const current = readPending();
    if (!current || current.id !== id || !mountedRef.current || interactionPendingRef.current) {
      return;
    }
    const owner = claimCapture(); attemptRef.current += 1;
    update({ phase: 'listening', error: undefined });
    listeningActiveRef.current = true;
    const started = current.source === 'local'
      ? await startLocalRef.current().catch(() => false)
      : await startSystemRef.current().catch(() => false);
    if (!ownsCapture(owner)) return; // a newer action owns the record and capture
    if (!isCurrent(id)) { listeningActiveRef.current = false; await stopCapture(); return; }
    // A pending request cancels the awaited start; treat it as paused not unavailable.
    if (interactionPendingRef.current) { listeningActiveRef.current = false; return; }
    if (!started) {
      listeningActiveRef.current = false;
      expire(id, i18n.t('chat:confirmation.unavailable'));
      return;
    }
    startListenTimer(id);
  }, [claimCapture, expire, isCurrent, ownsCapture, readPending, startListenTimer, startLocalRef, startSystemRef, stopCapture, update]);
  const scheduleListening = useCallback((id: number) => {
    if (echoTimerRef.current) {
      clearTimeout(echoTimerRef.current);
    }
    echoTimerRef.current = setTimeout(() => {
      echoTimerRef.current = undefined;
      if (isCurrent(id) && readPending()?.phase === 'prompting' && !interactionPendingRef.current) {
        void startListening(id);
      }
    }, CONFIRMATION_ECHO_GUARD_MS);
  }, [isCurrent, readPending, startListening]);
  const speakPrompt = useCallback(async (record: PendingConfirmation) => {
    const command = compactConfirmationCommand(record.text);
    // Speak the prompt in the command language, not necessarily the UI language.
    const speechLanguage = chatPreferences.speechLocale?.split('-')[0];
    const speak = speechLanguage ? i18n.getFixedT(speechLanguage) : i18n.t.bind(i18n);
    const prompt = record.targetTitle
      ? speak('chat:voiceSupervision.confirmReadback', { session: record.targetTitle, command })
      : isLongConfirmationCommand(command)
      ? speak('chat:confirmation.longReadback')
      : speak('chat:confirmation.readback', { command });
    if (mountedRef.current) {
      setSpeaking(true);
    }
    const started = await speakText({
      language: localeRef.current,
      onDone: () => {
        if (!isCurrent(record.id)) {
          return;
        }
        setSpeaking(false);
        scheduleListening(record.id);
      },
      onEngineFallback: () => {
        applyConversationFeedback(
          setConversationFeedback,
          setConversationFeedbackAction,
          i18n.t('chat:confirmation.ttsFallback'),
        );
      },
      onError: () => {
        if (!isCurrent(record.id)) {
          return;
        }
        setSpeaking(false);
        scheduleListening(record.id);
      },
      playback,
      rate: chatPreferences.speechRate,
      text: prompt,
    }).catch(() => false);
    if (!started && isCurrent(record.id) && readPending()?.phase === 'prompting') {
      setSpeaking(false);
      scheduleListening(record.id);
    }
  }, [chatPreferences.speechLocale, chatPreferences.speechRate, isCurrent, localeRef, playback, readPending, scheduleListening, setConversationFeedback, setConversationFeedbackAction, setSpeaking]);
  useConfirmationInteractionPause({ claimCapture, interactionPending, clearTimers, readPending, setSpeaking, speakPrompt, startListening, stopCapture, update });
  const begin = useCallback((text: string, source: ConfirmationSource, target?: { sessionId: string; title: string }) => {
    const trimmed = text.trim();
    if (!trimmed || !chatPreferences.confirmVoiceCommands || interactionPendingRef.current) {
      return false;
    }
    if (connectionStatusRef.current !== 'connected') {
      applyConversationFeedback(
        setConversationFeedback,
        setConversationFeedbackAction,
        i18n.t('chat:confirmation.connectionLost'),
      );
      return false;
    }
    const owner = claimCapture();
    clearTimers();
    listeningActiveRef.current = false;
    void stopSpeaking().catch(() => undefined);
    const id = ++idRef.current;
    const record: PendingConfirmation = {
      id,
      text: trimmed,
      source,
      sessionId: sessionIdRef.current,
      ...(target ? { targetSessionId: target.sessionId, targetTitle: target.title } : {}),
      phase: 'prompting',
    };
    attemptRef.current = 0;

    if (mountedRef.current) {
      setPending(record);
      setSpeaking(false);
    }
    setConversationPhase('confirming');
    setConversationLatestHeardText(trimmed);
    applyConversationFeedback(setConversationFeedback, setConversationFeedbackAction, undefined);
    void (async () => {
      // Let an aborted command recognizer release the audio session before TTS
      // claims it, then read the command back and wait an echo guard.
      await stopCapture();
      await new Promise((resolve) => setTimeout(resolve, CONFIRMATION_PROMPT_SETTLE_MS));
      if (!ownsCapture(owner) || !isCurrent(id)) return;
      await speakPrompt(record);
    })();
    return true;
  }, [chatPreferences.confirmVoiceCommands, claimCapture, clearTimers, isCurrent, ownsCapture, setConversationFeedback, setConversationFeedbackAction, setConversationLatestHeardText, setConversationPhase, setPending, setSpeaking, speakPrompt, stopCapture]);
  const confirm = useCallback((text?: string) => {
    const current = readPending();
    if (!current) {
      return;
    }
    if (connectionStatusRef.current !== 'connected'
      || (current.sessionId && current.sessionId !== sessionIdRef.current)) {
      applyConversationFeedback(
        setConversationFeedback,
        setConversationFeedbackAction,
        i18n.t('chat:confirmation.sessionChanged'),
      );
      cancelInternal({ rearm: true });
      return;
    }
    const value = (text ?? current.text).trim();
    if (!value) {
      update({ error: i18n.t('chat:confirmation.emptyEdit') });
      return;
    }
    claimCapture(); clearTimers();
    listeningActiveRef.current = false;

    if (mountedRef.current) {
      setPending(undefined);
      setSpeaking(false);
    }
    void stopSpeaking().catch(() => undefined);
    void stopCapture();
    if (current.targetSessionId) {
      submitRef.current(value, { sessionId: current.targetSessionId, title: current.targetTitle ?? current.targetSessionId });
    } else {
      submitRef.current(value);
    }
  }, [cancelInternal, claimCapture, clearTimers, readPending, setConversationFeedback, setConversationFeedbackAction, setPending, setSpeaking, stopCapture, submitRef, update]);
  const retry = useCallback(() => {
    const current = readPending();
    if (!current || interactionPendingRef.current) return;
    const owner = claimCapture(); clearTimers();
    listeningActiveRef.current = false;
    void stopSpeaking().catch(() => undefined);
    void (async () => {
      await stopCapture();
      // A newer action (edit/cancel/confirm), a pending request, or unmount owns
      // the record now; a stale retry must not discard it or restart capture.
      if (!ownsCapture(owner) || readPending() !== current || !isCurrent(current.id) || interactionPendingRef.current) return;
      if (mountedRef.current) { setPending(undefined); setSpeaking(false); }
      await retryCommandRef.current().catch(() => false);
    })();
  }, [claimCapture, clearTimers, isCurrent, ownsCapture, readPending, retryCommandRef, setPending, setSpeaking, stopCapture]);

  const edit = useCallback(() => {
    const current = readPending();
    if (!current) {
      return;
    }
    claimCapture(); clearTimers();
    listeningActiveRef.current = false;
    update({ phase: 'editing', error: undefined });
    setSpeaking(false);
    applyConversationFeedback(setConversationFeedback, setConversationFeedbackAction, undefined);
    void stopSpeaking().catch(() => undefined);
    void stopCapture();
  }, [claimCapture, clearTimers, readPending, setConversationFeedback, setConversationFeedbackAction, setSpeaking, stopCapture, update]);

  const cancel = useCallback(() => {
    cancelInternal({ rearm: true });
  }, [cancelInternal]);

  const handleResultEnd = useCallback((id: number) => {
    if (!isCurrent(id) || !listeningActiveRef.current) {
      return;
    }
    listeningActiveRef.current = false;
    clearTimers();
    if (attemptRef.current >= MAX_CONFIRMATION_ATTEMPTS) {
      expire(id, i18n.t('chat:confirmation.timeout'));
      return;
    }
    applyConversationFeedback(
      setConversationFeedback,
      setConversationFeedbackAction,
      i18n.t('chat:confirmation.retryPrompt'),
    );
    retryTimerRef.current = setTimeout(() => {
      retryTimerRef.current = undefined;
      if (isCurrent(id) && !interactionPendingRef.current) {
        void startListening(id);
      }
    }, CONFIRMATION_RETRY_DELAY_MS);
  }, [clearTimers, expire, isCurrent, setConversationFeedback, setConversationFeedbackAction, startListening]);

  const handleResult = useCallback((text: string, isFinal: boolean) => {
    const current = readPending();
    if (!current || current.phase !== 'listening' || !listeningActiveRef.current || interactionPendingRef.current) {
      return;
    }
    if (!isFinal) {
      update({ heard: text });
      return;
    }
    const intent = classifyConfirmation(text, chatPreferences.speechLocale);
    if (intent === 'yes') {
      confirm();
      return;
    }
    if (intent === 'retry') {
      retry();
      return;
    }
    if (intent === 'edit') {
      edit();
      return;
    }
    if (intent === 'cancel') {
      cancel();
      return;
    }
    if (intent === 'none') {
      handleResultEnd(current.id);
      return;
    }

    update({ heard: text, error: i18n.t('chat:confirmation.ambiguous') });
    applyConversationFeedback(
      setConversationFeedback,
      setConversationFeedbackAction,
      i18n.t('chat:confirmation.ambiguous'),
    );
    listeningActiveRef.current = false;
    clearTimers();
    void stopCapture();
    if (attemptRef.current >= MAX_CONFIRMATION_ATTEMPTS) {
      expire(current.id, i18n.t('chat:confirmation.ambiguous'));
      return;
    }
    retryTimerRef.current = setTimeout(() => {
      retryTimerRef.current = undefined;
      if (isCurrent(current.id) && !interactionPendingRef.current) {
        void startListening(current.id);
      }
    }, CONFIRMATION_RETRY_DELAY_MS);
  }, [cancel, chatPreferences.speechLocale, clearTimers, confirm, edit, expire, handleResultEnd, isCurrent, readPending, retry, setConversationFeedback, setConversationFeedbackAction, startListening, stopCapture, update]);

  const handleEnd = useCallback(() => {
    const current = readPending();
    if (!current || current.phase !== 'listening') {
      return;
    }
    handleResultEnd(current.id);
  }, [handleResultEnd, readPending]);

  const handleError = useCallback((message: string) => {
    const current = readPending();
    if (!current) {
      return;
    }
    expire(current.id, message || i18n.t('chat:confirmation.unavailable'));
  }, [expire, readPending]);

  const reset = useCallback(() => {
    cancelInternal({ rearm: false });
  }, [cancelInternal]);

  const actions = useMemo(() => ({ cancel, confirm, edit, retry }), [cancel, confirm, edit, retry]);
  const confirmation = useMemo<ConversationConfirmationState | undefined>(() => (
    pending
      ? {
        active: true,
        phase: pending.phase,
        text: pending.text,
        targetTitle: pending.targetTitle,
        heard: pending.heard,
        error: pending.error,
        speaking,
        actions,
      }
      : undefined
  ), [actions, pending, speaking]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      setPending(undefined);
      clearTimers();
      listeningActiveRef.current = false;

      void stopCapture();
      void stopSpeaking().catch(() => undefined);
    };
  }, [clearTimers, setPending, stopCapture]);

  return {
    begin,
    actions,
    confirmation,
    handleEnd,
    handleError,
    handleResult,
    reset,
  };
}
