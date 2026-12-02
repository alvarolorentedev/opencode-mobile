import { UpdateBlockingSheet as OverlaySheet } from '@/features/updates/index';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';

import { automationCanToggle, describeAutomationTrigger } from '../model/automations';
import type { useMissionAutomations } from '../state/use-mission-automations';
import { formatTimestamp } from '@/shared/presentation/format';
import type { AutomationSummary } from '@/shared/protocol/services/automation-service';
import type { SessionTarget } from '@/shared/contracts/workspace';
import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { Text } from '@/shared/ui/text';

function summary(automation: AutomationSummary, t: TFunction<'chat'>) {
  return [
    describeAutomationTrigger(automation.trigger, t),
    t(`automations.status.${automation.status}`),
    automation.nextDueAt ? t('automations.next', { time: formatTimestamp(automation.nextDueAt) }) : undefined,
    automation.lastRunAt ? t('automations.last', { time: formatTimestamp(automation.lastRunAt) }) : undefined,
    automation.lastOutcome ? t(`automations.outcome.${automation.lastOutcome}`) : undefined,
    t('automations.runs', { count: automation.runCount }),
  ].filter(Boolean).join(' · ');
}

export function MissionAutomations({ inventory, onOpen, onClose }: {
  inventory: ReturnType<typeof useMissionAutomations>;
  onOpen: (target: SessionTarget) => Promise<boolean>;
  onClose: () => void;
}) {
  const { t } = useTranslation('chat');
  const { groups, count, refresh, canRefresh, toggle } = inventory;
  const [pendingKey, setPendingKey] = useState<string>();
  const [actionError, setActionError] = useState<string>();
  const [expanded, setExpanded] = useState(false);
  const multiple = groups.length > 1;

  const renderGroups = (active: boolean) => groups.map(({ server, state, rows }) => {
    const items = rows.filter(({ status }) => (status === 'active') === active);
    if (!items.length && (state === 'ready' || !active)) return null;
    return <View key={server.id} className="gap-1">
      {multiple ? <Text variant="title">{server.name}</Text> : null}
      {state === 'checking' ? <Text variant="description" className="text-muted-foreground">{t('mission.checking')}</Text>
        : state !== 'ready' ? <Text variant="description" className="text-muted-foreground">{t(`automations.${state}`)}</Text> : null}
      {items.map((automation) => {
        const key = JSON.stringify([server.id, automation.id]);
        return <View key={key} className="gap-1 border-border border-b pb-2" testID="automation-row">
          <Text variant="title">{automation.name}</Text>
          <Text variant="description" className="text-muted-foreground">{summary(automation, t)}</Text>
          <View className="flex-row flex-wrap justify-end gap-1">
            {automation.sessionId ? <Button size="sm" variant="ghost" onPress={() => {
              setActionError(undefined);
              void onOpen({ connectionId: server.id, projectPath: automation.directory, sessionId: automation.sessionId! })
                .then((opened) => { if (!opened) setActionError(t('automations.openFailed')); });
            }}><Text>{t('automations.openSession')}</Text></Button> : null}
            {automationCanToggle(automation) ? (pendingKey === key ? <ActivityIndicator size="small" />
              : <Button disabled={Boolean(pendingKey)} size="sm" variant="ghost" onPress={() => {
                if (pendingKey) return;
                setPendingKey(key);
                setActionError(undefined);
                void toggle(server, automation).catch(() => setActionError(t('automations.pauseFailed')))
                  .finally(() => setPendingKey(undefined));
              }}><Text>{t(automation.status === 'active' ? 'automations.pause' : 'automations.resume')}</Text></Button>) : null}
          </View>
        </View>;
      })}
    </View>;
  });

  return <OverlaySheet visible fitContent title={t('automations.title')} testID="mission-automations-sheet" onClose={onClose}
    headerAction={<Button disabled={!canRefresh} accessibilityLabel={t('common:actions.refresh')} onPress={refresh} size="icon" variant="ghost"><Icon name="refresh" size={18} /></Button>}>
    <View className="gap-2">
      {actionError ? <Text variant="label" accessibilityLiveRegion="polite" className="text-destructive">{actionError}</Text> : null}
      {!groups.length ? <Text variant="description" className="text-muted-foreground">{t('mission.noServers')}</Text> : null}
      {count === 0
        ? <Text variant="description" className="text-muted-foreground">{t('automations.noActive')}</Text> : null}
      {renderGroups(true)}
      {groups.some(({ rows }) => rows.some(({ status }) => status !== 'active')) ? <>
        <Pressable className="min-h-target flex-row items-center justify-between gap-2" accessibilityRole="button"
          accessibilityState={{ expanded }} onPress={() => setExpanded(!expanded)}>
          <Text variant="title" className="flex-1">{t('automations.inactive')}</Text>
          <Icon name={expanded ? 'chevron-up' : 'chevron-down'} size={18} />
        </Pressable>
        {expanded ? renderGroups(false) : null}
      </> : null}
    </View>
  </OverlaySheet>;
}
