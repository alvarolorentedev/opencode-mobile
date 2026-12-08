import { zodResolver } from '@hookform/resolvers/zod';
import { useMemo, useRef, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { ScrollView, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useWorkspaceProjects } from '@/features/projects/index';
import { UpdateBlockingSheet as OverlaySheet, UpdateBlockingWorkspaceSelect as WorkspaceSelect } from '@/features/updates/index';
import { useWorkspaces } from '@/runtime/workspace';
import { requestStatus } from '@/shared/contracts/http-status';
import type { AgentOption } from '@/shared/contracts/model-options';
import { Button } from '@/shared/ui/button';
import { FieldDescription, TextField } from '@/shared/ui/text-field';
import { Text } from '@/shared/ui/text';
import { automationDraftDefaults, automationDraftSchema, toAutomationCreateInput, type AutomationDraft } from '../model/automation-draft';
import type { useMissionAutomations } from '../state/use-mission-automations';

type Inventory = ReturnType<typeof useMissionAutomations>;
type CreatedAutomation = Awaited<ReturnType<Inventory['create']>>;

function localTimezone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; }
  catch { return 'UTC'; }
}

export function AutomationCreateSheet({ inventory, scope, onCreated, onClose }: {
  inventory: Inventory;
  scope?: { connectionId?: string; directory?: string };
  onCreated: (serverId: string, automation: CreatedAutomation) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation('chat');
  const { groups } = useWorkspaceProjects();
  const { catalogs } = useWorkspaces();
  const availableServers = useMemo(() => inventory.groups.filter(({ state, server }) =>
    state === 'ready' && server.automations?.create && groups.some(({ id }) => id === server.id)), [groups, inventory.groups]);
  const [serverSelection, setServerSelection] = useState(scope?.connectionId ?? '');
  const selectedServerId = availableServers.some(({ server }) => server.id === serverSelection) ? serverSelection
    : availableServers.find(({ server }) => server.id === scope?.connectionId)?.server.id ?? availableServers[0]?.server.id ?? serverSelection;
  const serverGroup = groups.find(({ id }) => id === selectedServerId);
  const projectOptions = serverGroup?.projects.flatMap((project) => {
    const checkout = project.checkouts.find(({ directory }) => directory === scope?.directory);
    return [{ value: project.path, label: project.label, description: project.path,
      ...(checkout ? { initialDirectory: checkout.directory } : {}) }];
  }) ?? [];
  const initialProject = projectOptions.find((project) => project.initialDirectory)?.value ?? projectOptions[0]?.value ?? '';
  const [projectSelection, setProjectSelection] = useState(initialProject);
  const project = serverGroup?.projects.find(({ path }) => path === projectSelection)
    ?? serverGroup?.projects.find((item) => item.checkouts.some(({ directory }) => directory === scope?.directory))
    ?? serverGroup?.projects[0];
  const projectPath = project?.path ?? '';
  const checkouts = project?.checkouts.length ? project.checkouts : project ? [{ directory: project.path, name: project.label, isMain: true }] : [];
  const initialCheckout = checkouts.find(({ directory }) => directory === scope?.directory)?.directory ?? checkouts[0]?.directory ?? '';
  const [directorySelection, setDirectorySelection] = useState(initialCheckout);
  const directory = checkouts.some(({ directory }) => directory === directorySelection) ? directorySelection : initialCheckout;
  const projectId = project?.id;
  const sessionCatalog = catalogs[selectedServerId]?.sessions ?? [];
  const sameProject = (session: typeof sessionCatalog[number]) => projectId ? session.projectID === projectId
    : checkouts.some(({ directory: checkout }) => session.directory === checkout);
  const creatorSessions = sessionCatalog.filter((session) => session.directory === directory
    && !session.time.archived && sameProject(session));
  const targetSessions = sessionCatalog.filter((session) => !session.time.archived && sameProject(session));
  const [agents, setAgents] = useState<AgentOption[]>([]);
  const [agentsLoading, setAgentsLoading] = useState(false);
  const availableAgents = agents.filter((agent) => agent.hidden !== true && agent.mode !== 'primary');
  const firstCreator = creatorSessions[0]?.id ?? '';
  const form = useForm<AutomationDraft>({
    resolver: zodResolver(automationDraftSchema),
    defaultValues: automationDraftDefaults(localTimezone(), firstCreator),
    mode: 'onSubmit',
  });
  const draft = (useWatch({ control: form.control }) ?? form.getValues()) as AutomationDraft;
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [reviewCommand, setReviewCommand] = useState(false);
  const [error, setError] = useState<string>();
  const [uncertainResult, setUncertainResult] = useState(false);
  const [authorizationFailure, setAuthorizationFailure] = useState(false);
  const multipleServers = availableServers.length > 1;

  function changeServer(value: string) {
    setServerSelection(value);
    const next = groups.find(({ id }) => id === value)?.projects[0];
    setProjectSelection(next?.path ?? '');
    setDirectorySelection(next?.checkouts[0]?.directory ?? next?.path ?? '');
    form.setValue('creatorSessionId', '');
    form.setValue('targetSessionId', '');
    setError(undefined);
    setUncertainResult(false);
    setAuthorizationFailure(false);
    setAgents([]);
  }

  async function submit(values: AutomationDraft) {
    if (submitting.current) return;
    if (values.actionType === 'shell' && !reviewCommand) {
      setReviewCommand(true);
      return;
    }
    const owner = creatorSessions.find(({ id }) => id === values.creatorSessionId);
    const target = targetSessions.find(({ id }) => id === values.targetSessionId);
    if ((values.actionType !== 'prompt' || values.delivery !== 'session') && !owner) {
      setError(t('automations.sessionUnavailable'));
      return;
    }
    if (values.delivery === 'session' && !target) {
      setError(t('automations.sessionUnavailable'));
      return;
    }
    const selectedGroup = inventory.groups.find(({ server }) => server.id === selectedServerId);
    if (!selectedGroup?.server.automations || !directory || !project) {
      setError(t('automations.destinationUnavailable'));
      return;
    }
    setBusy(true);
    submitting.current = true;
    setError(undefined);
    setUncertainResult(false);
    setAuthorizationFailure(false);
    try {
      const input = toAutomationCreateInput(values, directory);
      const created = await inventory.create(selectedGroup.server, input);
      onCreated(selectedServerId, created);
    } catch (reason) {
      const status = requestStatus(reason);
      const uncertain = status === undefined || status >= 500;
      setUncertainResult(uncertain);
      setAuthorizationFailure(status === 403);
      if (uncertain) inventory.refresh();
      setError(reason instanceof Error ? reason.message : t('automations.createFailed'));
      submitting.current = false;
      setBusy(false);
    }
  }

  const createLabel = busy ? t('automations.creating')
    : draft.actionType === 'shell' && !reviewCommand ? t('automations.reviewCommand')
      : draft.actionType === 'shell' ? t('automations.scheduleCommand') : t('automations.create');
  const textField = (name: keyof AutomationDraft, label: string, multiline = false, hint?: string) => (
    <Controller control={form.control} name={name} render={({ field, fieldState }) => <View className="gap-1">
      <Text variant="label">{label}</Text>
      <TextField testID={`automation-${String(name)}`} value={String(field.value ?? '')} onChangeText={(value) => {
        field.onChange(value); setError(undefined); setUncertainResult(false); setAuthorizationFailure(false);
      }}
        onBlur={field.onBlur} editable={!busy} multiline={multiline} textAlignVertical={multiline ? 'top' : 'center'}
        invalid={Boolean(fieldState.error)} className={multiline ? 'min-h-28' : undefined} />
      {fieldState.error ? <FieldDescription invalid>{t(`automations.validation.${fieldState.error.message}`)}</FieldDescription>
        : hint ? <FieldDescription>{hint}</FieldDescription> : null}
    </View>} />
  );
  const selectField = (name: keyof AutomationDraft, title: string, options: { value: string; label: string; description?: string }[]) => (
    <Controller control={form.control} name={name} render={({ field, fieldState }) => <View className="gap-1">
      <Text variant="label">{title}</Text>
      <WorkspaceSelect title={title} value={String(field.value ?? '')} options={options} disabled={busy}
        onChange={(value) => { field.onChange(value); setError(undefined); setUncertainResult(false); setAuthorizationFailure(false); }} />
      {fieldState.error ? <FieldDescription invalid>{t(`automations.validation.${fieldState.error.message}`)}</FieldDescription> : null}
    </View>} />
  );

  return <OverlaySheet visible title={t('automations.newTitle')} testID="automation-create-sheet" scrollable={false}
    dismissible={!busy} onClose={onClose}>
    <ScrollView className="shrink" contentContainerStyle={{ gap: 12, paddingBottom: 8 }} keyboardShouldPersistTaps="handled">
      {textField('name', t('automations.name'))}
      {multipleServers ? <WorkspaceSelect title={t('common:servers.server')} value={selectedServerId} disabled={busy}
        options={availableServers.map(({ server }) => ({ value: server.id, label: server.name }))} onChange={changeServer} /> : null}
      {projectOptions.length > 1 ? <WorkspaceSelect title={t('common:servers.projectContext')} value={projectPath} disabled={busy}
        options={projectOptions} onChange={(value) => {
          setProjectSelection(value);
          const next = groups.find(({ id }) => id === selectedServerId)?.projects.find(({ path }) => path === value);
          setDirectorySelection(next?.checkouts[0]?.directory ?? value);
          setAgents([]);
          form.setValue('creatorSessionId', ''); form.setValue('targetSessionId', '');
        }} /> : project ? <Text variant="description" className="text-muted-foreground">{serverGroup?.name} · {project.label}</Text> : null}
      {checkouts.length > 1 ? <WorkspaceSelect title={t('common:servers.workingDirectory')} value={directory} disabled={busy}
        options={checkouts.map((checkout) => ({ value: checkout.directory, label: checkout.isMain ? t('project:worktrees.local') : checkout.name, description: checkout.directory }))}
        onChange={(value) => { setDirectorySelection(value); setAgents([]); form.setValue('creatorSessionId', ''); }} />
        : directory ? <Text variant="description" className="text-muted-foreground">{directory}</Text> : null}
      {selectField('actionType', t('automations.action'), [
        { value: 'prompt', label: t('automations.prompt') }, { value: 'shell', label: t('automations.shell') }, { value: 'code', label: t('automations.code') },
      ])}
      {draft.actionType === 'prompt' ? <>
        {selectField('delivery', t('automations.delivery'), [
          { value: 'creator', label: t('automations.creatingSession') }, { value: 'session', label: t('automations.targetSession') }, { value: 'subagent', label: t('automations.subagent') },
        ])}
        {draft.delivery === 'creator' || draft.delivery === 'subagent'
          ? selectField('creatorSessionId', t('automations.creatingSession'), creatorSessions.map((session) => ({ value: session.id, label: session.title || session.id }))) : null}
        {draft.delivery === 'session'
          ? selectField('targetSessionId', t('automations.targetSession'), targetSessions.map((session) => ({ value: session.id, label: session.title || session.id, description: session.directory }))) : null}
        {draft.delivery === 'subagent' ? <>
          {!availableAgents.length ? <Button variant="ghost" disabled={agentsLoading} onPress={() => {
            setAgentsLoading(true);
            void inventory.loadAgents(selectedServerId, directory).then(setAgents).catch((reason) => {
              setError(reason instanceof Error ? reason.message : t('automations.createFailed'));
            }).finally(() => setAgentsLoading(false));
          }}><Text>{t('automations.loadAgents')}</Text></Button> : null}
          {selectField('subagent', t('automations.subagent'), availableAgents.map((agent) => ({ value: agent.id, label: agent.label })))}
        </> : null}
        {textField('prompt', t('automations.promptText'), true, t('automations.promptHint'))}
      </> : draft.actionType === 'shell' ? <>
        {selectField('creatorSessionId', t('automations.creatingSession'), creatorSessions.map((session) => ({ value: session.id, label: session.title || session.id })))}
        {textField('command', t('automations.command'), true)}
        {reviewCommand ? <FieldDescription>{t('automations.shellReview', { server: serverGroup?.name, directory })}</FieldDescription> : null}
      </> : <>
        {selectField('creatorSessionId', t('automations.creatingSession'), creatorSessions.map((session) => ({ value: session.id, label: session.title || session.id })))}
        {textField('code', t('automations.program'), true, t('automations.codeHint'))}
        <PressableStub expanded={Boolean(draft.args)} onPress={() => form.setValue('args', draft.args ? '' : '{}')} label={t('automations.arguments')} />
        {draft.args ? textField('args', t('automations.argumentsJson'), true) : null}
      </>}
      {selectField('triggerType', t('automations.trigger'), [
        { value: 'at', label: t('automations.once') }, { value: 'every', label: t('automations.interval') }, { value: 'cron', label: t('automations.cron') },
      ])}
      {draft.triggerType === 'at' ? <View className="gap-2">{textField('atDate', t('automations.date'), false, 'YYYY-MM-DD')}{textField('atTime', t('automations.time'), false, 'HH:mm')}</View> : null}
      {draft.triggerType === 'every' ? <View className="gap-2">{textField('intervalValue', t('automations.intervalValue'))}{selectField('intervalUnit', t('automations.intervalUnit'), ['seconds', 'minutes', 'hours', 'days'].map((value) => ({ value, label: t(`automations.units.${value}`) })))}</View> : null}
      {draft.triggerType === 'cron' ? <>
        {selectField('cronPreset', t('automations.cronPreset'), ['daily', 'weekdays', 'weekly', 'custom'].map((value) => ({ value, label: t(`automations.presets.${value}`) })))}
        {draft.cronPreset === 'custom' ? textField('cron', t('automations.cronExpression'), false, '0 9 * * 1-5') : textField('atTime', t('automations.time'), false, 'HH:mm')}
        {draft.cronPreset === 'weekly' ? selectField('weekday', t('automations.weekday'), Array.from({ length: 7 }, (_, index) => ({ value: String(index), label: t(`automations.weekdays.${index}`) }))) : null}
      </> : null}
      {draft.triggerType !== 'every' || draft.expiresEnabled ? textField('timezone', t('automations.timezone')) : null}
      <PressableStub expanded={draft.expiresEnabled} onPress={() => form.setValue('expiresEnabled', !draft.expiresEnabled)} label={t('automations.addExpiration')} />
      {draft.expiresEnabled ? <View className="gap-2">{textField('expireDate', t('automations.date'), false, 'YYYY-MM-DD')}{textField('expireTime', t('automations.time'), false, 'HH:mm')}</View> : null}
      {error ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite" className="text-destructive">{error}</Text> : null}
      {authorizationFailure ? <FieldDescription>{t('automations.authorizationHint')}</FieldDescription> : null}
      {uncertainResult ? <FieldDescription>{t('automations.creationUncertain')}</FieldDescription> : null}
    </ScrollView>
    <View className="flex-row justify-end gap-2 border-border border-t pt-2">
      <Button disabled={busy} onPress={onClose} variant="ghost"><Text>{t('common:actions.cancel')}</Text></Button>
      <Button testID="automation-create-confirm" disabled={busy || !directory} onPress={() => void form.handleSubmit(submit)()}><Text>{createLabel}</Text></Button>
    </View>
  </OverlaySheet>;
}

function PressableStub({ label, expanded, onPress }: { label: string; expanded: boolean; onPress: () => void }) {
  return <Button accessibilityState={{ expanded }} variant="ghost" onPress={onPress}><Text>{expanded ? `− ${label}` : `+ ${label}`}</Text></Button>;
}
