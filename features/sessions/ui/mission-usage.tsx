import { UpdateBlockingSheet as OverlaySheet } from '@/features/updates/index';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, useWindowDimensions, View } from 'react-native';

import { getFormatLocale } from '@/shared/i18n/index';
import type { useMissionUsage } from '../state/use-mission-usage';
import { formatTimestamp } from '@/shared/presentation/format';
import { formatEstimatedCost } from '@/shared/presentation/usage';
import type { UsageBudget, UsageLimits, UsageMeter } from '@/shared/protocol/services/usage-limits-service';
import { clampUsagePercent } from '@/shared/presentation/usage-limits';
import { Button } from '@/shared/ui/button';
import { cn } from '@/shared/ui/cn';
import { Icon } from '@/shared/ui/icon';
import { Progress } from '@/shared/ui/progress';
import { Text } from '@/shared/ui/text';

function MeterRow({ label, meter }: { label: string; meter: UsageMeter }) {
  const { t } = useTranslation('chat');
  const used = clampUsagePercent(meter.percent);
  return <View className={cn("gap-1")}>
    <View className={cn("flex-row items-center justify-between gap-2")}>
      <Text className={cn("text-foreground")} variant="description">{label}</Text>
      <Text className={cn("text-foreground")} variant="description">{t('usage.used', { percent: used })}</Text>
    </View>
    <Progress value={used} />
    <Text className={cn("text-muted-foreground")} variant="label">
      {[meter.limited ? t('usage.limited') : t('usage.remaining', { percent: 100 - used }),
        t('usage.resets', { time: formatTimestamp(meter.resetsAt) })].join(' · ')}
    </Text>
  </View>;
}

function BudgetCard({ budget }: { budget: UsageBudget }) {
  const { t } = useTranslation('chat');
  const locale = getFormatLocale();
  const cost = (value: number) => formatEstimatedCost(value, 'USD', locale);
  const details = [
    budget.scope === 'combined' || budget.shared ? t('usage.sharedBudget') : t('usage.yourBudget'),
    budget.per === 'model' ? t('usage.perModel') : undefined,
    budget.coverage === 'models' ? t('usage.modelsCovered') : t('usage.allUsage'),
  ].filter(Boolean).join(' · ');
  return <View className={cn("gap-1 border-border border-b pb-2")} testID="usage-budget">
    <Text className={cn("text-foreground")} variant="title">{details}</Text>
    <Text className={cn("text-foreground")} variant="description">{cost(budget.spent)} / {cost(budget.limit)} · {t('usage.resets', { time: formatTimestamp(budget.resetsAt) })}</Text>
    {budget.vendors.length ? <Text className={cn("text-muted-foreground")} variant="label">{t('usage.vendors', { vendors: budget.vendors.join(', ') })}</Text> : null}
    {budget.models.map((model) => <Text key={`${model.providerId}/${model.modelId}`} className={cn("text-muted-foreground")} variant="label">
      {model.spent === undefined ? model.name : `${model.name} · ${cost(model.spent)}`}
    </Text>)}
  </View>;
}

const GO_WINDOWS = ['rolling', 'weekly', 'monthly'] as const;

export function MissionUsageCard({ go, description, onOpen }: {
  go?: UsageLimits['go'];
  description?: string;
  onOpen?: () => void;
}) {
  const { t } = useTranslation('chat');
  const { fontScale } = useWindowDimensions();
  const accessibleSummary = go ? [t('usage.go'), ...GO_WINDOWS.map((key) => [
    t(`usage.${key}`), t('usage.used', { percent: go[key].percent }), go[key].limited && t('usage.limited'),
  ].filter(Boolean).join(', '))].join('; ') : description;
  const content = <>
    <View className="flex-row flex-wrap items-center justify-between gap-2">
      <Text variant="title">{t('usage.title')}</Text>
      {onOpen ? <View className="flex-row items-center gap-1">
        {go ? <Text variant="label" className="text-muted-foreground">{t('usage.go')}</Text> : null}
        <Icon name="chevron-right" size={16} />
      </View> : null}
    </View>
    {go ? <View className="gap-2">
      {GO_WINDOWS.map((key) => {
        const { limited, percent } = go[key];
        return <View key={key} className={cn('gap-1', fontScale < 1.5 && 'flex-row items-center gap-3')} testID={`mission-go-meter-${key}`}>
          <Text variant="description" className="text-muted-foreground" style={fontScale < 1.5 ? { flex: 1 } : undefined}>{t(`usage.${key}`)}</Text>
          <View style={fontScale < 1.5 ? { flex: 3 } : undefined}>
            <Progress value={clampUsagePercent(percent)} className="h-2" indicatorClassName={limited ? 'bg-warning' : 'bg-primary'} />
          </View>
          <Text variant="description" className={limited ? 'text-warning' : 'text-foreground'} style={fontScale < 1.5 ? { textAlign: 'right', minWidth: 42 } : undefined}>
            {new Intl.NumberFormat(getFormatLocale(), { style: 'percent', maximumFractionDigits: 2 }).format(percent / 100)}
          </Text>
          {limited ? <Text variant="label" className="text-warning">{t('usage.limited')}</Text> : null}
        </View>;
      })}
    </View> : description ? <Text variant="description" className="text-muted-foreground">{description}</Text> : null}
  </>;
  const style = 'min-h-target gap-2 rounded-control border border-border bg-card p-3';
  return onOpen ? <Pressable className={cn(style, 'active:bg-muted')} testID="mission-usage"
    accessibilityRole="button" accessibilityLabel={[t('usage.title'), accessibleSummary].filter(Boolean).join(', ')}
    onPress={onOpen}>{content}</Pressable>
    : <View className={style} testID="mission-usage">{content}</View>;
}

export function MissionUsage({ usage, open, onOpen, onClose }: {
  usage: ReturnType<typeof useMissionUsage>;
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation('chat');
  const { state, data, canOpen, canRefresh, refresh } = usage;
  const go = data?.go;
  const description = state === 'checking' || state === 'noServers' ? t(`mission.${state}`)
    : state !== 'ready' ? t(`usage.${state}`)
      : go ? undefined : t(data?.budgets.length ? 'usage.budgets' : 'usage.noLimits');
  return <>
    <MissionUsageCard go={go} description={description} onOpen={canOpen ? onOpen : undefined} />
    <OverlaySheet visible={open} fitContent title={t('usage.title')} testID="mission-usage-sheet" onClose={onClose}
      headerAction={<Button disabled={!canRefresh} accessibilityLabel={t('common:actions.refresh')} onPress={refresh} size="icon" variant="ghost"><Icon name="refresh" size={18} /></Button>}>
      <View className="gap-3">
        {state === 'checking' ? <ActivityIndicator size="small" accessibilityLabel={t('mission.checking')} /> : null}
        {state !== 'checking' && (!data || !data.go && !data.budgets.length) && description
          ? <Text variant="description" className="text-muted-foreground">{description}</Text> : null}
        {data?.workspace.name ? <Text variant="label" className="text-muted-foreground">{t('usage.account', { name: data.workspace.name })}</Text> : null}
        {go ? <View className="gap-3">
          <Text variant="title">{t('usage.go')}</Text>
          {GO_WINDOWS.map((key) => <MeterRow key={key} label={t(`usage.${key}`)} meter={go[key]} />)}
        </View> : null}
        {data?.budgets.length ? <View className="gap-2">
          <Text variant="title">{t('usage.budgets')}</Text>
          {data.budgets.map((budget) => <BudgetCard key={budget.id} budget={budget} />)}
        </View> : null}
      </View>
    </OverlaySheet>
  </>;
}
