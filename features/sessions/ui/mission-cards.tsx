import { Pressable, useWindowDimensions, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { usePluginSessionOwners } from '@/features/sessions/state/use-plugin-session-owners';
import { mergePluginSessionOwners, pluginSessionOwnerKey } from '@/shared/contracts/plugin-session-owner';

import { MISSION_FILTERS, type MissionFilter } from '@/shared/contracts/mission-control';
import { formatRelativeTime } from '@/shared/presentation/format';
import { Badge } from '@/shared/ui/badge';
import { cn } from '@/shared/ui/cn';
import { Icon } from '@/shared/ui/icon';
import { Text } from '@/shared/ui/text';
import { usePalette } from '@/shared/ui/theme/use-palette';
import type { MissionRow } from '@/features/sessions/model/mission-control';

const SUMMARY_TILES = [...MISSION_FILTERS, 'automations'] as const;

export function MissionSummary({ counts, onOpen, onOpenAutomations }: {
  counts: Record<typeof SUMMARY_TILES[number], string | number>;
  onOpen: (status: MissionFilter) => void;
  onOpenAutomations: () => void;
}) {
  const { t, i18n } = useTranslation('chat');
  const { fontScale } = useWindowDimensions();
  const palette = usePalette();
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
  const locale = i18n.resolvedLanguage || i18n.language;
  const numbers = new Intl.NumberFormat(locale);
  const compactNumbers = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 0 });

  return <View testID="mission-summary" className="flex-row overflow-hidden rounded-control border border-border bg-secondary">
    {SUMMARY_TILES.map((key, index) => {
      const count = counts[key];
      const fullCount = typeof count === 'number' ? numbers.format(count) : undefined;
      const shown = typeof count === 'number' && count >= 1000 ? compactNumbers.format(count) : fullCount ?? count;
      const name = fullCount === undefined ? `${labels[key]}, ${t('mission.unknown')}`
        : key === 'automations' ? t('automations.activeCount', { value: fullCount }) : `${fullCount} ${labels[key]}`;
      return <Pressable key={key}
        testID={key === 'automations' ? 'mission-automations' : key === 'running' ? 'mission-background' : `mission-status-${key}`}
        className={cn('min-h-target min-w-target flex-1 items-center justify-center gap-1 border-s px-0.5 py-1 active:bg-muted',
          index > 0 ? 'border-border' : 'border-transparent', fontScale < 1.5 && 'flex-row')}
        accessibilityRole="button"
        accessibilityLabel={name}
        onPress={key === 'automations' ? onOpenAutomations : () => onOpen(key)}>
        <Icon name={icons[key]} size={16} color={colors[key]} />
        <Text variant="description" className="max-w-full shrink font-medium tabular-nums" numberOfLines={1}>{shown}</Text>
      </Pressable>;
    })}
  </View>;
}

export function MissionSessionRow({ row, error, busy, progress, onOpen }: {
  row: MissionRow; error?: boolean; busy?: boolean; progress?: { completed: number; total: number }; onOpen: () => void;
}) {
  const { t } = useTranslation('chat');
  const palette = usePalette();
  const pluginOwners = usePluginSessionOwners();
  const owner = mergePluginSessionOwners(pluginOwners[pluginSessionOwnerKey(row.target.connectionId, row.target.sessionId)]);
  const badges = [...owner.badges, row.permission && t('mission.permission'), row.question && t('mission.question'),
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
