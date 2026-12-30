import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard, ScrollView, useWindowDimensions, View } from 'react-native';
import { getVisibleModels, recordRecentModelId } from '@/features/ai/index';
import { useCapabilities } from '@/features/ai/context';
import { ServerPicker } from '@/features/connections/index';
import { useConnection } from '@/features/connections/context';
import { useWorkspaceProjects } from '@/features/projects/index';
import { useAutoApprove } from '@/features/sessions/context';
import { getApprovalMode } from '@/features/sessions/index';
import { UpdateBlockingSheet as OverlaySheet } from '@/features/updates/index';
import { useWorkspaceActions, useWorkspacePreferences, useWorkspaces } from '@/runtime/workspace';
import { getConnectionUiScope } from '@/shared/contracts/connection-scope';
import type { SessionTarget } from '@/shared/contracts/workspace';
import type { ModelOption } from '@/shared/contracts/model-options';
import type { PromptAttachment } from '@/shared/protocol/opencode/prompt-inbox';
import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { ListRow } from '@/shared/ui/list-row';
import { Text } from '@/shared/ui/text';
import { TextField } from '@/shared/ui/text-field';
import { usePalette } from '@/shared/ui/theme/use-palette';
import { useDismissOnBack } from '@/shared/ui/hooks/use-dismiss-on-back';
import { destinationForProject, destinationForServer, existingCheckout, type DraftDestination } from '../model/new-chat-destination';
import { ChatComposer } from './chat-composer';
import { useChatViewActions } from './use-chat-view-actions';
import type { ComposerOrigin } from './use-chat-draft';

type Picker = 'server' | 'project' | 'worktree' | 'name' | 'discard';
export type NewChatOrigin = {
  connectionId?: string;
  project?: { path: string; label: string };
  checkoutPath?: string;
};
export type NewChatModel = { id: string; variant?: string };
export type NewChatSubmission = SessionTarget & {
  scope: string;
  authRevision: number;
  draft: string;
  attachments: PromptAttachment[];
};
export type NewChatDraftState = {
  origin: NewChatOrigin;
  active: boolean;
  draft: string;
  attachments: PromptAttachment[];
  picked?: DraftDestination;
  createdPath?: string;
  busy?: 'worktree' | 'chat';
  agent?: string;
  model?: NewChatModel;
};

