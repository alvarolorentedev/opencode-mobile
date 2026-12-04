import { useState, type ReactNode } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { UpdateBlockingSheet as OverlaySheet } from '@/features/updates/index';
import type { SessionTarget } from '@/shared/contracts/workspace';
import { formatTimestamp } from '@/shared/presentation/format';
import { Button } from '@/shared/ui/button';
import { FieldDescription } from '@/shared/ui/text-field';
import { Icon } from '@/shared/ui/icon';
import { Text } from '@/shared/ui/text';
import type { AutomationDetail, AutomationSummary } from '@/shared/protocol/services/automation-service';
import { describeAutomationTrigger } from '../model/automations';

function value(value: unknown) {
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
}

function scheduledTime(timestamp: number, timezone: string) {
  try { return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: timezone }).format(timestamp); }
  catch { return `${formatTimestamp(timestamp)} UTC`; }
}

export function AutomationDetailSheet({ connectionId, serverName, summary, detail, loading, error, onRefresh, onOpen, onToggle, onDelete, onClose }: {
  connectionId: string;
  serverName: string;
  summary: AutomationSummary;
  detail?: AutomationDetail;
  loading: boolean;
  error?: unknown;
  onRefresh: () => void;
  onOpen: (target: SessionTarget) => Promise<boolean>;
  onToggle: () => Promise<void>;
  onDelete: () => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation('chat');
  const [advanced, setAdvanced] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string>();
  const targetSession = detail?.action.type === 'prompt' && detail.action.to.session
    ? detail.action.to.session : detail?.sessionID;

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setActionError(undefined);
    try { await action(); }
    catch (reason) { setActionError(reason instanceof Error ? reason.message : t('automations.actionFailed')); }
    finally { setBusy(false); }
  }

  const section = (title: string, children: ReactNode) => <View className="gap-2 border-border border-t py-3">
    <Text variant="title">{title}</Text>{children}
  </View>;
  const field = (label: string, content: unknown) => content === undefined || content === '' ? null : <View className="gap-1">
    <Text variant="label" className="text-muted-foreground">{label}</Text>
    <Text selectable>{typeof content === 'string' ? content : value(content)}</Text>
  </View>;
  const code = (label: string, content: unknown) => content === undefined ? null : <View className="gap-1">
    <Text variant="label" className="text-muted-foreground">{label}</Text>
    <Text selectable className="rounded-control bg-muted p-3 font-mono text-sm">{value(content)}</Text>
  </View>;
  const trigger = detail?.trigger;
  const triggerDescription = trigger?.type === 'at' ? trigger.at
    : trigger?.type === 'every' ? t('automations.triggerEvery', { every: trigger.every })
      : trigger?.type === 'cron' ? trigger.cron
        : trigger?.type === 'event' ? t('automations.triggerEvent', { server: trigger.server, event: trigger.event }) : undefined;

  return <OverlaySheet visible title={t('automations.details')} testID="automation-detail-sheet" onClose={onClose}
    headerAction={<Button disabled={loading} accessibilityLabel={t('common:actions.refresh')} onPress={onRefresh} size="icon" variant="ghost"><Icon name="refresh" size={18} /></Button>}>
    <ScrollView contentContainerStyle={{ gap: 8 }} keyboardShouldPersistTaps="handled">
      <View className="gap-1">
        <Text variant="title">{summary.name} · {t(`automations.status.${summary.status}`)}</Text>
        <Text variant="description" className="text-muted-foreground">{serverName} · {summary.directory}</Text>
      </View>
      {section(t('automations.schedule'), <>
        {field(t('automations.trigger'), triggerDescription ?? describeAutomationTrigger(summary.trigger, t))}
        {field(t('automations.timezone'), detail?.tz ?? summary.tz)}
        {field(t('automations.nextRun'), summary.nextDueAt === undefined ? undefined : scheduledTime(summary.nextDueAt, detail?.tz ?? summary.tz))}
        {field(t('automations.expiration'), detail?.expires === undefined ? t('automations.none') : scheduledTime(detail.expires, detail.tz))}
      </>)}
      {section(t('automations.action'), <>
        {field(t('automations.action'), detail?.action.type ?? summary.action)}
        {detail?.sessionID ? field(t('automations.creatingSession'), detail.sessionID) : null}
        {detail?.action.type === 'prompt' && detail.action.to.session ? field(t('automations.targetSession'), detail.action.to.session) : null}
        {detail?.action.type === 'prompt' && detail.action.to.subagent ? field(t('automations.subagent'), detail.action.to.subagent) : null}
        {detail?.action.type === 'prompt' ? code(t('automations.promptText'), detail.action.prompt) : null}
        {detail?.action.type === 'shell' ? code(t('automations.command'), detail.action.command) : null}
        {detail?.action.type === 'code' ? code(t('automations.program'), detail.action.code) : null}
        {targetSession ? <Button variant="ghost" onPress={() => void run(async () => {
          const opened = await onOpen({ connectionId, projectPath: detail?.directory ?? summary.directory, sessionId: targetSession });
          if (!opened) throw new Error(t('automations.openFailed'));
        })}><Text>{t('automations.openSession')}</Text></Button> : null}
      </>)}
      {section(t('automations.lastExecution'), <>
        <Text variant="description" className="text-muted-foreground">{summary.runCount === 0 && !summary.lastRunAt && !summary.lastOutcome
          ? t('automations.noRuns') : t('automations.runs', { count: summary.runCount })}</Text>
        {field(t('automations.last'), summary.lastRunAt === undefined ? undefined : scheduledTime(summary.lastRunAt, detail?.tz ?? summary.tz))}
        {field(t('automations.outcomeLabel'), summary.lastOutcome ? t(`automations.outcome.${summary.lastOutcome}`) : undefined)}
        {detail?.lastOutput ? code(t('automations.output'), detail.lastOutput) : null}
      </>)}
      <Pressable className="min-h-target flex-row items-center justify-between border-border border-t py-3" accessibilityRole="button"
        accessibilityState={{ expanded: advanced }} onPress={() => setAdvanced((value) => !value)}>
        <Text variant="title">{t('automations.advanced')}</Text><Icon name={advanced ? 'chevron-up' : 'chevron-down'} size={18} />
      </Pressable>
      {advanced ? <View className="gap-3">{detail ? <>
        {code(t('automations.arguments'), detail.action.type === 'code' ? detail.action.args : undefined)}
        {detail.action.type === 'code' ? code(t('automations.state'), detail.state) : null}
        {code(t('automations.eventArguments'), detail.trigger.type === 'event' ? detail.trigger.args : undefined)}
        {field(t('automations.created'), scheduledTime(detail.time.created, detail.tz))}
        {field(t('automations.updated'), scheduledTime(detail.time.updated, detail.tz))}
      </> : null}</View> : null}
      {loading && !detail ? <Text variant="description" className="text-muted-foreground">{t('automations.loadingDetails')}</Text> : null}
      {error ? <View className="gap-2"><Text accessibilityRole="alert" className="text-destructive">{error instanceof Error ? error.message : t('automations.detailsFailed')}</Text>
        <Button variant="outline" onPress={onRefresh}><Text>{t('common:actions.refresh')}</Text></Button></View> : null}
      {actionError ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite" className="text-destructive">{actionError}</Text> : null}
      {section(t('automations.manage'), <>
        {summary.status === 'active' ? <FieldDescription>{t('automations.pauseHint')}</FieldDescription>
          : summary.status === 'paused' && summary.trigger.type !== 'event'
            ? <FieldDescription>{t(summary.trigger.type === 'at' ? 'automations.resumeOnceHint' : 'automations.resumeRepeatHint')}</FieldDescription> : null}
        {summary.status !== 'done' ? <Button variant="outline" disabled={busy} onPress={() => void run(onToggle)}><Text>{t(summary.status === 'active' ? 'automations.pause' : 'automations.resume')}</Text></Button> : null}
        {confirmDelete ? <View className="gap-2 rounded-control border border-destructive p-3">
          <Text>{t('automations.deleteConfirm', { name: summary.name, server: serverName })}</Text>
          <FieldDescription>{t('automations.deleteRunningHint')}</FieldDescription>
          <View className="flex-row justify-end gap-2"><Button variant="ghost" disabled={busy} onPress={() => setConfirmDelete(false)}><Text>{t('common:actions.cancel')}</Text></Button>
            <Button variant="destructive" disabled={busy} onPress={() => void run(onDelete)}><Text>{t('automations.delete')}</Text></Button></View>
        </View> : <Button variant="ghost" disabled={busy} onPress={() => setConfirmDelete(true)}><Text className="text-destructive">{t('automations.delete')}</Text></Button>}
      </>)}
    </ScrollView>
  </OverlaySheet>;
}
