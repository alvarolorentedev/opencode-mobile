import { UpdateBlockingSheet as OverlaySheet } from '@/features/updates/index';
import { cn } from '@/shared/ui/cn';
import { Text } from '@/shared/ui/text';
import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { APP_HEADER_TITLE_STYLE, ScreenHeader } from '@/shared/ui/screen-header';
import { Portal } from '@/shared/ui/portal';
import { Progress } from '@/shared/ui/progress';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';

import { Colors } from '@/shared/ui/theme/theme';
import { getFormatLocale } from '@/shared/i18n/index';
import type { Session } from '@/shared/protocol/opencode/types';
import { formatEstimatedCost, formatTokenCount, type SessionUsage } from '@/shared/presentation/usage';

import { ConversationOverlay } from '@/features/chat/ui/chat-overlay';
import { ChatWorkspaceContext } from '@/features/chat/ui/chat-workspace-context';
import { styles, stylesClasses } from '@/features/chat/ui/chat-view-styles';
import type { SessionSwipeDirection } from '@/features/chat/model/session-swipe';
import type { ConversationConfirmationState, ConversationInputPhase, ConversationPhase, ConversationReadbackPhase } from '@/features/voice/index';

type Palette = typeof Colors.light;

type ChatHeaderProps = {
  connectionStatus: 'idle' | 'connecting' | 'connected' | 'error';
  conversation: {
    active: boolean;
    confirmation?: ConversationConfirmationState;
    feedback?: string;
    inputPhase: ConversationInputPhase;
    latestHeardText?: string;
    level: number;
    phase: ConversationPhase;
    readbackPhase: ConversationReadbackPhase;
    wakePhrase: string;
  };
  voiceTargetTitle: string;
  voiceTranscriptRows?: any[];
  voicePendingPermissions?: any[];
  voicePendingQuestions?: any[];
  onReplyToPermission?: (requestId: string, reply: 'once' | 'always' | 'reject') => void;
  onReplyToQuestion?: (requestId: string, answers: any[]) => void;
  onRejectQuestion?: (requestId: string) => void;
  insetsTop: number;
  onStopConversation: () => void;
  onCreateSession: () => void;
  onOpenSessionMenu: () => void;
  onOpenSessionSheet: () => void;
  onSwitchSession: (direction: SessionSwipeDirection) => void;
  palette: Palette;
  selectedSession?: Session;
  contextLimit?: number;
  contextTokens?: number;
  latestAssistantTurnUsage?: SessionUsage;
  usage: SessionUsage;
};

