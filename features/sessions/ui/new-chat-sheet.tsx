import { UpdateBlockingSheet as OverlaySheet } from '@/features/updates/index';
import { ServerPicker } from '@/features/connections/index';
import { cn } from '@/shared/ui/cn';
import { Text } from '@/shared/ui/text';
import { ListRow } from '@/shared/ui/list-row';
import { Icon } from '@/shared/ui/icon';
import { Separator } from '@/shared/ui/separator';
import { TextField } from '@/shared/ui/text-field';
import { Button } from '@/shared/ui/button';
import { Spinner } from '@/shared/ui/spinner';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';


import { usePalette } from '@/shared/ui/theme/use-palette';
import type { ProjectCheckout, ProjectWorktree } from '@/shared/protocol/opencode/project';
import { useWorkspaceActions } from '@/runtime/workspace';
import { useWorkspaceProjects, WorkspacePicker } from '@/features/projects/index';
import type { WorkspaceTarget } from '@/shared/contracts/workspace';

export function NewChatSheet({ target: initial, onClose }: { target?: WorkspaceTarget; onClose: () => void }) {
  const { t } = useTranslation();
  const palette = usePalette();
  const { createChat, createChatInWorktree } = useWorkspaceActions();
  const { groups } = useWorkspaceProjects();
  const [projectPicker, setProjectPicker] = useState(false);
  const [projectQuery, setProjectQuery] = useState('');
  const [workspacePicker, setWorkspacePicker] = useState(false);
  const [serverPicker, setServerPicker] = useState(false);
  const [connectionId, setConnectionId] = useState(initial?.connectionId ?? '');
  const [projectPath, setProjectPath] = useState('');
  const [checkoutPath, setCheckoutPath] = useState(initial?.projectPath ?? '');
  const [createMode, setCreateMode] = useState(false);
  const [name, setName] = useState('');
  const [createdCheckout, setCreatedCheckout] = useState<ProjectWorktree>();
  const [busy, setBusy] = useState<'create' | 'chat'>();
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();

  const defaultServer = groups.find((group) => group.id === initial?.connectionId)
    ?? groups[0];
  const defaultProject = defaultServer?.projects.find((entry) => entry.checkouts.some((checkout) => checkout.directory === initial?.projectPath))
    ?? defaultServer?.projects[0];
  const effectiveConnectionId = groups.some((group) => group.id === connectionId) ? connectionId : defaultServer?.id ?? '';
  const server = groups.find((group) => group.id === effectiveConnectionId) ?? defaultServer;
  const effectiveProjectPath = server?.projects.some((entry) => entry.path === projectPath) ? projectPath : defaultProject?.path ?? server?.projects[0]?.path ?? '';
  const project = server?.projects.find((entry) => entry.path === effectiveProjectPath) ?? server?.projects[0];
  const checkouts = useMemo<ProjectCheckout[]>(() => {
    const entries = project?.checkouts ?? [];
    if (!createdCheckout || entries.some((entry) => entry.directory === createdCheckout.directory)) return entries;
    return [...entries, {
      directory: createdCheckout.directory,
      name: createdCheckout.name || createdCheckout.directory.split('/').filter(Boolean).pop() || createdCheckout.directory,
      branch: createdCheckout.branch,
      isMain: false,
    }];
  }, [createdCheckout, project?.checkouts]);
  const initialCheckout = project?.checkouts.find((checkout) => checkout.directory === initial?.projectPath);
  const effectiveCheckoutPath = checkoutPath && checkouts.some((checkout) => checkout.directory === checkoutPath)
    ? checkoutPath
    : initialCheckout?.directory ?? project?.checkouts[0]?.directory ?? project?.path ?? '';

  function selectServer(nextConnectionId: string) {
    const nextServer = groups.find((group) => group.id === nextConnectionId);
    const nextProject = nextServer?.projects[0];
    setConnectionId(nextConnectionId);
    setProjectPath(nextProject?.path ?? '');
    setCheckoutPath(nextProject?.checkouts[0]?.directory ?? nextProject?.path ?? '');
    setCreateMode(false);
    setCreatedCheckout(undefined);
    setError(undefined);
    setNotice(undefined);
  }

  function selectProject(nextProjectPath: string) {
    const nextProject = server?.projects.find((entry) => entry.path === nextProjectPath);
    setProjectPath(nextProjectPath);
    setCheckoutPath(nextProject?.checkouts[0]?.directory ?? nextProjectPath);
    setCreateMode(false);
    setCreatedCheckout(undefined);
    setError(undefined);
    setNotice(undefined);
  }

  async function submit() {
    if (!server || !project || busy) return;
    setError(undefined);
    if (createMode) {
      setBusy('create');
      try {
        const result = await createChatInWorktree({
          connectionId: server.id,
          projectRoot: project.path,
          name: name.trim() || undefined,
        });
        if (result.session) {
          onClose();
          return;
        }
        if (result.checkout) {
          setCreatedCheckout(result.checkout);
          setCheckoutPath(result.checkout.directory);
          setCreateMode(false);
          setNotice(t('chat:newChat.worktreeCreatedChatFailed'));
          if (result.error) setError(result.error);
          return;
        }
        setError(result.error || t('project:errors.createWorktree'));
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : t('project:errors.createWorktree'));
      } finally {
        setBusy(undefined);
      }
      return;
    }
    setBusy('chat');
    try {
      await createChat({ connectionId: server.id, projectPath: effectiveCheckoutPath });
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('chat:newChat.startChatFailed'));
      setBusy(undefined);
    }
  }

  const canSubmit = Boolean(server && project && effectiveCheckoutPath && server.status === 'connected' && !busy);
  const primaryLabel = busy === 'create'
    ? t('chat:newChat.creatingWorktree')
    : busy === 'chat'
      ? t('chat:newChat.startingChat')
      : createMode
        ? t('chat:newChat.createWorktreeChat')
        : t('chat:newChat.create');

  return (
    <>
    <OverlaySheet
      visible={!serverPicker && !workspacePicker && !projectPicker} fullScreen
      title={t('chat:newChat.title')}
      testID="new-chat-sheet"
      scrollable={false}
      dismissible={!busy}
      onClose={onClose}>
      <ScrollView className={cn("flex-1")} contentContainerStyle={{ gap: 8 }} keyboardShouldPersistTaps="handled">
        <Text variant="display" className="mt-4">{t('chat:newChat.landingTitle')}</Text>
        <Text className="text-muted-foreground">{t('chat:newChat.hint')}</Text>
        <ListRow testID="new-chat-server-picker" title={t('common:servers.server')}
          description={[server?.name, server ? t(`common:servers.status.${server.status}`) : undefined].filter(Boolean).join(' · ')}
          left={({ color }) => <Icon name="server-outline" color={color} />}
          right={({ color }) => <Icon name="chevron-right" color={color} />}
          disabled={Boolean(busy)} onPress={() => setServerPicker(true)} />
        <ListRow testID="new-chat-project-picker" title={t('common:tabs.projects')} description={project?.label}
          left={({ color }) => <Icon name="folder-outline" color={color} />}
          right={({ color }) => <Icon name="chevron-right" color={color} />}
          disabled={Boolean(busy) || !server} onPress={() => setProjectPicker(true)} />
        <ListRow testID="new-chat-workspace-picker" title={t('chat:newChat.runIn')}
          description={createMode ? t('chat:newChat.newWorktree') : checkouts.find((entry) => entry.directory === effectiveCheckoutPath)?.name}
          left={({ color }) => <Icon name="source-branch" color={color} />}
          right={({ color }) => <Icon name="chevron-right" color={color} />}
          disabled={Boolean(busy) || !project} onPress={() => setWorkspacePicker(true)} />
        {createMode ? <>
          <TextField testID="new-chat-worktree-name" label={t('chat:newChat.worktreeName')} value={name} onChangeText={setName} autoCapitalize="none" autoCorrect={false} editable={!busy} />
          <Text className="text-muted-foreground" variant="label">{t('chat:newChat.worktreeHint')}</Text>
        </> : null}
        <Text  variant="label">{t('common:servers.workingDirectory')}</Text>
        <Text style={{ fontFamily: 'monospace' }}>{createMode ? t('chat:newChat.newWorktree') : effectiveCheckoutPath || '—'}</Text>
      </ScrollView>
      {notice ? <Text accessibilityLiveRegion="polite" className={cn("text-warning")}>{notice}</Text> : null}
      {error ? <Text accessibilityRole="alert" className={cn("text-destructive")}>{error}</Text> : null}
      <View className={cn("flex-row justify-end gap-2")}>
        <Button disabled={Boolean(busy)} onPress={onClose} variant={"ghost"}><Text>{t('common:actions.cancel')}</Text></Button>
        <Button testID="new-chat-confirm" disabled={!canSubmit} onPress={() => void submit()} variant={"default"}>{Boolean(busy) ? <Spinner size="small" /> : null}<Text>{primaryLabel}</Text></Button>
      </View>
    </OverlaySheet>
    {projectPicker ? <OverlaySheet visible fullScreen title={t('common:tabs.projects')} onClose={() => { setProjectPicker(false); setProjectQuery(''); }}>
      <TextField label={t('common:servers.searchProjects')} value={projectQuery} onChangeText={setProjectQuery} />
      {server?.projects.filter((entry) => `${entry.label} ${entry.path}`.toLocaleLowerCase().includes(projectQuery.trim().toLocaleLowerCase())).map((entry) =>
        <ListRow key={entry.path} title={entry.label} description={entry.path} accessibilityRole="radio"
          accessibilityState={{ checked: entry.path === effectiveProjectPath }}
          onPress={() => { selectProject(entry.path); setProjectPicker(false); setProjectQuery(''); }}
          right={({ color }) => <Icon name={entry.path === effectiveProjectPath ? 'radiobox-marked' : 'radiobox-blank'} color={color} />} />)}
    </OverlaySheet> : null}
    {workspacePicker ? <WorkspacePicker checkouts={checkouts} selected={effectiveCheckoutPath} createSelected={createMode} allowCreate
      context={[server?.name, project?.label].filter(Boolean).join(' · ')} testPrefix="new-chat"
      onClose={() => setWorkspacePicker(false)} onConfirm={(choice) => {
        if ('create' in choice) setCreateMode(true);
        else { setCheckoutPath(choice.directory); setCreateMode(false); }
        setError(undefined); setNotice(undefined); setWorkspacePicker(false);
      }} /> : null}
    <ServerPicker visible={serverPicker} value={effectiveConnectionId} onClose={() => setServerPicker(false)} onSelect={selectServer} />
    </>
  );
}
