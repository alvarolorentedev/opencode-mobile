import { useState } from 'react';
import { KeyboardAvoidingView, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';

import { ConversationConfirmation, ConversationWave } from '@/features/voice/index';
import type { ConversationConfirmationState, ConversationInputPhase, ConversationPhase } from '@/features/voice/index';
import { UpdateBlockingSheet } from '@/features/updates/index';
import { PendingInteractions } from '@/features/chat/ui/content/pending-interactions';
import { VoiceTranscriptWindow } from '@/features/chat/ui/content/voice-transcript-window';
import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { Spinner } from '@/shared/ui/spinner';
import { Text } from '@/shared/ui/text';
import { getColors } from '@/shared/ui/theme/theme';
import { useAppearance } from '@/shared/ui/theme/appearance-context';
import { useDismissOnBack } from '@/shared/ui/hooks/use-dismiss-on-back';
import type { TranscriptRow } from '@/shared/presentation/transcript';
import type { PendingPermission, PendingQuestion } from '@/shared/protocol/opencode/client';

export function ConversationOverlay({
  confirmation, connectionStatus, feedback, inputPhase, insetsTop, level, onStop, phase,
  sessionTitle, targetKey, wakePhrase, working, transcriptRows = [], currentPendingPermissions = [],
  currentPendingQuestions = [], onReplyToPermission, onReplyToQuestion, onRejectQuestion,
}: {
  confirmation?: ConversationConfirmationState;
  connectionStatus?: 'idle' | 'connecting' | 'connected' | 'error';
  feedback?: string;
  inputPhase: ConversationInputPhase;
  insetsTop: number;
  level: number;
  onStop: () => void;
  phase: ConversationPhase;
  sessionTitle: string;
  targetKey?: string;
  wakePhrase: string;
  working: boolean;
  transcriptRows?: Extract<TranscriptRow, { type: 'message' }>[];
  currentPendingPermissions?: PendingPermission[];
  currentPendingQuestions?: PendingQuestion[];
  onReplyToPermission?: (requestId: string, reply: 'once' | 'always' | 'reject') => Promise<void> | void;
  onReplyToQuestion?: (requestId: string, answers: any[]) => Promise<void> | void;
  onRejectQuestion?: (requestId: string) => Promise<void> | void;
}) {
  const { accent } = useAppearance();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const palette = getColors('dark', accent);
  const [sheet, setSheet] = useState<'help' | 'review'>();
  const [interactionError, setInteractionError] = useState<string>();
  const pending = currentPendingPermissions.length > 0 || currentPendingQuestions.length > 0;
  const disconnected = connectionStatus !== undefined && connectionStatus !== 'connected';
  const cue = pending ? t('chat:overlay.micPaused')
    : disconnected ? t(connectionStatus === 'connecting' ? 'chat:connectionStatus.connecting' : connectionStatus === 'error' ? 'chat:connectionStatus.error' : 'chat:connectionStatus.offline')
      : inputPhase === 'armed' ? t('chat:overlay.phaseArmed', { phrase: wakePhrase })
        : phase === 'speaking' ? t('chat:overlay.phaseSpeaking')
          : inputPhase === 'confirming' ? t('chat:overlay.phaseConfirming')
            : inputPhase === 'submitting' ? t('chat:overlay.phaseSubmitting')
              : t('chat:overlay.phaseListening');

  useDismissOnBack(true, () => {
    if (sheet) setSheet(undefined);
    else onStop();
  });

  async function replyPermission(id: string, reply: 'once' | 'always' | 'reject') {
    setInteractionError(undefined);
    try { await onReplyToPermission?.(id, reply); }
    catch (error) { setInteractionError(error instanceof Error ? error.message : t('chat:view.couldNotReplyPermission')); }
  }
  async function replyQuestion(id: string, answers: any[]) {
    setInteractionError(undefined);
    try { await onReplyToQuestion?.(id, answers); }
    catch (error) {
      setInteractionError(error instanceof Error ? error.message : t('chat:view.couldNotAnswerQuestion'));
      throw error;
    }
  }
  async function rejectQuestion(id: string) {
    setInteractionError(undefined);
    try { await onRejectQuestion?.(id); }
    catch (error) {
      setInteractionError(error instanceof Error ? error.message : t('chat:view.couldNotRejectQuestion'));
      throw error;
    }
  }

  return <KeyboardAvoidingView accessibilityViewIsModal testID="conversation-overlay" behavior="padding"
    style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, zIndex: 12, backgroundColor: palette.background,
      paddingTop: insetsTop + 16, paddingHorizontal: Math.max(20, insets.left, insets.right) }}>
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1 }} keyboardShouldPersistTaps="handled">
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
        <Text numberOfLines={2} variant="heading" style={{ flex: 1, color: palette.text, fontSize: 22 }}>{sessionTitle}</Text>
        <Button variant="ghost" size="icon" accessibilityLabel={t('chat:overlay.voiceCommands')} onPress={() => setSheet('help')}>
          <Icon name="help-circle-outline" size={24} color={palette.muted} />
        </Button>
      </View>
      <View style={{ alignItems: 'center', gap: 8, paddingVertical: 12 }}>
        {/* Fixed slots keep the cue and ribbon still while phases, transcript rows and confirmations change below. */}
        <View style={{ height: 56, alignSelf: 'stretch', justifyContent: 'center' }}>
          <Text numberOfLines={2} accessibilityLiveRegion="polite" variant="heading" style={{ color: pending || disconnected ? palette.muted : palette.tint, textAlign: 'center', fontSize: 22 }}>{cue}</Text>
        </View>
        <ConversationWave phase={pending || disconnected ? 'off' : phase} level={level} tint={palette.tint} accent={palette.accent} height={64} />
        <View style={{ height: 20, justifyContent: 'center' }}>
          {feedback ? <Text numberOfLines={1} accessibilityLiveRegion="polite" variant="description" style={{ color: palette.warning }}>{feedback}</Text>
            : working && !pending && !disconnected ? <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Spinner size="small" color={palette.tint} />
              <Text variant="description" style={{ color: palette.muted }}>{t('chat:overlay.working')}</Text>
            </View> : null}
        </View>
      </View>
      <View style={{ flexGrow: 1, justifyContent: 'flex-end', gap: 8 }}>
        {confirmation?.active ? <ConversationConfirmation key={confirmation.text} confirmation={confirmation} palette={palette} />
          : <VoiceTranscriptWindow key={targetKey} rows={transcriptRows} palette={palette} />}
        {pending ? <Button variant="outline" className="mt-2" onPress={() => setSheet('review')}>
          <Icon name="alert-outline" color={palette.warning} size={20} />
          <Text style={{ flex: 1, color: palette.text }}>{t('chat:overlay.approvalNeeded')}</Text>
          <Text style={{ color: palette.warning }}>{t('chat:overlay.reviewAction')}</Text>
        </Button> : null}
      </View>
    </ScrollView>
    <Button testID="conversation-end" variant="secondary" onPress={onStop}
      style={{ minHeight: 52, marginTop: 12, marginBottom: Math.max(insets.bottom, 16), backgroundColor: palette.surfaceAlt }}>
      <Icon name="phone-hangup" size={20} color={palette.danger} />
      <Text style={{ color: palette.text, fontWeight: '700' }}>{t('chat:overlay.endConversation')}</Text>
    </Button>
    <UpdateBlockingSheet visible={sheet === 'help'} title={t('chat:overlay.voiceCommands')} variant="actions" fitContent onClose={() => setSheet(undefined)}>
      <Text variant="description">{t('chat:voiceSupervision.help')}</Text>
    </UpdateBlockingSheet>
    <UpdateBlockingSheet visible={sheet === 'review' && pending} title={t('chat:overlay.approvalNeeded')} onClose={() => setSheet(undefined)}>
      <PendingInteractions changesVisible={false} currentPendingPermissions={currentPendingPermissions}
        currentPendingQuestions={currentPendingQuestions} currentTodos={[]} inline permissionVisible
        onCloseProgress={() => undefined} onReplyToPermission={replyPermission} onReplyToQuestion={replyQuestion}
        onRejectQuestion={rejectQuestion} palette={palette} progressVisible={false} />
      {interactionError ? <Text accessibilityRole="alert" style={{ color: palette.danger }}>{interactionError}</Text> : null}
    </UpdateBlockingSheet>
  </KeyboardAvoidingView>;
}