export function ChatHeader({
  connectionStatus,
  conversation,
  voiceTargetTitle,
  contextLimit,
  contextTokens,
  insetsTop,
  onStopConversation,
  onCreateSession,
  onOpenSessionMenu,
  onOpenSessionSheet,
  onSwitchSession,
  palette,
  selectedSession,
  latestAssistantTurnUsage,
  usage,
  voiceTranscriptRows,
  voicePendingPermissions,
  voicePendingQuestions,
  onReplyToPermission,
  onReplyToQuestion,
  onRejectQuestion,
}: ChatHeaderProps) {
  const { t } = useTranslation();
  const formatCost = (value: number) => formatEstimatedCost(value, 'USD', getFormatLocale());
  const [usageVisible, setUsageVisible] = useState(false);
  // Android back is handled by ConversationOverlay while it is mounted.
  const usageLabel = usage.costStatus === 'pricing-unavailable' ? t('chat:header.pricingUnavailable') : t('chat:header.estimatedCost', { cost: formatCost(usage.cost) });
  const contextProgress = contextLimit && contextTokens !== undefined ? Math.min(contextTokens / contextLimit, 1) : undefined;
  const usageIcon = contextProgress === undefined
    ? 'circle-outline'
    : contextProgress <= 0.25
      ? 'circle-slice-1'
      : contextProgress <= 0.5
        ? 'circle-slice-2'
        : contextProgress <= 0.75
          ? 'circle-slice-3'
          : 'circle-slice-4';
  return (
    <>
      <ScreenHeader style={[styles.header, { backgroundColor: palette.surface }]}><View className={cn(stylesClasses.headerMain)}>
          <View className={cn(stylesClasses.headerSessionTextWrap)}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('chat:header.openChats', { title: selectedSession?.title || t('chat:header.untitledChat') })}
              accessibilityActions={[
                { name: 'decrement', label: t('chat:header.previousChat') },
                { name: 'increment', label: t('chat:header.nextChat') },
              ]}
              hitSlop={{ top: 6, left: 6, right: 6 }}
              onAccessibilityAction={(event) => {
                if (event.nativeEvent.actionName === 'increment') onSwitchSession('next');
                else if (event.nativeEvent.actionName === 'decrement') onSwitchSession('previous');
              }}
              onPress={onOpenSessionMenu}
              style={({ pressed }) => [styles.headerSessionAnchor, pressed && styles.headerSessionAnchorPressed]}>
              <View className={cn(stylesClasses.headerCopy)}>
                <View className={cn(stylesClasses.headerTitleRow)}>
                  <Text maxFontSizeMultiplier={1.5} numberOfLines={1} className={cn("text-foreground")} style={[styles.headerTitle, APP_HEADER_TITLE_STYLE]} variant="title">{selectedSession?.title || t('chat:header.untitledChat')}</Text>
                  <MaterialCommunityIcons name="chevron-down" size={20} color={palette.muted} />
                </View>
                <ChatWorkspaceContext />
              </View>
            </Pressable>
          </View>
        </View><View className={cn(stylesClasses.headerActions)}>
          <Button accessibilityLabel={t('chat:header.newChat')} onPress={onCreateSession} variant="ghost" size="icon"><Icon name={"plus"} size={24} /></Button>
          <Button onPress={() => setUsageVisible(true)} accessibilityLabel={t('chat:header.showUsage')} variant="ghost" size="icon"><Icon name={usageIcon} size={24} /></Button>
          <Button testID="chat-session-sheet-button" onPress={onOpenSessionSheet} accessibilityLabel={t('chat:header.sessionActions')} variant="ghost" size="icon"><Icon name={"dots-horizontal"} size={24} /></Button>
        </View></ScreenHeader>
      <Portal>{conversation.active ? (
          <ConversationOverlay
            confirmation={conversation.confirmation}
            connectionStatus={connectionStatus}
            feedback={conversation.feedback}
            inputPhase={conversation.inputPhase}
            insetsTop={insetsTop}
            latestUserText={conversation.latestHeardText}
            level={conversation.level}
            onStop={onStopConversation}
            phase={conversation.phase}
            readbackPhase={conversation.readbackPhase}
            sessionTitle={voiceTargetTitle}
            wakePhrase={conversation.wakePhrase}
            transcriptRows={voiceTranscriptRows}
            currentPendingPermissions={voicePendingPermissions}
            currentPendingQuestions={voicePendingQuestions}
            currentTodos={undefined}
            onReplyToPermission={onReplyToPermission}
            onReplyToQuestion={onReplyToQuestion}
            onRejectQuestion={onRejectQuestion}
          />
        ) : null}</Portal>
      <OverlaySheet visible={usageVisible} title={t('chat:header.sessionUsage')} testID="session-usage-overlay" fitContent onClose={() => setUsageVisible(false)}>
        <Text accessibilityLabel={usageLabel} className={cn("text-muted-foreground")} variant="label">{usageLabel}</Text>
        {usage.completeness && (!usage.completeness.cost || !usage.completeness.tokens) ? <Text className={cn("text-muted-foreground")} variant="label">{t('chat:header.partialTotals')}</Text> : null}
        {latestAssistantTurnUsage ? <Text className={cn("text-muted-foreground")} variant="label">{latestAssistantTurnUsage.costStatus === 'pricing-unavailable' ? t('chat:header.lastResponsePricing') : t('chat:header.lastResponseCost', { cost: formatCost(latestAssistantTurnUsage.cost) })}</Text> : null}
        <View className={cn(stylesClasses.usageProvider, "border-border")}>
          <View className={cn(stylesClasses.usageRow)}><Text className={cn("text-foreground")} variant="description">{t('chat:header.contextUtilization')}</Text><Text accessibilityLabel={contextProgress === undefined ? t('chat:header.contextUnavailable') : t('chat:header.contextPercent', { percent: Math.round(contextProgress * 100) })} className={cn("text-foreground")} variant="description">{contextProgress === undefined ? t('common:labels.unavailable') : `${Math.round(contextProgress * 100)}%`}</Text></View>
          {contextProgress === undefined ? <Text className={cn("text-muted-foreground")} variant="label">{t('chat:header.noContextLimit')}</Text> : <><View className={cn("h-2 overflow-hidden")}><Progress className={cn(stylesClasses.contextProgress)} value={(contextProgress) * 100}></Progress></View><Text className={cn("text-muted-foreground")} variant="label">{t('chat:header.inputTokens', { used: formatTokenCount(contextTokens || 0), limit: formatTokenCount(contextLimit || 0) })}</Text></>}
        </View>
        {usage.completeness?.breakdown === false ? <Text className={cn("text-muted-foreground")} variant="label">{t('chat:header.partialBreakdown')}</Text> : null}
        {usage.completedSteps === 0 ? <Text className={cn("text-muted-foreground")} variant="description">{t('chat:header.noSteps')}</Text> : null}
        {usage.providers.map((provider) => (
          <View key={provider.providerId} className={cn(stylesClasses.usageProvider, "border-border")}>
            <View className={cn(stylesClasses.usageRow)}><Text className={cn("text-foreground")} variant="description">{provider.providerId}</Text><Text className={cn("text-foreground")} variant="description">{provider.models.some((model) => model.costStatus === 'pricing-unavailable') ? t('chat:header.pricingUnavailable') : formatCost(provider.cost)}</Text></View>
            {provider.models.map((model) => (
              <View key={model.modelId} className={cn(stylesClasses.usageModel)}>
                <View className={cn(stylesClasses.usageRow)}><Text className={cn("text-foreground")} variant="description">{model.modelId}</Text><Text accessibilityLabel={t('chat:header.modelCostLabel', { model: model.modelId, cost: model.costStatus === 'pricing-unavailable' ? t('chat:header.pricingUnavailableLower') : formatCost(model.cost) })} className={cn("text-foreground")} variant="description">{model.costStatus === 'pricing-unavailable' ? t('chat:header.includedOrUnpriced') : formatCost(model.cost)}</Text></View>
                <Text accessibilityLabel={t('chat:header.modelTokensLabel', { input: formatTokenCount(model.inputTokens), output: formatTokenCount(model.outputTokens), reasoning: formatTokenCount(model.reasoningTokens), cacheRead: formatTokenCount(model.cacheReadTokens), cacheWrite: formatTokenCount(model.cacheWriteTokens), steps: model.completedSteps })} className={cn("text-muted-foreground")} variant="label">{t('chat:header.modelTokens', { input: formatTokenCount(model.inputTokens), output: formatTokenCount(model.outputTokens), reasoning: formatTokenCount(model.reasoningTokens), cacheRead: formatTokenCount(model.cacheReadTokens), cacheWrite: formatTokenCount(model.cacheWriteTokens), steps: model.completedSteps })}</Text>
              </View>
            ))}
          </View>
        ))}
      </OverlaySheet>
    </>
  );
}