export function NewChatDraft({ state, active, onChange, onStateChange, onDestinationChange, onBusyChange, onClose, onCreated }: {
  state: NewChatDraftState;
  active: boolean;
  onChange: (value: string) => void;
  onStateChange: (updater: (current: NewChatDraftState) => NewChatDraftState) => void;
  onDestinationChange: (destination: DraftDestination, createdPath?: string) => void;
  onBusyChange: (busy: NewChatDraftState['busy']) => void;
  onClose: () => void;
  onCreated: (submission: NewChatSubmission) => void;
}) {
  const { t } = useTranslation();
  const { height } = useWindowDimensions();
  const { connections } = useWorkspaces();
  const { createChat, createChatInWorktree } = useWorkspaceActions();
  const palette = usePalette();
  const { origin, draft, attachments = [], picked, createdPath, busy, agent, model } = state;
  const [picker, setPicker] = useState<Picker>();
  const [query, setQuery] = useState('');
  const [worktreeName, setWorktreeName] = useState('');
  const submitting = useRef(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const seed = picked ?? origin;
  const selectedCheckout = picked?.checkout;
  const worktreeTarget = seed.connectionId && seed.project && (picker === 'worktree'
    || (selectedCheckout?.kind === 'existing' && !selectedCheckout.isMain))
    ? { connectionId: seed.connectionId, projectPath: seed.project.path } : undefined;
  const { groups, selectedWorktrees } = useWorkspaceProjects(worktreeTarget);
  const initialServer = groups.find(({ id }) => id === origin.connectionId)
    ?? (!origin.connectionId && groups.length === 1 ? groups[0] : undefined);
  const initialProject = initialServer?.projects.find(({ path, checkouts }) =>
    path === origin.project?.path || checkouts.some(({ directory }) => directory === origin.checkoutPath));
  const destination: DraftDestination = picked ?? (initialServer && initialProject ? destinationForProject(initialServer.id, initialProject)
    : origin.connectionId ? {
      connectionId: origin.connectionId, project: origin.project,
      checkout: origin.project && { kind: 'existing', directory: origin.project.path, label: '', isMain: true },
    } : destinationForServer(initialServer));
  const { connectionId, checkout } = destination;
  const connection = connections.find(({ id }) => id === connectionId);
  const server = groups.find(({ id }) => id === connectionId);
  const project = server?.projects.find(({ path }) => path === destination.project?.path);
  const checkouts = selectedWorktrees?.checkouts ?? project?.checkouts ?? [];
  const worktreeValid = checkout?.kind === 'new' ? Boolean(server)
    : checkout?.kind === 'existing' && (checkouts.some(({ directory }) => directory === checkout.directory)
      || (checkout.directory === createdPath && selectedWorktrees?.loading));
  const canSend = Boolean(connection?.enabled && server && project && worktreeValid && draft.trim());
  const status = busy ? { message: t(busy === 'worktree' ? 'chat:newChat.creatingWorktree' : 'chat:newChat.startingChat') }
    : error ? { message: notice ? `${notice} ${error}` : error, tone: 'error' as const }
    : connectionId && !server ? { message: t('chat:newChat.serverUnavailable', { name: connection?.name ?? t('common:servers.server') }), tone: 'warning' as const }
    : !project ? { message: t(server ? 'chat:newChat.chooseProjectOnServer' : 'chat:newChat.chooseServer', { name: server?.name }) }
    : !worktreeValid && selectedWorktrees?.loading ? { message: t('chat:newChat.loadingWorktrees') }
    : !worktreeValid ? { message: t('chat:newChat.chooseWorktree') }
    : undefined;

  // Destination-scoped catalogs and preferences: the draft may target another
  // server or project than the chat underneath it.
  const composerTarget = connectionId && project ? { connectionId, projectPath: project.path } : undefined;
  const { availableAgents, availableModels, configuredProviders, currentConfig, modelRouting } = useCapabilities(composerTarget);
  const { chatPreferences, updateChatPreferences } = useWorkspacePreferences(composerTarget);
  const { serverCapabilities } = useConnection(composerTarget);
  const setAutoApprove = useAutoApprove(composerTarget);
  const visibleModels = getVisibleModels(availableModels, configuredProviders, chatPreferences.enabledModelIds);
  const selectedModel = model ? visibleModels.find((option) => option.id === model.id) : undefined;
  const selectedAgentLabel = availableAgents.find((option) => option.id === agent)?.label
    ?? t('chat:composer.chooseAgent');
  const composerOrigin: ComposerOrigin = { owner: 'chat:new-chat' };
  const appendAttachments = useCallback((_origin: ComposerOrigin, items: PromptAttachment[]) => {
    if (!items.length || busy) return;
    onStateChange((current) => {
      const existing = current.attachments ?? [];
      return {
        ...current,
        attachments: [...existing, ...items.filter((item) => !existing.some((seen) => seen.uri === item.uri))],
      };
    });
  }, [busy, onStateChange]);
  const { handleAttach } = useChatViewActions({
    t,
    chatPreferences,
    conversationActive: false,
    currentSessionId: undefined,
    speakingMessageId: undefined,
    abortSession: async () => undefined,
    toggleConversationMode: async () => undefined,
    composerOrigin,
    appendAttachments,
    setSendFeedback: setError,
    setIsStoppingSession: () => undefined,
    setSpeakingMessageId: () => undefined,
    setVoiceFeedback: () => undefined,
  });

  function choose(next: DraftDestination) {
    // Model and agent identifiers belong to the server catalog; a different
    // server starts from its own inherited configuration again.
    if (next.connectionId !== connectionId) onStateChange((current) => ({ ...current, agent: undefined, model: undefined }));
    onDestinationChange(next);
    setError(undefined);
    setNotice(undefined);
    closePicker();
  }
  function openPicker(kind: Picker) {
    Keyboard.dismiss();
    setQuery('');
    setPicker(kind);
  }
  function closePicker() {
    setQuery('');
    setPicker(undefined);
  }
  function goBack() {
    if (submitting.current || busy) return;
    if (draft.trim()) openPicker('discard');
    else onClose();
  }
  useDismissOnBack(active && !picker, goBack);

  async function send() {
    if (submitting.current || busy || !canSend || !connection || !project || !checkout) return;
    submitting.current = true;
    onBusyChange(checkout.kind === 'new' ? 'worktree' : 'chat');
    const scope = getConnectionUiScope(connection.settings);
    const authRevision = connection.authRevision ?? 0;
    const config = {
      ...(agent ? { agent } : {}),
      ...(selectedModel ? { model: {
        providerID: selectedModel.providerID,
        id: selectedModel.modelID,
        ...(model?.variant && model.variant !== 'default' ? { variant: model.variant } : {}),
      } } : {}),
    };
    setError(undefined);
    setNotice(undefined);
    Keyboard.dismiss();
    try {
      if (checkout.kind === 'new') {
        const result = await createChatInWorktree({ connectionId, projectRoot: project.path, name: checkout.name.trim() || undefined, config });
        if (result.checkout && result.session) {
          onCreated({ connectionId, scope, authRevision, projectPath: result.checkout.directory, sessionId: result.session.id, draft, attachments });
          return;
        }
        if (result.checkout) {
          onDestinationChange({ ...destination, checkout: existingCheckout({ ...result.checkout, isMain: false }) }, result.checkout.directory);
          setNotice(t('chat:newChat.worktreeCreatedChatFailed'));
        }
        setError(result.error || t('chat:newChat.startChatFailed'));
        return;
      }
      const target = { connectionId, projectPath: checkout.directory };
      const session = await createChat(target, config);
      onCreated({ ...target, scope, authRevision, sessionId: session.id, draft, attachments });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('chat:newChat.startChatFailed'));
    } finally {
      onBusyChange(undefined);
      submitting.current = false;
    }
  }

  const choosingProject = picker === 'project';
  const picking = choosingProject || picker === 'worktree';
  const search = query.trim().toLocaleLowerCase();
  const matches = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(' ').toLocaleLowerCase().includes(search);
  const rows = choosingProject
    ? (server?.projects ?? []).filter((entry) => matches(entry.label, entry.path)).map((entry) => ({
      key: entry.path, label: entry.label, description: entry.path, checked: destination.project?.path === entry.path,
      select: () => entry.path === destination.project?.path ? closePicker() : choose(destinationForProject(connectionId, entry)),
    }))
    : checkouts.filter((entry) => matches(entry.name, entry.branch, entry.directory, entry.isMain ? t('chat:newChat.main') : undefined)).map((entry) => ({
      key: entry.directory, label: entry.isMain ? t('chat:newChat.main') : entry.name,
      description: [entry.branch, entry.directory].filter(Boolean).join(' · '),
      checked: checkout?.kind === 'existing' && checkout.directory === entry.directory,
      select: () => choose({ ...destination, checkout: existingCheckout(entry) }),
    }));
  const scopeControls = [
    { id: 'server', icon: 'server-outline' as const, title: t('common:servers.server'), value: connection?.name ?? t('chat:newChat.chooseServer'), onPress: () => openPicker('server') },
    { id: 'project', icon: 'folder-outline' as const, title: t('chat:newChat.project'), value: destination.project?.label ?? t('chat:header.chooseProject'),
      disabled: !server, onPress: () => openPicker('project') },
    { id: 'workspace', icon: 'source-branch' as const, title: t('chat:newChat.worktree'), value: checkout?.kind === 'new' ? checkout.name || t('chat:newChat.newWorktree')
      : checkout?.isMain ? t('chat:newChat.main') : checkout?.label ?? t('chat:newChat.worktree'),
      disabled: !project, onPress: () => openPicker('worktree') },
  ];

  return <View testID="new-chat-draft" className="flex-1 bg-background">
    <View className="flex-1 items-center justify-center px-6 gap-4">
      {!draft ? <Text variant="heading" className="text-center text-muted-foreground">{t('chat:newChat.landingTitle')}</Text> : null}
      <View className="w-full max-w-[520px] flex-row flex-wrap gap-2">
        {scopeControls.map(({ id, icon, title, value, disabled, onPress }) => (
          <Button key={id} testID={`new-chat-${id}-picker`} accessibilityLabel={`${title}, ${value}`}
            disabled={Boolean(busy) || disabled} onPress={onPress} variant="ghost"
            style={{ flex: 1, flexBasis: 120, minWidth: 0, minHeight: 56, paddingVertical: 6, paddingHorizontal: 6,
              flexDirection: 'column', gap: 2, backgroundColor: palette.surface, borderColor: palette.border, borderWidth: 1 }}>
            <Icon name={icon} size={16} color={palette.muted} />
            <Text variant="label" numberOfLines={1} style={{ maxWidth: '100%' }}>{value}</Text>
          </Button>
        ))}
      </View>
    </View>
    {status ? <Text testID="new-chat-status" accessibilityLiveRegion="polite" accessibilityRole={status.tone === 'error' ? 'alert' : undefined}
      variant="description" className="px-3" style={{ color: status.tone === 'error' ? palette.danger : status.tone === 'warning' ? palette.warning : palette.muted }}>
      {status.message}
    </Text> : null}
    <ChatComposer
      alwaysExpanded
      showVoice={false}
      primaryTestID="new-chat-send"
      primaryDisabledOverride={Boolean(busy) || !canSend}
      attachments={attachments}
      composerOrigin={composerOrigin}
      onReplaceAttachment={(_origin, previousUri, next) => onStateChange((current) => ({
        ...current,
        attachments: (current.attachments ?? []).map((item) => item.uri === previousUri ? next : item),
      }))}
      onAttach={(source, anchor) => { if (!busy) handleAttach(source, anchor); }}
      onRemoveAttachment={(index) => onStateChange((current) => ({
        ...current,
        attachments: (current.attachments ?? []).filter((_, itemIndex) => itemIndex !== index),
      }))}
      availableAgents={availableAgents}
      selectedAgent={agent}
      selectedAgentLabel={selectedAgentLabel}
      agentsLoading={currentConfig === undefined}
      onAgentSelect={(next) => {
        if (busy) return;
        onStateChange((current) => ({ ...current, agent: next }));
        updateChatPreferences({ mode: next });
      }}
      visibleModels={visibleModels}
      selectedModelId={model?.id}
      selectedVariant={model?.variant}
      selectedModelFallbackLabel={selectedModel ? `${selectedModel.label} · ${selectedModel.providerLabel}` : undefined}
      onModelSelect={(option: ModelOption, variant?: string) => {
        if (busy) return;
        onStateChange((current) => ({ ...current, model: { id: option.id, variant } }));
        updateChatPreferences({
          recentModelIds: recordRecentModelId(chatPreferences.recentModelIds, option.id),
          ...(chatPreferences.autoModel.enabled ? { autoModel: { ...chatPreferences.autoModel, enabled: false } } : {}),
        });
      }}
      autoRoutingEnabled={chatPreferences.autoModel.enabled}
      autoRoutingAvailable={modelRouting.available}
      onAutoRoutingChange={(enabled) => updateChatPreferences({ autoModel: { ...chatPreferences.autoModel, enabled } })}
      autoApproveAvailable={serverCapabilities.autoApprove}
      approvalMode={getApprovalMode(undefined, Boolean(chatPreferences.autoApprove))}
      unattendedAvailable={false}
      onChangeApprovalMode={(mode) => mode === 'unattended'
        ? Promise.reject(new Error('This session is unavailable.'))
        : setAutoApprove(mode === 'auto')}
      chatPreferences={chatPreferences}
      connectionStatus="connected"
      conversation={{ active: false, isListening: false, phase: 'idle', readbackPhase: 'idle', wakePhrase: '', wakePhraseRequired: false }}
      currentSessionId={undefined}
      commands={[]}
      draft={draft}
      isSpeechInputAvailable={false}
      isSpeechInputListening={false}
      isSpeechInputStarting={false}
      isStoppingSession={false}
      onDraftChange={(value) => { if (busy) return; onChange(value); setError(undefined); setNotice(undefined); }}
      onSelectionChange={() => undefined}
      onSend={() => void send()}
      onToggleRecording={() => undefined}
      palette={palette}
      quotes={[]}
      onRemoveQuote={() => undefined}
      showSendAction
      shellMode={false}
      focusRequest={0}
      isV2={serverCapabilities.contract === 'v2'}
      suggestions={[]}
      suggestionsActive={false}
      suggestionsSearching={false}
      onSuggestionSelect={() => undefined}
    />
    <ServerPicker compact visible={active && picker === 'server'} value={connectionId} onClose={closePicker}
      onSelect={(id) => { if (id !== connectionId) choose(destinationForServer(groups.find((group) => group.id === id))); }} />
    {picking ? <OverlaySheet visible={active} variant="actions" fitContent scrollable={false} testID={choosingProject ? 'new-chat-project-sheet' : 'workspace-picker'}
      title={t(choosingProject ? 'chat:newChat.project' : 'chat:newChat.worktree')}
      subtitle={[server?.name, !choosingProject && project?.label].filter(Boolean).join(' · ')} onClose={closePicker}>
      <TextField label={t(choosingProject ? 'common:servers.searchProjects' : 'chat:newChat.searchWorktrees')}
        value={query} onChangeText={setQuery} autoCorrect={false} autoCapitalize="none" />
      <ScrollView style={{ maxHeight: height * 0.45, flexGrow: 0 }} keyboardShouldPersistTaps="handled">
        {rows.map((entry) => <ListRow key={entry.key} title={entry.label} description={entry.description} onPress={entry.select}
          accessibilityRole="radio" accessibilityState={{ checked: entry.checked }} aria-checked={entry.checked}
          right={({ color }) => entry.checked ? <Icon name="check" color={color} /> : null} />)}
        {rows.length === 0 ? <Text className="px-3 py-2 text-muted-foreground">
          {t(!choosingProject && selectedWorktrees?.loading ? 'chat:newChat.loadingWorktrees' : 'project:picker.empty')}
        </Text> : null}
        {!choosingProject && selectedWorktrees?.error ? <ListRow title={t('common:actions.retry')}
          onPress={() => void selectedWorktrees.retry()} /> : null}
        {!choosingProject && !search && server && project ? <ListRow testID="new-chat-new-worktree" title={t('chat:newChat.newWorktree')}
          left={({ color }) => <Icon name="plus" color={color} />}
          onPress={() => { setWorktreeName(checkout?.kind === 'new' ? checkout.name : ''); openPicker('name'); }} /> : null}
      </ScrollView>
    </OverlaySheet> : null}
    {picker === 'name' ? <OverlaySheet visible={active} variant="actions" fitContent title={t('chat:newChat.newWorktree')}
      onClose={() => openPicker('worktree')} testID="new-chat-worktree-name-sheet">
      <TextField testID="new-chat-worktree-name" label={t('chat:newChat.worktreeName')} value={worktreeName}
        onChangeText={setWorktreeName} autoCapitalize="none" autoCorrect={false} />
      <Text variant="description" className="text-muted-foreground">{t('chat:newChat.worktreeHint')}</Text>
      <Button testID="new-chat-use-worktree" onPress={() => choose({ ...destination, checkout: { kind: 'new', name: worktreeName.trim() } })}>
        <Text>{t('chat:newChat.useWorktree')}</Text>
      </Button>
    </OverlaySheet> : null}
    {picker === 'discard' ? <OverlaySheet visible={active} variant="actions" fitContent title={t('chat:newChat.discardDraft')}
      onClose={closePicker} testID="new-chat-discard">
      <Button onPress={closePicker} variant="ghost"><Text>{t('common:actions.cancel')}</Text></Button>
      <Button testID="new-chat-discard-confirm" onPress={onClose} variant="destructive"><Text>{t('chat:newChat.discardDraft')}</Text></Button>
    </OverlaySheet> : null}
  </View>;
}
