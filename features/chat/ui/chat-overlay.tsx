import { cn } from '@/shared/ui/cn';
import { Text } from '@/shared/ui/text';
import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { useTranslation } from 'react-i18next';
import { KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';

import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ConversationConfirmation , ConversationWave } from '@/features/voice/index';
import { Fonts, getColors } from '@/shared/ui/theme/theme';
import { useAppearance } from '@/shared/ui/theme/appearance-context';
import { useDismissOnBack } from '@/shared/ui/hooks/use-dismiss-on-back';
import type { ConversationConfirmationState, ConversationInputPhase, ConversationPhase, ConversationReadbackPhase } from '@/features/voice/index';
import type { ActivityGroup, TranscriptRow } from '@/shared/presentation/transcript';
import { ActivityGroupRow } from '@/features/chat/ui/cards/activity-group';
import { PendingInteractions } from '@/features/chat/ui/content/pending-interactions';
import type { PendingPermission, PendingQuestion } from '@/shared/protocol/opencode/client';
import type { Todo } from '@/shared/protocol/opencode/types';
import { useState } from 'react';

const PHASE_LABEL_KEYS = {
  off: 'chat:overlay.phaseOff',
  armed: 'chat:overlay.phaseArmed',
  listening: 'chat:overlay.phaseListening',
  confirming: 'chat:overlay.phaseConfirming',
  submitting: 'chat:overlay.phaseSubmitting',
  waiting: 'chat:overlay.phaseWaiting',
  speaking: 'chat:overlay.phaseSpeaking',
} as const;

