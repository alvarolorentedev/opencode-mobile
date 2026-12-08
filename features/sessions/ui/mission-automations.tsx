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
import { ListRow } from '@/shared/ui/list-row';
import { Text } from '@/shared/ui/text';
import { AutomationCreateSheet } from './automation-create-sheet';
import { AutomationDetailSheet } from './automation-detail-sheet';

function summary(automation: AutomationSummary, t: TFunction<'chat'>) {
  return [
    describeAutomationTrigger(automation.trigger, t),
    t(`automations.status.${automation.status}`),
    automation.nextDueAt === undefined ? undefined : t('automations.next', { time: formatTimestamp(automation.nextDueAt) }),
    automation.lastRunAt ? t('automations.last', { time: formatTimestamp(automation.lastRunAt) }) : undefined,
    automation.lastOutcome ? t(`automations.outcome.${automation.lastOutcome}`) : undefined,
    t('automations.runs', { count: automation.runCount }),
  ].filter(Boolean).join(' · ');
}

export function MissionAutomations({ inventory, onOpen, scope, onClose }: {
  inventory: ReturnType<typeof useMissionAutomations>;
  onOpen: (target: SessionTarget) => Promise<boolean>;
  scope?: { connectionId?: string; directory?: string };
  onClose: () => void;
}) {
  const { t } = useTranslation('chat');
  const { groups, count, refresh, canRefresh, toggle } = inventory;
  const [pendingKey, setPendingKey] = useState<string>();
  const [actionError, setActionError] = useState<string>();
  const [expanded, setExpanded] = useState(false);
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<{ serverId: string; automation: AutomationSummary }>();
  const [detail, setDetail] = useState<import('@/shared/protocol/services/automation-service').AutomationDetail>();
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<unknown>();
  const multiple = groups.length > 1;
  const canCreate = groups.some(({ state, server }) => state === 'ready' && server.automations?.create);
  const selectedSummary = selected && (groups.find(({ server }) => server.id === selected.serverId)?.rows.find(({ id }) => id === selected.automation.id) ?? selected.automation);
  const openDetail = (server: typeof groups[number]['server'], automation: AutomationSummary) => {
    setSelected({ serverId: server.id, automation });
    setDetail(undefined);
    setDetailError(undefined);
    setDetailLoading(true);
    void inventory.getDetail(server, automation.id).then(setDetail).catch(setDetailError).finally(() => setDetailLoading(false));
  };
  const closeDetail = () => { setSelected(undefined); setDetail(undefined); setDetailError(undefined); };

  const renderGroups = (active: boolean) => groups.map(({ server, state, rows }) => {
    const items = rows.filter(({ status }) => (status === 'active') === active);
    if (!items.length && (state === 'ready' || !active)) return null;
    return <View key={server.id} className="gap-1">
      {multiple ? <Text variant="title">{server.name}</Text> : null}
      {state === 'checking' ? <Text variant="description" className="text-muted-foreground">{t('mission.checking')}</Text>
        : state !== 'ready' ? <Text variant="description" className="text-muted-foreground">{t(`automations.${state}`)}</Text> : null}
      {items.map((automation) => {
        const key = JSON.stringify([server.id, automation.id]);
        return <View key={key} className="border-border border-b pb-2" testID="automation-row">
          <ListRow title={automation.name} description={summary(automation, t)} onPress={() => openDetail(server, automation)}
            right={(props) => <Icon {...props} name="chevron-right" size={18} />} />
          <View className="flex-row flex-wrap justify-end gap-1 px-3">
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

  return <>
    <OverlaySheet visible={!creating && !selected} fitContent title={t('automations.title')} testID="mission-automations-sheet" onClose={onClose}
      headerAction={<View className="flex-row items-center gap-1">
        <Button disabled={!canRefresh} accessibilityLabel={t('common:actions.refresh')} onPress={refresh} size="icon" variant="ghost"><Icon name="refresh" size={18} /></Button>
        <Button accessibilityLabel={t('automations.newTitle')} disabled={!canCreate} onPress={() => setCreating(true)} size="icon" variant="ghost"><Icon name="plus" size={18} /></Button>
      </View>}>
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
    </OverlaySheet>
    {creating ? <AutomationCreateSheet inventory={inventory} scope={scope} onClose={() => setCreating(false)} onCreated={(serverId, created) => {
      setCreating(false);
      setSelected({ serverId, automation: created.summary });
      setDetail(created.detail);
      setDetailError(undefined);
    }} /> : null}
    {selected && selectedSummary ? <AutomationDetailSheet connectionId={selected.serverId} serverName={groups.find(({ server }) => server.id === selected.serverId)?.server.name ?? selected.serverId}
      summary={selectedSummary} detail={detail} loading={detailLoading} error={detailError} onRefresh={() => {
        const server = groups.find(({ server }) => server.id === selected.serverId)?.server;
        if (!server) return;
        setDetailLoading(true); setDetailError(undefined);
        void inventory.getDetail(server, selected.automation.id, true).then(setDetail).catch(setDetailError).finally(() => setDetailLoading(false));
      }} onOpen={onOpen} onToggle={() => inventory.toggle(groups.find(({ server }) => server.id === selected.serverId)!.server, selectedSummary)}
      onDelete={async () => { await inventory.remove(groups.find(({ server }) => server.id === selected.serverId)!.server, selectedSummary); closeDetail(); }} onClose={closeDetail} /> : null}
  </>;
}
