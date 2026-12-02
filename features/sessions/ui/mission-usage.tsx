import { UpdateBlockingSheet as OverlaySheet } from '@/features/updates/index';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { getFormatLocale } from '@/shared/i18n/index';
import type { MissionOverview } from '../model/mission-control';
import { formatTimestamp } from '@/shared/presentation/format';
import { formatEstimatedCost } from '@/shared/presentation/usage';
import { requestStatus as getRequestStatus } from '@/shared/contracts/http-status';
import type { UsageBudget, UsageMeter } from '@/shared/protocol/services/usage-limits-service';
import { clampUsagePercent } from '@/shared/presentation/usage-limits';
import { Button } from '@/shared/ui/button';
import { cn } from '@/shared/ui/cn';
import { Icon } from '@/shared/ui/icon';
import { ListRow } from '@/shared/ui/list-row';
import { Progress } from '@/shared/ui/progress';
import { Text } from '@/shared/ui/text';
import { usePalette } from '@/shared/ui/theme/use-palette';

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

export function MissionUsage({ server, open, onOpenChange, showTrigger = true }: {
  server: MissionOverview['servers'][number] | undefined; open?: boolean; onOpenChange?: (open: boolean) => void; showTrigger?: boolean;
}) {
  const { t } = useTranslation('chat');
  const palette = usePalette();
  const [localVisible, setLocalVisible] = useState(false);
  const visible = open ?? localVisible;
  const setVisible = (value: boolean) => { setLocalVisible(value); onOpenChange?.(value); };
  const usage = server?.usage;
  const query = useQuery({
    queryKey: usage?.key ?? ['disabled', 'usage-limits'],
    queryFn: ({ signal }) => usage ? usage.read(signal) : Promise.resolve(null),
    enabled: visible && Boolean(usage) && (server?.phase === 'ready' || server?.phase === 'partial'),
    staleTime: 60_000,
    gcTime: 5 * 60_000,
  });
  if (!server || !usage || (server.phase !== 'ready' && server.phase !== 'partial')) return null;
  const status = query.isError ? getRequestStatus(query.error) : undefined;
  const errorKey = status === 404 || status === 405 ? 'unsupported'
    : status === 401 || status === 403 ? 'auth'
      : status === 503 ? 'unavailable' : 'failed';
  const data = query.data;
  return <>
    {showTrigger ? <ListRow testID="mission-usage" title={t('usage.title')} description={t('usage.description')}
      left={({ color }) => <Icon name="chart-donut" size={18} color={color} />}
      right={({ color }) => <Icon name="chevron-right" size={18} color={color} />}
      onPress={() => setVisible(true)} /> : null}
    <OverlaySheet visible={visible} title={t('usage.title')} testID="mission-usage-sheet" onClose={() => setVisible(false)}
      headerAction={<Button accessibilityLabel={t('common:actions.refresh')} onPress={() => void query.refetch()} size="icon" variant="ghost"><Icon name="refresh" size={18} color={palette.muted} /></Button>}>
      <View className={cn("gap-3")}>
        {query.isFetching && !data ? <ActivityIndicator size="small" /> : null}
        {query.isError ? <Text className={cn("text-muted-foreground")} variant="description">{t(`usage.${errorKey}`)}</Text> : null}
        {data === null ? <Text className={cn("text-muted-foreground")} variant="description">{t('usage.signedOut')}</Text> : null}
        {data ? <>
          {data.workspace.name ? <Text className={cn("text-muted-foreground")} variant="label">{t('usage.account', { name: data.workspace.name })}</Text> : null}
          {data.go ? <View className={cn("gap-3")}>
            <Text className={cn("text-foreground")} variant="title">{t('usage.go')}</Text>
            <MeterRow label={t('usage.rolling')} meter={data.go.rolling} />
            <MeterRow label={t('usage.weekly')} meter={data.go.weekly} />
            <MeterRow label={t('usage.monthly')} meter={data.go.monthly} />
          </View> : null}
          {data.budgets.length ? <View className={cn("gap-2")}>
            <Text className={cn("text-foreground")} variant="title">{t('usage.budgets')}</Text>
            {data.budgets.map((budget) => <BudgetCard key={budget.id} budget={budget} />)}
          </View> : null}
          {!data.go && !data.budgets.length ? <Text className={cn("text-muted-foreground")} variant="description">{t('usage.noLimits')}</Text> : null}
        </> : null}
      </View>
    </OverlaySheet>
  </>;
}
