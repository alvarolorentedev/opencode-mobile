import { UpdateBlockingSheet as OverlaySheet, UpdateBlockingWorkspaceSelect as WorkspaceSelect } from '@/features/updates/index';
import { cn } from '@/shared/ui/cn';
import { Spinner } from '@/shared/ui/spinner';
import { Text } from '@/shared/ui/text';
import { TextField } from '@/shared/ui/text-field';
import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { FlashList } from '@shopify/flash-list';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';

import { SwipeRow } from '@/shared/ui/swipe-row';
import { ConversationFilters } from './conversation-filters';
import { SessionMoreSheet } from './session-more-sheet';
import { SessionMoveSheet } from './session-move-sheet';

import { ProjectPicker, ProjectPickerButton } from '@/features/projects/index';
import { formatRelativeTime } from '@/shared/presentation/format';
import { useWorkspacePreferences , useWorkspaces } from '@/runtime/workspace';
import { useProjects } from '@/features/projects/context';
import { useLibraryOperation } from './use-library-operation';
import { useWorkspaceLibrary } from '@/features/sessions/state/use-workspace-library';
import { sessionKey, workspaceKey } from '@/shared/contracts/workspace';
import { selectLibrarySessions, type LibrarySession } from '@/features/sessions/model/workspace-library';
import { usePalette } from '@/shared/ui/theme/use-palette';

