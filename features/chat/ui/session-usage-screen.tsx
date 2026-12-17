import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';

import { contextUtilization } from '@/features/chat/model/context-utilization';
import { UpdateBlockingSheet as OverlaySheet } from '@/features/updates/index';
import { getFormatLocale } from '@/shared/i18n/index';
import { formatEstimatedCost, formatTokenCount, type SessionUsage } from '@/shared/presentation/usage';
import { Icon } from '@/shared/ui/icon';
import { Progress } from '@/shared/ui/progress';
import { Text } from '@/shared/ui/text';

export function SessionUsageScreen({ usage, latestAssistantTurnUsage, contextLimit, contextTokens, onClose }: {
  usage: SessionUsage; latestAssistantTurnUsage?: SessionUsage; contextLimit?: number; contextTokens?: number; onClose: () => void;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState<string[]>([]);
  const progress = contextUtilization(contextTokens, contextLimit);
  const cost = (value: number) => formatEstimatedCost(value, 'USD', getFormatLocale());
  const costLabel = usage.completeness?.cost === false || usage.costStatus === 'pricing-unavailable'
    ? t('chat:header.pricingUnavailable') : cost(usage.cost);
  return <OverlaySheet visible fullScreen title={t('chat:header.sessionUsage')} testID="session-usage-overlay" onClose={onClose}>
    <View className="gap-5">
      <View className="gap-2">
        <Text variant="title">{t('chat:header.contextUtilization')}</Text>
        {progress === undefined ? <Text className="text-muted-foreground">{t('chat:header.contextUnavailable')}</Text> : <>
          <Text accessibilityLabel={t('chat:header.contextPercent', { percent: Math.round(progress * 100) })}>{Math.round(progress * 100)}%</Text>
          <Progress value={progress * 100} />
          <Text className="text-muted-foreground">{t('chat:header.inputTokens', { used: formatTokenCount(contextTokens!), limit: formatTokenCount(contextLimit!) })}</Text>
        </>}
      </View>
      <View className="gap-2">
        <Text variant="title">{t('chat:header.sessionUsage')}</Text>
        <Text accessibilityLabel={usage.completeness?.cost === false || usage.costStatus === 'pricing-unavailable' ? costLabel : `${usage.cost} USD`}>{costLabel}</Text>
        <Text className="text-muted-foreground">{t('chat:sessionActions.costNote')}</Text>
        {usage.completeness && (!usage.completeness.cost || !usage.completeness.tokens) ? <Text className="text-muted-foreground">{t('chat:header.partialTotals')}</Text> : null}
        {latestAssistantTurnUsage ? <Text>{latestAssistantTurnUsage.costStatus === 'pricing-unavailable'
          ? t('chat:header.lastResponsePricing') : t('chat:header.lastResponseCost', { cost: cost(latestAssistantTurnUsage.cost) })}</Text> : null}
      </View>
      {usage.completeness?.breakdown === false ? <Text className="text-muted-foreground">{t('chat:header.partialBreakdown')}</Text> : null}
      {usage.completedSteps === 0 ? <Text className="text-muted-foreground">{t('chat:header.noSteps')}</Text> : null}
      {usage.providers.map((provider) => <View key={provider.providerId} className="gap-2 border-t border-border pt-3">
        <Text variant="title">{provider.providerId}</Text>
        {provider.models.map((model) => {
          const key = JSON.stringify([provider.providerId, model.modelId]);
          const open = expanded.includes(key);
          const modelCost = model.costStatus === 'pricing-unavailable' ? t('chat:header.includedOrUnpriced') : cost(model.cost);
          const tokens = { input: formatTokenCount(model.inputTokens), output: formatTokenCount(model.outputTokens),
            reasoning: formatTokenCount(model.reasoningTokens), cacheRead: formatTokenCount(model.cacheReadTokens),
            cacheWrite: formatTokenCount(model.cacheWriteTokens), steps: model.completedSteps };
          return <View key={key} className="gap-1">
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setExpanded((old) =>
              open ? old.filter((item) => item !== key) : [...old, key])} className="min-h-target flex-row items-center gap-2">
              <View className="flex-1"><Text>{model.modelId}</Text>
                <Text className="text-muted-foreground" accessibilityLabel={model.costStatus === 'pricing-unavailable' ? modelCost : `${model.cost} USD`}>{modelCost}</Text>
              </View>
              <Icon name={open ? 'chevron-up' : 'chevron-down'} />
            </Pressable>
            {open ? <Text selectable className="text-muted-foreground">{t('chat:header.modelTokens', tokens)}</Text> : null}
          </View>;
        })}
      </View>)}
    </View>
  </OverlaySheet>;
}
