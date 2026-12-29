import { canToggleConversationMode } from '@/features/chat/model/conversation-mode';
import { NEW_CHAT_DRAFT } from '@/features/chat/model/new-chat-destination';
import { cn } from '@/shared/ui/cn';
import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { Text } from '@/shared/ui/text';
import { CardContent, Card } from '@/shared/ui/card';
import { Feedback } from '@/shared/ui/feedback';
import { withAlpha } from '@/shared/ui/theme/color';
import * as Clipboard from '@/shared/platform/clipboard';
import { useCallback, useEffect, useRef } from 'react';
import { useFocusEffect, useIsFocused, usePathname } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Keyboard, KeyboardAvoidingView, Linking, StyleSheet, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';

import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { NewChatDraft, type NewChatDraftState, type NewChatSubmission } from '@/features/chat/ui/new-chat-draft';
import { ChatComposer } from '@/features/chat/ui/chat-composer';
import { PendingPrompts } from '@/features/chat/ui/pending-prompts';
import { RevertNotice } from '@/features/chat/ui/revert-notice';
import { SessionStateNotice } from '@/features/chat/ui/session-state-notice';
import { SessionMovedNotice } from '@/features/chat/ui/session-moved-notice';
import { ChatHeader } from '@/features/chat/ui/chat-header';
import { ChatLibrary, ChatBackgroundWork, useSessionViewed } from '@/features/sessions/index';
import { ChatSessionSheet } from '@/features/chat/ui/chat-session-sheet';
import { stylesClasses } from '@/features/chat/ui/chat-view-styles';
import { ChangesOverlay } from '@/features/chat/ui/content/changes-overlay';
import { SideQuestionOverlay } from '@/features/chat/ui/side-question-overlay';
import { PendingInteractions } from '@/features/chat/ui/content/pending-interactions';
import { TranscriptList } from '@/features/chat/ui/content/transcript-list';
import { useChatViewController } from '@/features/chat/ui/use-chat-view-controller';
import { useSessionSwipe } from '@/features/chat/ui/use-session-swipe';
import { ConnectionStatusBanner } from '@/features/connections/index';
import { useConnection } from '@/features/connections/context';
import { MediaSourceContext } from '@/features/sharing/index';
import { deletePresentationValue, setPresentationValue, useRetainedState, useSharedInput, useWorkspaces, useWorkspaceActions, useWorkspacePresentation } from '@/runtime/workspace';
import { normalizeTranscriptFontSize } from '@/shared/preferences/opencode-preferences';
import { usePalette } from '@/shared/ui/theme/use-palette';
import { getConnectionUiScope } from '@/shared/contracts/connection-scope';
import { composerDraftKey } from '@/shared/presentation/composer-draft';
import type { TranscriptEntry } from '@/shared/presentation/format';

const NEW_CHAT_SEND = 'chat:new-chat-send';