export function ChatLibrary({ visible, onClose, onNewChat }: { visible: boolean; onClose: () => void; onNewChat: () => void }) {
  const { t } = useTranslation();
  const palette = usePalette();
  const { activeProject } = useProjects();
  const { chatPreferences, updateChatPreferences } = useWorkspacePreferences();
  const registry = useWorkspaces();
  const [filtersVisible, setFiltersVisible] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const library = useWorkspaceLibrary(visible, showArchived);
  const multipleServers = library.servers.length > 1;
  const [projectVisible, setProjectVisible] = useState(false);
  const [query, setQuery] = useState('');
  const [server, setServer] = useState('');
  const [projectFilter, setProject] = useState('');
  const serverFilter = library.servers.some((entry) => entry.id === server) ? server : '';
  const sourceSessions = showArchived ? [...library.sessions, ...library.archivedSessions] : library.sessions;
  const project = sourceSessions.some((row) => workspaceKey(row) === projectFilter) ? projectFilter : '';
  const [renaming, setRenaming] = useState<LibrarySession>();
  const [more, setMore] = useState<LibrarySession>();
  const [moving, setMoving] = useState<LibrarySession>();
  const [title, setTitle] = useState('');
  const { busy, error, setError, reset, run } = useLibraryOperation(visible, t('chat:library.couldNotUpdate'));
  const { refresh } = library;
  useEffect(() => {
    if (!visible) return;
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 20000);
    return () => clearInterval(timer);
  }, [visible, refresh]);
  const close = () => { reset(); setProjectVisible(false); setRenaming(undefined); setMore(undefined); setMoving(undefined); onClose(); };
  const rows = selectLibrarySessions(library.sessions, library.archivedSessions, {
    showArchived,
    hideSubagentChats: Boolean(chatPreferences.hideSubagentChats),
    connectionId: multipleServers ? serverFilter : undefined,
    projectKey: project,
    query,
  });
  const visibleSessions = sourceSessions.filter((row) => !multipleServers || !serverFilter || row.connectionId === serverFilter);
  const connectionOrder = new Map(library.servers.map((entry, index) => [entry.id, index]));
  const projectOptions = [...new Map(visibleSessions.map((row) => [workspaceKey(row), row])).values()]
    .sort((a, b) => (connectionOrder.get(a.connectionId) ?? 0) - (connectionOrder.get(b.connectionId) ?? 0))
    .map((row) => ({ value: workspaceKey(row), label: row.projectPath.split('/').pop() || row.projectPath, description: row.projectPath, group: multipleServers ? row.serverName : undefined }));
  function renderRow(row: LibrarySession) {
    const key = sessionKey(row);
    const label = row.session.title || t('chat:library.untitledChat');
    const running = row.status.type !== 'idle';
    const inFlight = busy === key;
    const policy = library.notificationPolicy(row);
    const canArchiveRow = !row.archived && library.canArchive && row.contract === 'v2' && !row.session.parentID && !running;
    const actions = row.archived ? [
      { label: t('chat:library.restore'), icon: 'archive-arrow-up-outline' as const, onPress: () => void run(key, () => library.manage(row, 'restore')) },
      { label: t('common:actions.delete'), icon: 'delete-outline' as const, onPress: () => void run(key, () => library.manage(row, 'delete')) },
    ] : [
      { label: t('chat:library.rename'), icon: 'pencil-outline' as const, onPress: () => { setRenaming(row); setTitle(label); setError(undefined); } },
      { label: t(row.favorite ? 'chat:library.unfavorite' : 'chat:library.favorite'), icon: row.favorite ? 'star-off-outline' as const : 'star-outline' as const, onPress: () => void run(key, () => library.manage(row, 'favorite', row.session.title)) },
      { label: t('chat:library.archive'), icon: 'archive-outline' as const, disabled: !canArchiveRow, onPress: () => void run(key, () => library.manage(row, 'archive')) },
      ...(!row.session.parentID ? [{ label: t('chat:sessionMore.more'), icon: 'dots-horizontal' as const, onPress: () => setMore(row) }] : []),
      { label: t('common:actions.delete'), icon: 'delete-outline' as const, onPress: () => void run(key, () => library.manage(row, 'delete')) },
    ];
    return <View className={cn("pb-2")}>
      <SwipeRow title={label} actions={actions}>
        <Pressable accessibilityRole="button" accessibilityState={{ selected: row.current, busy: inFlight }}
          accessibilityLabel={`${t('chat:library.open', { title: label })}, ${row.serverName}, ${row.projectPath}${row.unread ? `, ${t('chat:library.unread')}` : ''}`} accessibilityHint={t('chat:library.swipeChatActions')}
          onPress={() => void run(key, () => registry.navigate(row), close)}
          className={cn(stylesClasses.row)} style={[{ borderColor: row.current ? palette.tint : palette.border, backgroundColor: row.current ? palette.background : 'transparent' }]}>
          {inFlight ? <Spinner size={20} color={palette.tint} testID="chat-library-busy" />
            : <MaterialCommunityIcons name={row.current ? 'check-circle' : row.favorite ? 'star' : running ? 'progress-clock' : 'message-outline'} size={20} color={row.current || running || row.favorite || row.unread ? palette.tint : palette.muted} />}
          <View className={cn(stylesClasses.copy)}>
            <View className={cn(stylesClasses.titleLine)}>{row.favorite && row.current ? <MaterialCommunityIcons name="star" size={14} color={palette.tint} /> : null}<Text numberOfLines={1} className={cn(stylesClasses.title, "text-foreground")}>{label}</Text>{!row.session.parentID && policy !== 'default' ? <MaterialCommunityIcons name={policy === 'muted' ? 'bell-off-outline' : policy === 'attention' ? 'bell-badge-outline' : 'bell-ring-outline'} size={14} color={palette.muted} /> : null}</View>
            <View className={cn(stylesClasses.metaLine)}>
              {multipleServers ? <Text testID="chat-library-server-chip" numberOfLines={1} className={cn(stylesClasses.chip, "text-muted-foreground border-border")}>{row.serverName}</Text> : null}
              <Text numberOfLines={1} className={cn(stylesClasses.metaText, "text-muted-foreground")}>{row.projectPath.split('/').pop()}{' · '}{row.archived
                ? t('chat:library.archivedAt', { time: formatRelativeTime(row.session.time.archived ?? row.session.time.updated) })
                : row.preview || (running ? t('chat:library.running') : formatRelativeTime(row.session.time.updated))}</Text>
            </View>
          </View>
        </Pressable>
      </SwipeRow>
    </View>;
  }
  return <>
    <OverlaySheet visible={visible && !projectVisible && !filtersVisible} title={t('chat:library.title')} testID="chat-library" scrollable={false} onClose={close}
      headerAction={<View className="flex-row items-center">
        <Button testID="chat-filters-button" variant="ghost" size="icon" accessibilityLabel={t('chat:library.filters')} onPress={() => setFiltersVisible(true)}><Icon name="filter-variant" size={24} /></Button>
        <ProjectPickerButton onPress={() => setProjectVisible(true)} />
      </View>}>
      <TextField testID="chat-library-search" label={t('chat:library.searchPlaceholder')} placeholder={t('chat:library.searchPlaceholder')} value={query} onChangeText={setQuery}></TextField>
      <View className={cn(stylesClasses.filters)}>
        {multipleServers ? <View className={cn("flex-1")}><WorkspaceSelect title={t('common:servers.allServers')} value={serverFilter} testID="chat-server-filter" options={[{ value: '', label: t('common:servers.allServers') }, ...library.servers.map((entry) => ({ value: entry.id, label: entry.name }))]} onChange={(value) => { setServer(value); setProject(''); }} /></View> : null}
        <View className={cn("flex-1")}><WorkspaceSelect title={t('common:servers.allProjects')} value={project} testID="chat-project-filter" options={[{ value: '', label: t('common:servers.allProjects') }, ...projectOptions]} onChange={setProject} /></View>
      </View>
      {error ? <Text accessibilityRole="alert" className={cn("text-destructive")}>{error}</Text> : null}
      {renaming ? (() => {
        const renameBusy = busy === sessionKey(renaming);
        const canSave = title.trim().length > 0 && !renameBusy;
        const cancel = () => { setRenaming(undefined); setTitle(''); setError(undefined); };
        const save = () => {
          if (!canSave) return;
          void run(sessionKey(renaming), () => library.manage(renaming, 'rename', title.trim()), () => { setRenaming(undefined); setTitle(''); });
        };
        return <View className={cn(stylesClasses.renameForm, "border-border bg-background")}>
          <TextField testID="chat-library-title-input" autoFocus label={t('chat:library.rename')} returnKeyType="done" value={title} onChangeText={setTitle} onSubmitEditing={save}></TextField>
          <View className={cn(stylesClasses.renameActions)}>
            <Button disabled={renameBusy} onPress={cancel} variant="ghost"><Text>{t('common:actions.cancel')}</Text></Button>
            <Button disabled={!canSave} onPress={save} variant="default">{renameBusy ? <Spinner size="small" /> : null}<Text>{t('common:actions.save')}</Text></Button>
          </View>
        </View>;
      })() : null}
      <FlashList data={rows} extraData={busy} keyExtractor={sessionKey} style={{ flex: 1 }} keyboardShouldPersistTaps="handled" renderItem={({ item }) => renderRow(item)}
        ListEmptyComponent={<Text style={{ color: palette.muted }}>{t(query.trim() ? 'chat:library.noMatchingChats' : showArchived ? 'chat:library.noArchivedChats' : 'chat:library.noChats')}</Text>} />
      <Button testID="chat-library-new-chat" disabled={Boolean(busy)} onPress={onNewChat} variant="ghost"><Icon name={"plus"} size={20} /><Text>{t('chat:library.newChat')}</Text></Button>
    </OverlaySheet>
    {visible && filtersVisible ? <ConversationFilters
      initial={{ archived: showArchived, hideSubagents: Boolean(chatPreferences.hideSubagentChats), server: serverFilter, project }}
      servers={library.servers.map((entry) => ({ value: entry.id, label: entry.name }))}
      projects={(connectionId) => [...new Map([...library.sessions, ...library.archivedSessions]
        .filter((row) => !connectionId || row.connectionId === connectionId)
        .map((row) => [workspaceKey(row), { value: workspaceKey(row), label: row.projectPath.split('/').pop() || row.projectPath, description: `${row.serverName} · ${row.projectPath}` }])).values()]}
      onClose={() => setFiltersVisible(false)} onApply={(value) => {
        setShowArchived(value.archived); setServer(value.server); setProject(value.project);
        updateChatPreferences({ hideSubagentChats: value.hideSubagents }); setFiltersVisible(false);
      }} /> : null}
    {visible && projectVisible ? <ProjectPicker visible testID="chat-project-picker" activePath={activeProject?.path} onClose={() => setProjectVisible(false)} onSelected={close} /> : null}
    <SessionMoreSheet
      visible={visible && Boolean(more)}
      title={more?.session.title || t('chat:library.untitledChat')}
      policy={more ? library.notificationPolicy(more) : 'default'}
      onClose={() => setMore(undefined)}
      onPolicy={(policy) => {
        if (!more) return;
        void run(sessionKey(more), () => library.manage(more, 'notification', undefined, policy));
      }}
      onMove={more?.contract === 'v2' && more.status.type === 'idle' ? () => { setMoving(more); setMore(undefined); } : undefined}
    />
    <SessionMoveSheet
      key={moving ? sessionKey(moving) : 'no-move'}
      visible={visible && Boolean(moving)}
      row={moving}
      onClose={() => setMoving(undefined)}
      onMove={async (destination) => moving ? library.move(moving, destination) : { confirmed: false }}
    />
  </>;
}

const stylesClasses = {
  "row": "min-h-17 rounded-[16px] border px-3.5 py-2.5 flex-row items-center gap-3",
  "copy": "flex-1 min-w-0 gap-0.75",
  "titleLine": "flex-row items-center gap-2 min-w-0",
  "title": "flex-1 min-w-0 text-[16px] font-semibold",
  "metaLine": "flex-row items-center gap-1.5 min-w-0",
  "chip": "shrink-0 max-w-30 text-[12px] border rounded-[12px] px-2 py-0.75",
  "metaText": "shrink min-w-0",
  "filters": "flex-row items-center gap-2",
  "renameForm": "border rounded-[14px] p-2.5 gap-2",
  "renameActions": "flex-row justify-end gap-2"
} as const;
