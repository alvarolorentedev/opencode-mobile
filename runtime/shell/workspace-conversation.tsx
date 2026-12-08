import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';

import { useChatCommands, useChatTranscript } from '@/features/chat/runtime';
import { collectDescendantSessionIds, getCurrentPendingRequests, useApprovalsCatalog, useSessionCatalog, useSessionState } from '@/features/sessions/runtime';
import { useConversationState } from '@/features/voice/context';
import { useAppCore, useAppStore, useConnectionLifecycle, useProjectScope } from '@/runtime/core';
import { idleConnection } from '@/runtime/connections/idle-connection';
import { useWorkspacePreferences } from '@/runtime/workspace/workspace-context';
import type { SendingState } from '@/shared/contracts/prompt-actions';

const IDLE: SendingState = { active: false };

export function WorkspaceConversation() {
  const scope = useProjectScope();
  return <FocusedConversation key={JSON.stringify([scope.scopeKey, scope.directory, scope.revision])} scope={scope} />;
}

function FocusedConversation({ scope }: { scope: ReturnType<typeof useProjectScope> }) {
  const { scopeKey, identity, client, directory, revision } = scope;
  const { connectionId } = identity;
  const { commands, store, transcripts, voice } = useAppCore();
  const connection = useConnectionLifecycle(connectionId)?.connection ?? idleConnection.connection;
  const { chatPreferences } = useWorkspacePreferences();
  const { currentSessionId, setCurrentSessionId } = useSessionState(scopeKey);
  const { sessions, sessionStatuses } = useSessionCatalog(identity, client);
  const conversationSessionId = useAppStore((state) => state.conversation[scopeKey]?.sessionId);
  const { messagesBySession } = useChatTranscript(scope, currentSessionId, conversationSessionId, Boolean(conversationSessionId));
  const transcript = useMemo(() => transcripts(identity, client), [client, identity, transcripts]);
  const readMessages = useCallback((id: string) => transcript.session(id, store.getState().transcriptLive.get(scopeKey)),
    [scopeKey, store, transcript]);
  const pending = useApprovalsCatalog(identity, client);
  // Match the overlay's target-family and global selection so subagent/MCP
  // requests pause the loop too.
  const relatedInteractionSessionIds = collectDescendantSessionIds(sessions, [conversationSessionId]);
  const pendingInteractionCount = conversationSessionId
    ? getCurrentPendingRequests(conversationSessionId, undefined, pending.pendingPermissionsBySession, relatedInteractionSessionIds).length
      + getCurrentPendingRequests(conversationSessionId, undefined, pending.pendingQuestionsBySession, relatedInteractionSessionIds).length
    : 0;
  const sendingState = useAppStore((state) => state.prompt[scopeKey]?.sending ?? IDLE);
  const { sendPrompt } = useChatCommands(scope);
  const { ensureActiveSession } = useMemo(() => commands.session.navigation({ connectionId, projectPath: directory }, scopeKey, revision),
    [commands.session, connectionId, directory, revision, scopeKey]);
  const runVoiceSupervision = useCallback((command: import('@/features/voice/runtime').VoiceSupervisionCommand, voiceTargetSessionId: string | undefined, translate: import('@/features/voice/runtime').VoiceSupervisionTranslate) =>
    commands.voiceSupervision.execute({ connectionId, scopeKey, projectPath: directory, revision,
      locale: chatPreferences.speechLocale, translate, command, voiceTargetSessionId }),
  [chatPreferences.speechLocale, commands.voiceSupervision, connectionId, directory, revision, scopeKey]);
  const sendVoicePrompt = useCallback((sessionId: string, prompt: string) =>
    commands.voiceSupervision.sendPrompt({ connectionId, scopeKey, projectPath: directory, revision,
      locale: chatPreferences.speechLocale }, sessionId, prompt),
  [chatPreferences.speechLocale, commands.voiceSupervision, connectionId, directory, revision, scopeKey]);
  const state = useConversationState({ scopeKey, connection, chatPreferences, currentSessionId, setCurrentSessionId,
    pendingInteractionCount, sessionStatuses, messagesBySession, readMessages, ...pending, sendingState, ensureActiveSession, sendPrompt,
    sendPromptWithOutcome: sendVoicePrompt, runVoiceSupervision });
  const latest = useRef(state);
  useLayoutEffect(() => { latest.current = state; });
  useLayoutEffect(() => voice.attach(connectionId, scopeKey, {
    toggle: () => latest.current.toggleConversationMode(),
    pause: () => latest.current.pause(),
    clearFeedback: () => latest.current.clearConversationFeedback(),
    confirmation: {
      cancel: () => latest.current.confirmationActions.cancel(),
      confirm: (text) => latest.current.confirmationActions.confirm(text),
      edit: () => latest.current.confirmationActions.edit(),
      retry: () => latest.current.confirmationActions.retry(),
    },
  }), [connectionId, scopeKey, voice]);
  const { level } = state.conversation;
  useLayoutEffect(() => {
    store.getState().setConversationValue(scopeKey, 'level', level);
  }, [level, scopeKey, store]);
  return null;
}