export function ConversationOverlay({
  confirmation,
  connectionStatus,
  feedback,
  inputPhase,
  insetsTop,
  latestUserText,
  level,
  onStop,
  phase,
  readbackPhase,
  sessionTitle,
  wakePhrase,
  transcriptRows,
  currentPendingPermissions,
  currentPendingQuestions,
  currentTodos,
  onReplyToPermission,
  onReplyToQuestion,
  onRejectQuestion,
}: {
  confirmation?: ConversationConfirmationState;
  connectionStatus?: 'idle' | 'connecting' | 'connected' | 'error';
  feedback?: string;
  inputPhase: ConversationInputPhase;
  insetsTop: number;
  latestUserText?: string;
  level: number;
  onStop: () => void;
  phase: ConversationPhase;
  readbackPhase: ConversationReadbackPhase;
  sessionTitle: string;
  wakePhrase: string;
  transcriptRows?: TranscriptRow[];
  currentPendingPermissions?: PendingPermission[];
  currentPendingQuestions?: PendingQuestion[];
  currentTodos?: Todo[];
  onReplyToPermission?: (requestId: string, reply: 'once' | 'always' | 'reject') => Promise<void> | void;
  onReplyToQuestion?: (requestId: string, answers: any[]) => Promise<void> | void;
  onRejectQuestion?: (requestId: string) => Promise<void> | void;
}) {
  const { accent } = useAppearance();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { height, fontScale } = useWindowDimensions();
  // Conversation mode retains its dark surface with the selected accent.
  const palette = getColors('dark', accent);
  const disconnected = connectionStatus !== undefined && connectionStatus !== 'connected';
  const phaseLabel = disconnected
    ? t(connectionStatus === 'connecting' ? 'chat:connectionStatus.connecting' : connectionStatus === 'error' ? 'chat:connectionStatus.error' : 'chat:connectionStatus.offline')
    : t(PHASE_LABEL_KEYS[phase], { phrase: wakePhrase });
  const steerHint = !disconnected && inputPhase === 'armed' && readbackPhase === 'waiting';
  const waveHeight = Math.min(170, Math.max(56, (height - insetsTop - insets.bottom) / (fontScale > 1.3 ? 8 : 5)));

  const activityRows = (transcriptRows ?? []).filter((row) => row.type === 'activity') as { key: string; type: 'activity'; group: ActivityGroup }[];
  const pendingPermissions = currentPendingPermissions ?? [];
  const pendingQuestions = currentPendingQuestions ?? [];
  const todos = currentTodos ?? [];
  const hasActivity = activityRows.length > 0;
  const hasPending = pendingPermissions.length > 0 || pendingQuestions.length > 0;
  const activityGroup = {
    key: 'conversation-activity',
    kind: 'activity' as const,
    items: activityRows.flatMap((row) => row.group.items),
    tools: activityRows.flatMap((row) => row.group.tools).reduce<{ name: string; count: number }[]>((tools, tool) => {
      const existing = tools.find((entry) => entry.name === tool.name);
      if (existing) existing.count += tool.count;
      else tools.push({ name: tool.name, count: tool.count });
      return tools;
    }, []),
    callCount: activityRows.reduce((count, row) => count + row.group.callCount, 0),
    status: activityRows.some((row) => row.group.status === 'error')
      ? 'error' as const
      : activityRows.some((row) => row.group.status === 'running')
        ? 'running' as const
        : 'idle' as const,
  };

  const [detailsOpen, setDetailsOpen] = useState(false);
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set());
  useDismissOnBack(true, () => {
    if (expandedKeys.size > 0) {
      setExpandedKeys(new Set());
      return;
    }
    if (detailsOpen) {
      setDetailsOpen(false);
      return;
    }
    onStop();
  });

  return (
    <KeyboardAvoidingView accessibilityViewIsModal behavior="padding" testID="conversation-overlay" style={[styles.overlay, { backgroundColor: palette.background, paddingTop: insetsTop + 22, paddingLeft: Math.max(insets.left, 22), paddingRight: Math.max(insets.right, 22) }]}>
      <ScrollView className={cn(stylesClasses.scroll)} contentContainerStyle={styles.content}>
        <View className={cn(stylesClasses.header)}>
          <Text className={cn("text-muted-foreground")} style={[styles.eyebrow]} variant="description">{t('chat:overlay.conversationMode')}</Text>
          <Text className={cn("text-muted-foreground")} style={[styles.eyebrow]} variant="label">{t('chat:voiceSupervision.targetLabel')}</Text>
          <Text numberOfLines={2} className={cn("text-foreground")} style={[styles.title]} variant="display">{sessionTitle}</Text>
          <Text className={cn("text-muted-foreground")} variant="description">{t('chat:voiceSupervision.help')}</Text>
        </View>

        <View className={cn(stylesClasses.hero)}>
          <View className={cn(stylesClasses.meta)}>
            <Text accessibilityLiveRegion="polite" style={[styles.phase, { color: disconnected ? palette.warning : palette.tint }]} variant="display">{phaseLabel}</Text>
            {!disconnected && phase === 'listening' ? (
              <Text className={cn(stylesClasses.hint, "text-muted-foreground")} variant="body">{t('chat:overlay.listeningHint')}</Text>
            ) : null}
          </View>
          <ConversationWave phase={disconnected ? 'off' : phase} level={level} tint={palette.tint} accent={palette.accent} height={waveHeight} />
          {feedback ? <Text accessibilityLiveRegion="polite" className={cn(stylesClasses.hint, "text-warning")} variant="description">{feedback}</Text> : null}
        </View>

        {confirmation?.active ? (
          <ConversationConfirmation key={confirmation.text} confirmation={confirmation} palette={palette} />
        ) : (
          <View className={cn(stylesClasses.snippet)}>
            <Text className={cn("text-muted-foreground")} style={[styles.eyebrow]} variant="label">{t('chat:overlay.lastHeard')}</Text>
            <Text className={cn(stylesClasses.heard, "text-foreground")} variant="body">{latestUserText?.trim() || t('chat:overlay.startSpeaking')}</Text>
          </View>
        )}

        {detailsOpen ? (
          <View testID="conversation-activity-details" className={cn(stylesClasses.details)}>
            {activityRows.map((row) => (
              <ActivityGroupRow
                key={row.group.key}
                expanded={expandedKeys.has(row.group.key)}
                flat={false}
                fontSize={14}
                group={row.group}
                onExpandedChange={(expanded) => setExpandedKeys((current) => {
                  const next = new Set(current);
                  if (expanded) next.add(row.group.key);
                  else next.delete(row.group.key);
                  return next;
                })}
                palette={palette}
              />
            ))}
            <PendingInteractions
              changesVisible={false}
              currentPendingPermissions={pendingPermissions}
              currentPendingQuestions={pendingQuestions}
              currentTodos={todos}
              onCloseProgress={() => undefined}
              onRejectQuestion={async (requestId) => { await onRejectQuestion?.(requestId); }}
              onReplyToPermission={async (requestId, reply) => { await onReplyToPermission?.(requestId, reply); }}
              onReplyToQuestion={async (requestId, answers) => { await onReplyToQuestion?.(requestId, answers); }}
              palette={palette}
              progressVisible={false}
            />
          </View>
        ) : null}
      </ScrollView>

      <View testID="conversation-footer" className={cn(stylesClasses.footer)} style={{ paddingBottom: Math.max(insets.bottom, 20) }}>
        {steerHint ? <Text className={cn(stylesClasses.hint, "text-muted-foreground")} variant="description">{t('chat:overlay.steerHint', { phrase: wakePhrase })}</Text> : null}
        {hasActivity ? (
          <Pressable
            testID="conversation-activity"
            accessibilityRole="button"
            accessibilityState={{ expanded: detailsOpen }}
            onPress={() => setDetailsOpen((value) => !value)}
          >
            <ActivityGroupRow
              expanded={detailsOpen}
              flat={false}
              fontSize={14}
              group={activityGroup}
              headerOnly
              onExpandedChange={() => undefined}
              palette={palette}
            />
          </Pressable>
        ) : hasPending ? (
          <Pressable
            testID="conversation-activity"
            accessibilityRole="button"
            accessibilityState={{ expanded: detailsOpen }}
            onPress={() => setDetailsOpen((value) => !value)}
            style={({ pressed }) => [styles.activityCard, { borderColor: palette.border, backgroundColor: pressed ? palette.surfaceAlt : palette.surface }]}
          >
            <Icon name="message-alert-outline" size={18} color={palette.tint} />
            <Text numberOfLines={1} className={cn(stylesClasses.activityLabel, "text-foreground")} variant="description">
              {t('chat:cards.respondToContinue')}
            </Text>
            <View className={cn(stylesClasses.spacer)} />
            <Icon name={detailsOpen ? 'chevron-down' : 'chevron-right'} size={16} color={palette.muted} />
          </Pressable>
        ) : null}
        <Button testID="conversation-end" onPress={onStop} variant="default" className={cn(stylesClasses.endContent, "bg-primary")} ><Icon name={"phone-hangup"} size={20} color={palette.background} /><Text className={cn(stylesClasses.endLabel, "text-background")}>{t('chat:overlay.endConversation')}</Text></Button>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFill, zIndex: 12 },
  content: { flexGrow: 1, width: '100%', maxWidth: 600, alignSelf: 'center' },
  eyebrow: { letterSpacing: 2, textTransform: 'uppercase' },
  title: { fontFamily: Fonts.display, fontWeight: '700' },
  phase: { fontFamily: Fonts.display, fontWeight: '700', textAlign: 'center' },
  activityCard: { alignItems: 'center', borderRadius: 12, borderWidth: 1, flexDirection: 'row', gap: 8, minHeight: 44, paddingHorizontal: 12, paddingVertical: 8 },
});

const stylesClasses = {
  "scroll": "flex-1",
  "header": "gap-2",
  "hero": "grow justify-center items-center gap-8 py-8",
  "meta": "items-center gap-3 w-full",
  "hint": "text-center",
  "snippet": "gap-3 pb-8",
  "heard": "text-[20px] leading-[29px]",
  "footer": "gap-4.5 pt-4.5 w-full max-w-150 self-center",
  "endContent": "min-h-13.5",
  "endLabel": "font-bold text-[16px] shrink",
  "details": "gap-2 pb-4",
  "activityLabel": "shrink",
  "spacer": "flex-1 min-w-0",
} as const;
