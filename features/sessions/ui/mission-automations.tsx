import { UpdateBlockingSheet as OverlaySheet } from '@/features/updates/index';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

import type { MissionOverview } from '../model/mission-control';
import { automationCanToggle, describeAutomationTrigger } from '../model/automations';
import { formatTimestamp } from '@/shared/presentation/format';
import { requestStatus as getRequestStatus } from '@/shared/contracts/http-status';
import type { AutomationSummary } from '@/shared/protocol/services/automation-service';
import { Button } from '@/shared/ui/button';
import { cn } from '@/shared/ui/cn';
import { Icon } from '@/shared/ui/icon';
import { ListRow } from '@/shared/ui/list-row';
import { Text } from '@/shared/ui/text';
import { usePalette } from '@/shared/ui/theme/use-palette';
import { useWorkspaces } from '@/runtime/workspace';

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

export function MissionAutomations({ server, open, onOpenChange, showTrigger = true }: {
  server: MissionOverview['servers'][number] | undefined; open?: boolean; onOpenChange?: (open: boolean) => void; showTrigger?: boolean;
}) {
  const { t } = useTranslation('chat');
  const palette = usePalette();
  const { navigate } = useWorkspaces();
  const cache = useQueryClient();
  const [localVisible, setLocalVisible] = useState(false);
  const visible = open ?? localVisible;
  const setVisible = (value: boolean) => { setLocalVisible(value); onOpenChange?.(value); };
  const [pendingId, setPendingId] = useState<string>();
  const [actionError, setActionError] = useState<string>();
  const [openFailed, setOpenFailed] = useState(false);
  const automations = server?.automations;
  const query = useQuery({
    queryKey: automations?.key ?? ['disabled', 'automations'],
    queryFn: ({ signal }) => automations ? automations.read(signal) : Promise.resolve([]),
    enabled: visible && Boolean(automations) && (server?.phase === 'ready' || server?.phase === 'partial'),
    staleTime: 30_000,
    gcTime: 5 * 60_000,
  });
  if (!server || !automations || (server.phase !== 'ready' && server.phase !== 'partial')) return null;
  const status = query.isError ? getRequestStatus(query.error) : undefined;
  const errorKey = status === 404 || status === 405 ? 'unsupported'
    : status === 403 ? 'disabled'
      : status === 401 ? 'auth'
        : status === 503 ? 'unavailable' : 'failed';
  const list = query.data ?? [];

  const toggle = async (automation: AutomationSummary) => {
    if (pendingId) return;
    setPendingId(automation.id);
    setActionError(undefined);
    try {
      const updated = await automations.setPaused(automation.id, automation.status === 'active');
      cache.setQueryData<AutomationSummary[]>(automations.key, (current = []) =>
        current.map((item) => item.id === updated.id ? updated : item));
    } catch {
      setActionError(t('automations.pauseFailed'));
    } finally {
      setPendingId(undefined);
    }
  };

  return <>
    {showTrigger ? <ListRow testID="mission-automations" title={t('automations.title')} description={t('automations.description')}
      left={({ color }) => <Icon name="calendar-clock" size={18} color={color} />}
      right={({ color }) => <Icon name="chevron-right" size={18} color={color} />}
      onPress={() => setVisible(true)} /> : null}
    <OverlaySheet visible={visible} title={t('automations.title')} testID="mission-automations-sheet" onClose={() => setVisible(false)}
      headerAction={<Button accessibilityLabel={t('common:actions.refresh')} onPress={() => void query.refetch()} size="icon" variant="ghost"><Icon name="refresh" size={18} color={palette.muted} /></Button>}>
      <View className={cn("gap-2")}>
        {query.isFetching && !query.data ? <ActivityIndicator size="small" /> : null}
        {query.isError ? <Text className={cn("text-muted-foreground")} variant="description">{t(`automations.${errorKey}`)}</Text> : null}
        {actionError ? <Text className={cn("text-destructive")} variant="label">{actionError}</Text> : null}
        {openFailed ? <Text className={cn("text-destructive")} variant="label">{t('automations.openFailed')}</Text> : null}
        {!query.isError && !query.isFetching && !list.length ? <Text className={cn("text-muted-foreground")} variant="description">{t('automations.empty')}</Text> : null}
        {list.map((automation) => <View key={automation.id} className={cn("gap-1 border-border border-b pb-2")} testID="automation-row">
          <Text className={cn("text-foreground")} numberOfLines={2} variant="title">{automation.name}</Text>
          <Text className={cn("text-muted-foreground")} variant="description">{summary(automation, t)}</Text>
          <View className={cn("flex-row flex-wrap justify-end gap-1")}>
            {automation.sessionId ? <Button onPress={() => {
              setOpenFailed(false);
              void navigate({ connectionId: server.id, projectPath: automation.directory, sessionId: automation.sessionId! }).catch(() => setOpenFailed(true));
            }} size="sm" variant="ghost"><Text>{t('automations.openSession')}</Text></Button> : null}
            {automationCanToggle(automation) ? (pendingId === automation.id
              ? <ActivityIndicator size="small" color={palette.muted} />
              : <Button disabled={Boolean(pendingId)} onPress={() => void toggle(automation)} size="sm" variant="ghost"><Text>{t(automation.status === 'active' ? 'automations.pause' : 'automations.resume')}</Text></Button>) : null}
          </View>
        </View>)}
      </View>
    </OverlaySheet>
  </>;
}
