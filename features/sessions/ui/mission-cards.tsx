import { useState } from 'react';
import { Pressable, useWindowDimensions, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { MISSION_FILTERS, type MissionFilter } from '@/shared/contracts/mission-control';
import { formatRelativeTime } from '@/shared/presentation/format';
import { Badge } from '@/shared/ui/badge';
import { cn } from '@/shared/ui/cn';
import { Icon } from '@/shared/ui/icon';
import { Text } from '@/shared/ui/text';
import { usePalette } from '@/shared/ui/theme/use-palette';
import type { MissionRow } from '@/features/sessions/model/mission-control';

const SUMMARY_TILES = [...MISSION_FILTERS, 'automations'] as const;
const AUTOMATION_WEIGHT = 1.35;
const CELL_PADDING = 12;

export function MissionSummary({ counts, onOpen, onOpenAutomations }: {
  counts: Record<typeof SUMMARY_TILES[number], string | number>;
  onOpen: (status: MissionFilter) => void;
  onOpenAutomations: () => void;
}) {
  const { t, i18n } = useTranslation('chat');
  const { fontScale } = useWindowDimensions();
  const palette = usePalette();
  const [width, setWidth] = useState(0);
  const [labelWidths, setLabelWidths] = useState<Record<string, number>>({});
  const icons = {
    attention: 'alert-outline', running: 'play-outline', failed: 'close-circle-outline',
    completed: 'check-circle-outline', automations: 'calendar-clock',
  } as const;
  const colors = {
    attention: palette.warning, running: palette.tint, failed: palette.danger,
    completed: palette.success, automations: palette.text,
  };
  const labels = {
    attention: t('mission.attentionShort'), running: t('mission.running'), failed: t('mission.failed'),
    completed: t('mission.done'), automations: t('automations.title'),
  };
  const measureKey = (key: typeof SUMMARY_TILES[number]) => `${fontScale}:${labels[key]}`;
  const cellWidth = (width - 2) / (MISSION_FILTERS.length + AUTOMATION_WEIGHT);
  const labeled = SUMMARY_TILES.every((key) => {
    const measured = labelWidths[measureKey(key)];
    const available = cellWidth * (key === 'automations' ? AUTOMATION_WEIGHT : 1);
    return measured !== undefined && measured + CELL_PADDING + 1 <= available;
  });
  const locale = i18n.resolvedLanguage || i18n.language;

  return <View testID="mission-summary" className="flex-row overflow-hidden rounded-control border border-border bg-secondary"
    onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}>
    {/* Measure the unwrapped labels in the actual native or web font without taking up strip space. */}
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden
      style={{ position: 'absolute', top: 0, start: 0, width: 2048, flexDirection: 'row', opacity: 0 }}>
      {SUMMARY_TILES.map((key) => {
        const measurement = measureKey(key);
        return <Text key={measurement} variant="label" onLayout={({ nativeEvent }) => {
          const measured = Math.ceil(nativeEvent.layout.width);
          setLabelWidths((current) => current[measurement] === measured ? current : { ...current, [measurement]: measured });
        }}>{labels[key]}</Text>;
      })}
    </View>
    {SUMMARY_TILES.map((key, index) => {
      const count = counts[key];
      const shown = typeof count === 'number' && count >= 1000
        ? new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 0 }).format(count) : count;
      return <Pressable key={key}
        testID={key === 'automations' ? 'mission-automations' : key === 'running' ? 'mission-background' : `mission-status-${key}`}
        className={cn('min-h-target min-w-target basis-0 items-center justify-center gap-0.5 py-1.5 active:bg-muted',
          index > 0 && 'border-s border-border')}
        style={{ flexGrow: labeled && key === 'automations' ? AUTOMATION_WEIGHT : 1, paddingHorizontal: labeled ? CELL_PADDING / 2 : 2 }}
        accessibilityRole="button"
        accessibilityLabel={key === 'automations' ? t('automations.activeCount', { value: count }) : `${count} ${labels[key]}`}
        onPress={key === 'automations' ? onOpenAutomations : () => onOpen(key)}>
        <View className="max-w-full flex-row items-center justify-center gap-1">
          <Icon name={icons[key]} size={16} color={colors[key]} />
          <Text variant="label" className="shrink" numberOfLines={1} style={{ color: colors[key] }}>{shown}</Text>
        </View>
        {labeled ? <Text variant="label" numberOfLines={1} className="text-center text-muted-foreground" testID={`mission-tile-label-${key}`}>{labels[key]}</Text> : null}
      </Pressable>;
    })}
  </View>;
}

export function MissionSessionRow({ row, error, busy, progress, onOpen }: {
  row: MissionRow; error?: boolean; busy?: boolean; progress?: { completed: number; total: number }; onOpen: () => void;
}) {
  const { t } = useTranslation('chat');
  const palette = usePalette();
  const badges = [row.permission && t('mission.permission'), row.question && t('mission.question'),
    row.status === 'running' && row.retrying && t('mission.retrying'), row.stale && t('mission.lastKnown')].filter(Boolean);
  const title = row.title || t('library.untitledChat');
  const location = [row.server, [row.project, row.worktree].filter(Boolean).join(' / '), row.agent, row.model].filter(Boolean).join(' · ');
  const when = formatRelativeTime(row.updatedAt);
  return <Pressable testID="mission-session-row" className="min-h-target flex-row items-center gap-2 border-border border-b py-3"
    accessibilityRole="button"
    accessibilityLabel={[title, t(`mission.${row.status}`), ...badges, location, when,
      progress && t('mission.progress', progress), error && t('mission.openFailed')].filter(Boolean).join(', ')}
    accessibilityState={{ busy, disabled: busy }} disabled={busy} onPress={onOpen}>
    {row.status === 'attention' ? <Icon name={row.permission ? 'shield-outline' : 'help-circle-outline'} size={24} color={palette.warning} /> : null}
    <View className="flex-1 min-w-0 gap-1">
      <Text variant="title">{title}</Text>
      {badges.length ? <View className="flex-row flex-wrap gap-1.5">
        {badges.map((badge) => <Badge key={String(badge)} variant="outline"><Text style={{ color: row.status === 'attention' ? palette.warning : palette.muted }}>{badge}</Text></Badge>)}
      </View> : null}
      <Text variant="description" className="text-muted-foreground">{location}</Text>
      {progress ? <Text variant="description" className="text-muted-foreground">{t('mission.progress', progress)}</Text> : null}
      {error ? <Text variant="description" style={{ color: palette.danger }}>{t('mission.openFailed')}</Text> : null}
    </View>
    <View className="flex-row items-center gap-1">
      <Text variant="description" className="text-muted-foreground">{when}</Text><Icon name="chevron-right" size={20} color={palette.muted} />
    </View>
  </Pressable>;
}