export function ChatView() {
  const { t } = useTranslation();
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const { focus } = useWorkspaceActions();
  const { settings } = useConnection();
  const { connections } = useWorkspaces();
  const presentation = useWorkspacePresentation();
  const { header, content, composer, overlay, actions, sharedDraft } = useChatViewController();
  const {
    handleCopyMessage: copyMessage,
    forkSession,
    handleRevertMessage: revertMessage,
    handleSendPrompt,
    setDraft,
    setSendFeedback,
    handleSpeakEntry,
  } = actions;
  const sessionSwipe = useSessionSwipe(actions.switchSession);
  const [newChat, setNewChat] = useRetainedState<NewChatDraftState | undefined>(NEW_CHAT_DRAFT, undefined);
  const newChatActive = newChat?.active === true;
  const [pendingNewChatSend, setPendingNewChatSend] = useRetainedState<Omit<NewChatSubmission, 'draft' | 'attachments'> | undefined>(NEW_CHAT_SEND, undefined);
  const pendingConnection = pendingNewChatSend && connections.find(({ id }) => id === pendingNewChatSend.connectionId);
  useSessionViewed(isFocused && !newChatActive);
  useEffect(() => {
    if (!pendingNewChatSend || presentation.get(NEW_CHAT_SEND) !== pendingNewChatSend) return;
    if (!pendingConnection || (pendingConnection.authRevision ?? 0) !== pendingNewChatSend.authRevision
      || getConnectionUiScope(pendingConnection.settings) !== pendingNewChatSend.scope) {
      deletePresentationValue(presentation, NEW_CHAT_SEND);
      return;
    }
    if (!isFocused || newChatActive
      || focus?.connectionId !== pendingNewChatSend.connectionId
      || focus.projectPath !== pendingNewChatSend.projectPath
      || getConnectionUiScope(settings) !== pendingNewChatSend.scope
      || content.currentSessionId !== pendingNewChatSend.sessionId || header.connection.status !== 'connected'
      || composer.agentsLoading) return;
    deletePresentationValue(presentation, NEW_CHAT_SEND);
    void handleSendPrompt();
  }, [pendingNewChatSend, pendingConnection, presentation, isFocused, newChatActive, focus, settings, content.currentSessionId, header.connection.status, composer.agentsLoading, handleSendPrompt]);
  const { revalidateSession } = actions;
  const focusedBefore = useRef(false);
  // Re-entering the chat is a read boundary: the same selected session may
  // have changed while another tab was open and no event reached this client.
  // The first focus belongs to bootstrap, which owns the cold skeleton.
  useFocusEffect(useCallback(() => {
    if (!focusedBefore.current) {
      focusedBefore.current = true;
      return;
    }
    const sessionId = content.currentSessionId;
    if (sessionId) void revalidateSession(sessionId, { silent: true }).catch(() => undefined);
  }, [content.currentSessionId, revalidateSession]));

  const handleCopyMessage = useCallback((entry: TranscriptEntry) => {
    void copyMessage(entry);
  }, [copyMessage]);
  const handleForkMessage = useCallback((entry: TranscriptEntry) => {
    if (!content.currentSessionId) return;
    void forkSession(content.currentSessionId, entry.id)
      .catch((error) => setSendFeedback(error instanceof Error ? error.message : t('chat:view.couldNotFork')));
  }, [content.currentSessionId, forkSession, setSendFeedback, t]);
  const handleRevertMessage = useCallback((entry: TranscriptEntry) => {
    const sessionId = content.currentSessionId;
    if (!sessionId) return;
    void revertMessage(sessionId, entry.id)
      .catch((error) => setSendFeedback(error instanceof Error ? error.message : t('chat:view.couldNotRevert')));
  }, [content.currentSessionId, revertMessage, setSendFeedback, t]);
  const handleSelectStarterPrompt = useCallback((prompt: string) => {
    setDraft(prompt);
  }, [setDraft]);
  const handleToggleSpeak = useCallback((entry: TranscriptEntry) => {
    void handleSpeakEntry(entry);
  }, [handleSpeakEntry]);
  const progressAction = !content.awaitingUserInput && content.currentTodos.length > 0 ? (
    <Button testID="chat-progress-button" accessibilityLabel={t('chat:content.openProgressLabel', { completed: content.completedTodoCount, total: content.currentTodos.length })} onPress={() => actions.setProgressVisible(true)} variant="ghost" size="icon" className={cn("absolute right-3 bottom-2 z-2 rounded-3xl w-12 h-12 items-center justify-center bg-surface-alt")}><Icon name={content.progressIcon} size={24} color={palette.text} /></Button>
  ) : null;

  return (
    <ChatBackgroundWork messages={content.currentMessages} sessionId={content.currentSessionId} running={content.activityRunning}>
    <MediaSourceContext.Provider value={content.mediaSource}><ShareDraftReceiver {...sharedDraft} />
      <KeyboardAvoidingView
        className={cn(stylesClasses.screen, "bg-background")}
        behavior="padding">
        <ChatHeader
          newChat={newChatActive}
          drawerDisabled={newChatActive && Boolean(newChat?.busy)}
          connectionStatus={header.connection.status}
          conversation={header.conversation}
          insetsTop={insets.top}
          onStopConversation={actions.handleStopConversation}
          onToggleConversationMode={() => void actions.toggleConversationMode()}
          conversationModeAvailable={canToggleConversationMode(header.connection.status, header.conversation.active, composer.isSpeechInputAvailable, composer.chatPreferences.voiceWakeMode)}
          onOpenSessionMenu={() => { Keyboard.dismiss(); actions.setSessionMenuVisible(true); }}
          onOpenSessionSheet={() => actions.setSessionSheetVisible(true)}
          onSwitchSession={actions.switchSession}
          palette={palette}
          selectedSession={header.selectedSession}
          voiceTargetTitle={header.voiceTargetTitle}
          voiceWorking={header.voiceWorking}
          voiceTranscriptRows={header.voiceTranscriptRows}
          voicePendingPermissions={header.voicePendingPermissions}
          voicePendingQuestions={header.voicePendingQuestions}
          onReplyToPermission={actions.replyToPermission}
          onReplyToQuestion={actions.replyToQuestion}
          onRejectQuestion={actions.rejectQuestion}
        />

        <View className="flex-1">
        <GestureDetector gesture={sessionSwipe}>
        <View collapsable={false} className={cn(stylesClasses.screen, "bg-background")}
          style={newChatActive ? [StyleSheet.absoluteFill, { opacity: 0 }] : undefined}
          aria-hidden={newChatActive} importantForAccessibility={newChatActive ? 'no-hide-descendants' : 'auto'}
          pointerEvents={newChatActive ? 'none' : 'auto'}>
        <ConnectionStatusBanner />

        <View className={cn(stylesClasses.chatArea)}>
          <TranscriptList
            positions={presentation}
            positionKey={`scroll:${JSON.stringify([content.workspaceId, content.currentSessionId])}`}
            sessionIdentity={content.sessionIdentity}
            reserveBottomSpace={Boolean(progressAction)}
            activityRunning={content.activityRunning}
            activityStatusLabel={content.activityStatusLabel}
            connection={header.connection}
            copiedMessageId={content.copiedMessageId}
            currentSessionId={content.currentSessionId}
            transcriptRows={content.transcriptRows}
            flatTranscript={composer.chatPreferences.flatTranscript === true}
            hasMessages={content.hasTranscriptMessages || Boolean(content.activeSession?.revert)}
            hasOlderMessages={content.transcriptPaging.hasOlder}
            isBootstrappingChat={content.isBootstrappingChat}
            isLoadingOlderMessages={content.transcriptPaging.isLoadingOlder}
            isRefreshingMessages={content.isRefreshingMessages}
            modelLabels={content.modelLabels}
            onCopyMessage={handleCopyMessage}
            onQuoteMessage={actions.handleQuoteMessage}
            onForkMessage={handleForkMessage}
            onLoadOlderMessages={() => {
              if (!content.currentSessionId || content.transcriptPaging.isLoadingOlder || !content.transcriptPaging.hasOlder) return;
              void content.transcriptPaging.loadOlder(content.currentSessionId).catch(() => undefined);
            }}
            onOpenSubagent={content.openSubagent}
            onRetryTranscript={() => { void content.retryTranscript(); }}
            onRevertMessage={handleRevertMessage}
            onSelectStarterPrompt={handleSelectStarterPrompt}
            onToggleSpeak={handleToggleSpeak}
            palette={palette}
            pendingInteractions={content.pendingInteractions}
            speakingMessageId={content.speakingMessageId}
            transcriptFontSize={normalizeTranscriptFontSize(composer.chatPreferences.transcriptFontSize)}
            transcriptReadError={content.transcriptReadError}
          />
          <ChangesOverlay
            changesVisible={!newChatActive && content.changesVisible && !content.awaitingUserInput}
            connection={header.connection}
            currentDiffScope={content.currentDiffScope}
            currentDiffs={content.currentDiffs}
            currentSessionId={content.currentSessionId}
            diffCount={content.diffCount}
            diffDetails={content.diffDetails}
            diffTurns={content.diffTurns}
            expandedDiffId={content.expandedDiffId}
            onCloseChanges={() => actions.setChangesVisible(false)}
            onExpandDiff={actions.setExpandedDiffId}
            onSelectDiffMessage={actions.selectDiffMessage}
            onSelectDiffScope={actions.setDiffScope}
            palette={palette}
            selectedDiffMessageId={content.selectedDiffMessageId}
          />
          <SideQuestionOverlay
            sideQuestion={newChatActive ? undefined : overlay.sideQuestion}
            onClose={actions.closeSideQuestion}
            fontSize={normalizeTranscriptFontSize(composer.chatPreferences.transcriptFontSize)}
          />
          <PendingInteractions
            changesVisible={content.changesVisible && !content.awaitingUserInput}
            currentPendingPermissions={content.currentPendingPermissions}
            currentPendingQuestions={content.currentPendingQuestions}
            currentTodos={content.currentTodos}
            dialogsVisible={!newChatActive && !header.conversation.active}
            onCloseProgress={() => actions.setProgressVisible(false)}
            onRejectQuestion={(requestId) => actions.rejectQuestion(requestId).catch((error) => { actions.setSendFeedback(error instanceof Error ? error.message : t('chat:view.couldNotRejectQuestion')); throw error; })}
            onReplyToPermission={(requestId, reply) => actions.replyToPermission(requestId, reply).catch((error) => { actions.setSendFeedback(error instanceof Error ? error.message : t('chat:view.couldNotReplyPermission')); })}
            onReplyToQuestion={(requestId, answers) => actions.replyToQuestion(requestId, answers).catch((error) => { actions.setSendFeedback(error instanceof Error ? error.message : t('chat:view.couldNotAnswerQuestion')); throw error; })}
            palette={palette}
            progressAction={progressAction}
            progressVisible={!newChatActive && content.progressVisible}
          />
        </View>

        {overlay.sendErrorMessage ? (
          <Card className={cn(stylesClasses.sendErrorCard)} style={[{ backgroundColor: withAlpha(palette.danger, 0x14 / 255) }]}><CardContent className={cn(stylesClasses.sendErrorContent)}><Text className={cn("text-destructive")} variant="description">{t('chat:view.actionFailed')}</Text><Text selectable className={cn("text-foreground")} variant="label">{overlay.sendErrorMessage}</Text><View className={cn(stylesClasses.sendErrorActions)}>
                {overlay.hasFailedInput ? <Button onPress={actions.recoverFailedInput} variant="ghost"><Text>{t('chat:view.restoreFailedInput')}</Text></Button> : null}
                <Button onPress={() => {
                  void Clipboard.setStringAsync(actions.buildSendErrorDetails()).then(() => actions.setCopiedMessageId('__send-error__'));
                }} variant="ghost"><Text>{t('chat:view.copyDetails')}</Text></Button>
                <Button onPress={() => {
                  actions.setSendFeedback(undefined);
                  actions.dismissFailedInput();
                  actions.clearPromptError();
                }} variant="ghost"><Text>{t('common:actions.dismiss')}</Text></Button>
              </View></CardContent></Card>
        ) : null}

        {overlay.approvals.mcpAuth ? (
          <Card className={cn(stylesClasses.sendErrorCard)} style={[{ backgroundColor: withAlpha(palette.warning, 0x14 / 255) }]}><CardContent className={cn(stylesClasses.sendErrorContent)}><Text className={cn("text-warning")} variant="description">{t('chat:approvals.mcpAuthTitle')}</Text><Text selectable className={cn("text-foreground")} variant="label">{t('chat:approvals.mcpAuthNeeded', { name: overlay.approvals.mcpAuth.mcpName })}</Text><View className={cn(stylesClasses.sendErrorActions)}>
                <Button onPress={() => {
                  const url = overlay.approvals.mcpAuth?.url;
                  if (url) {
                    void Linking.openURL(url).catch(() => undefined);
                  }
                }} variant="ghost"><Icon name={"open-in-new"} size={20} /><Text>{t('chat:approvals.openAuthLink')}</Text></Button>
                <Button onPress={overlay.approvals.dismissMcpAuth} variant="ghost"><Text>{t('common:actions.dismiss')}</Text></Button>
              </View></CardContent></Card>
        ) : null}

        <SessionStateNotice />
        <SessionMovedNotice moved={content.movedSession} onOpen={actions.handleOpenMovedSession} />
        {content.activeSession?.revert ? (
          <RevertNotice
            busy={content.isCancelingRevert}
            onCancel={() => {
              const sessionId = content.currentSessionId;
              if (!sessionId) return;
              void actions.handleCancelRevert(sessionId).catch((error) => actions.setSendFeedback(error instanceof Error ? error.message : t('chat:view.couldNotRestore')));
            }}
          />
        ) : null}
        <PendingPrompts
          key={content.currentSessionId}
          cancelingId={content.cancelingPromptId}
          copiedId={content.copiedPromptId}
          editingId={content.editingPromptId}
          promotingId={content.promotingPromptId}
          onCancel={(prompt) => {
            void actions.handleCancelPendingPrompt(prompt).catch((error) => actions.setSendFeedback(error instanceof Error ? error.message : t('chat:view.couldNotCancelPending')));
          }}
          onCopy={actions.handleCopyPendingPrompt}
          onEdit={(prompt) => { void actions.handleEditQueuedPrompt(prompt); }}
          onPromote={(prompt) => {
            void actions.handlePromotePrompt(prompt).catch((error) => actions.setSendFeedback(error instanceof Error ? error.message : t('chat:view.couldNotSend')));
          }}
          prompts={content.pendingPrompts}
        />
        <ChatComposer
          key={JSON.stringify([composer.composerOrigin.owner, content.currentSessionId,
            content.currentPendingPermissions.map((item) => item.id), content.currentPendingQuestions.map((item) => item.id)])}
          attachments={composer.attachments}
          composerOrigin={composer.composerOrigin}
          onReplaceAttachment={composer.onReplaceAttachment}
          quotes={composer.quotes}
          onRemoveQuote={composer.onRemoveQuote}
          workspaceMismatch={content.workspaceMismatch}
          autoApproveAvailable={composer.serverCapabilities.autoApprove}
          hasSession={composer.hasSession}
          unattendedState={composer.unattendedState}
          unattendedAvailable={composer.unattendedAvailable}
          unattendedUnavailableReason={composer.unattendedUnavailableReason}
          onPrepareUnattended={composer.onPrepareUnattended}
          onApplyUnattended={composer.onApplyUnattended}
          availableAgents={composer.availableAgents}
          agentsLoading={composer.agentsLoading}
          selectedAgent={composer.selectedAgent}
          chatPreferences={composer.chatPreferences}
          connectionStatus={header.connection.status}
          conversation={header.conversation}
          currentSessionId={content.currentSessionId}
          commands={composer.commands}
          draft={composer.draft}
          isSpeechInputAvailable={composer.isSpeechInputAvailable}
          isSpeechInputListening={composer.isSpeechInputListening}
          isSpeechInputStarting={composer.isSpeechInputStarting}
          isStoppingSession={composer.isStoppingSession}
          onAttach={(source, anchor) => { if (!content.workspaceMismatch) void actions.handleAttach(source, anchor); }}
          onAgentSelect={composer.onAgentSelect}
          onDraftChange={(value) => { setPendingNewChatSend(undefined); actions.handleDraftChange(value); }}
          isV2={composer.isV2}
          suggestions={composer.suggestions}
          suggestionsActive={composer.suggestionsActive && !content.workspaceMismatch}
          suggestionsSearching={composer.suggestionsSearching}
          suggestionsError={composer.suggestionsError}
          onSuggestionSelect={actions.handleSuggestionSelect}
          onSelectionChange={actions.handleSelectionChange}
          shellMode={composer.shellMode && !content.workspaceMismatch}
          focusRequest={composer.focusRequest}
          onRemoveAttachment={(index) => {
            actions.setSendFeedback(undefined);
            actions.setAttachments((current) => current.filter((_, itemIndex) => itemIndex !== index));
          }}
          onSend={() => {
            if (!composer.showSendAction) {
              void actions.handleAbort();
              return;
            }

            setPendingNewChatSend(undefined);
            void actions.handleSendPrompt();
          }}
          onSetAutoApprove={(enabled) => {
            actions.setSendFeedback(undefined);
            void actions.setAutoApprove(enabled).catch((error) => actions.setSendFeedback(error instanceof Error ? error.message : t('chat:view.couldNotUpdateAutoApprove')));
          }}
          onToggleRecording={() => void actions.handleToggleRecording()}
          palette={palette}
          selectedAgentLabel={composer.selectedAgentLabel}
          showSendAction={composer.showSendAction}
          selectedVariant={composer.selectedVariant}
          selectedModelId={composer.selectedModelId}
          selectedModelFallbackLabel={composer.selectedModelFallbackLabel}
          onModelSelect={actions.handleModelSelect}
          autoRoutingEnabled={composer.autoRoutingEnabled}
          autoRoutingAvailable={composer.autoRoutingAvailable}
          onAutoRoutingChange={composer.onAutoRoutingChange}
          visibleModels={composer.visibleModels}
        />
        </View>
        </GestureDetector>
        {newChat ? (
          <View className="flex-1" style={newChatActive ? undefined : { display: 'none' }} aria-hidden={!newChatActive}>
            <NewChatDraft state={newChat} active={isFocused && newChatActive && !overlay.sessionMenuVisible}
              onChange={(draft) => setNewChat((current) => current && { ...current, draft })}
              onStateChange={(updater) => setNewChat((current) => current && updater(current))}
              onDestinationChange={(picked, createdPath) => setNewChat((current) => current && { ...current, picked, createdPath })}
              onBusyChange={(busy) => setNewChat((current) => current && { ...current, busy })}
              onCreated={({ draft, attachments, ...submission }) => {
                setPresentationValue(presentation, composerDraftKey(submission.scope, submission.sessionId), {
                  draft, attachments, context: [], quotes: [],
                });
                setPendingNewChatSend(submission);
                setNewChat(undefined);
              }}
              onClose={() => setNewChat(undefined)}
            />
          </View>
        ) : null}
        </View>
      </KeyboardAvoidingView>

      <ChatLibrary
        visible={overlay.sessionMenuVisible}
        onClose={() => actions.setSessionMenuVisible(false)}
        onSessionOpened={() => setNewChat((current) => current?.draft.trim() ? { ...current, active: false } : undefined)}
        onNewChat={() => {
          actions.setSessionMenuVisible(false);
          Keyboard.dismiss();
          setPendingNewChatSend(undefined);
          setNewChat((current) => current ? { ...current, active: true } : {
            origin: { connectionId: focus?.connectionId, checkoutPath: focus?.projectPath, project: header.activeProject },
            draft: '', attachments: [], active: true,
          });
        }}
      />
      <ChatSessionSheet
        key={content.sessionIdentity}
        visible={overlay.sessionSheetVisible}
        sessionIdentity={content.sessionIdentity}
        title={header.selectedSession?.title || t('chat:header.untitledChat')}
        session={header.selectedSession}
        sessionId={content.currentSessionId}
        contextLimit={header.contextModel?.contextLimit}
        contextTokens={header.contextTokens}
        latestAssistantTurnUsage={header.latestAssistantTurnUsage}
        usage={header.currentUsage}
        canExport={composer.isV2}
        canUseArtifacts={composer.isV2}
        canImport={composer.isV2}
        canReviewChanges={!content.workspaceMismatch && !content.awaitingUserInput}
        diffCount={content.diffCount}
        diffs={content.currentDiffs}
        diffAdditions={content.diffAdditions}
        diffDeletions={content.diffDeletions}
        onOpenChanges={() => {
          actions.setChangesVisible(true);
          void actions.refreshDiffs().catch(() => undefined);
        }}
        messages={content.currentMessages}
        hasOlder={content.transcriptPaging.hasOlder}
        loadingOlder={content.transcriptPaging.isLoadingOlder}
        onLoadOlder={() => {
          if (!content.currentSessionId || content.transcriptPaging.isLoadingOlder || !content.transcriptPaging.hasOlder) return;
          void content.transcriptPaging.loadOlder(content.currentSessionId).catch(() => undefined);
        }}
        onClose={() => actions.setSessionSheetVisible(false)}
      />
      <Feedback duration={1800} open={Boolean(content.copiedMessageId)} onOpenChange={() => (() => actions.setCopiedMessageId(undefined))()}>{content.copiedMessageId === '__send-error__' ? t('chat:view.errorDetailsCopied') : t('chat:view.messageCopied')}</Feedback>
      <Feedback duration={overlay.voiceRecoveryAction === 'none' ? 3200 : 6000} action={overlay.voiceRecoveryAction === 'none' ? undefined : {
          label: overlay.voiceRecoveryAction === 'open-settings' ? t('common:actions.openSettings') : t('common:actions.retry'),
          onPress: actions.handleVoiceRecovery,
        }} open={Boolean(header.conversation.feedback || overlay.voiceFeedback)} onOpenChange={() => (() => {
          actions.setSendFeedback(undefined);
          actions.setVoiceFeedback(undefined);
          actions.clearConversationFeedback();
        })()}>{header.conversation.feedback || overlay.voiceFeedback}</Feedback>
    </MediaSourceContext.Provider>
    </ChatBackgroundWork>
  );
}


// Subscribe to incoming shares separately from the transcript. Only the chat
// route consumes a confirmed receipt and appends it to the draft.
function ShareDraftReceiver({ connectionScope, projectPath, sessionId, apply }: ReturnType<typeof useChatViewController>['sharedDraft']) {
  const pathname = usePathname();
  const { pending, busy, consumeShared } = useSharedInput();
  useEffect(() => {
    if (!pending || pathname !== '/' || !sessionId || !projectPath) return;
    const payload = consumeShared({ connectionScope, projectPath, sessionId });
    if (payload) apply(payload);
  }, [apply, busy, connectionScope, consumeShared, pathname, pending, projectPath, sessionId]);
  return null;
}
