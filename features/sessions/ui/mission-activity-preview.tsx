import type { ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';

import type { MissionStatsHours } from '@/features/sessions/model/mission-stats';
import { formatTokenCount } from '@/shared/presentation/usage';
import type { SessionStatsSeries } from '@/shared/server-data/session-stats';
import { Icon } from '@/shared/ui/icon';
import { Skeleton } from '@/shared/ui/skeleton';
import { Text } from '@/shared/ui/text';
import { usePalette } from '@/shared/ui/theme/use-palette';
import { MissionContributionChart } from './mission-contribution-chart';

export function MissionActivityPreview({ hours, series, loading, onOpen, contributions, showCharts }: {
  hours: MissionStatsHours;
  series?: SessionStatsSeries;
  loading: boolean;
  onOpen: () => void;
  contributions: ComponentProps<typeof MissionContributionChart>;
  showCharts: boolean;
}) {
  const { t, i18n } = useTranslation('chat');
  const palette = usePalette();
  const buckets = series?.buckets.slice(-8) ?? [];
  const max = Math.max(1, ...buckets.map(({ tokens }) => tokens));
  const range = hours <= 24 ? `${hours}h` : `${hours / 24}d`;
  const total = series ? formatTokenCount(series.total.tokens, i18n.resolvedLanguage || i18n.language) : '—';
  return <View className="flex-1 min-h-0 gap-2 rounded-control border border-border bg-card p-3" testID="mission-activity-preview">
    <Pressable accessibilityRole="button" accessibilityLabel={`${t('mission.activity')}, ${total} ${t('mission.metricTotal.tokens')}, ${range}`}
      className="min-h-target flex-row items-center justify-between gap-2" onPress={onOpen} testID="mission-activity-open">
      <View className="min-w-0 flex-1">
        <Text variant="label" className="font-semibold text-foreground">{t('mission.activity')}</Text>
        <View className="flex-row items-baseline gap-1">
          <Text variant="title" className="text-primary">{loading && !series ? '…' : total}</Text>
          <Text variant="description" className="text-muted-foreground">{t('mission.metricTotal.tokens')}</Text>
        </View>
      </View>
      <View className="flex-row items-center gap-1">
        <Text variant="description" className="text-muted-foreground">{range}</Text>
        <Icon name="chevron-right" size={18} color={palette.muted} />
      </View>
    </Pressable>
    {showCharts ? <>
      <View className="h-14 flex-row items-end gap-1 px-1" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {loading && !series ? Array.from({ length: 8 }, (_, index) => <Skeleton key={index} className="flex-1 rounded-t-sm" style={{ height: `${30 + index % 4 * 15}%` }} />)
          : buckets.map((bucket, index) => <View key={index} className="flex-1 rounded-t-sm" style={{ height: `${Math.max(3, bucket.tokens / max * 100)}%`, backgroundColor: palette.tint }} />)}
      </View>
      <MissionContributionChart {...contributions} compact />
    </> : null}
  </View>;
}
