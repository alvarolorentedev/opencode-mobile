import { UpdateBlockingSheet as OverlaySheet } from '@/features/updates/index';
import { cn } from '@/shared/ui/cn';
import { Spinner } from '@/shared/ui/spinner';
import { Text } from '@/shared/ui/text';
import { TextField } from '@/shared/ui/text-field';
import { Button } from '@/shared/ui/button';
import { ListRow } from '@/shared/ui/list-row';
import { Icon } from '@/shared/ui/icon';
import { FlashList } from '@shopify/flash-list';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';

import { SwipeRow, type SwipeRowAction } from '@/shared/ui/swipe-row';
import { librarySections } from '@/features/sessions/model/library-sections';
import { ConversationFilters } from './conversation-filters';
import { SessionMoreSheet } from './session-more-sheet';
import { SessionMoveSheet } from './session-move-sheet';

import { ProjectPicker } from '@/features/projects/index';
import { formatRelativeTime } from '@/shared/presentation/format';
import { useWorkspacePreferences , useWorkspaces } from '@/runtime/workspace';
import { useProjects } from '@/features/projects/context';
import { useLibraryOperation } from './use-library-operation';
import { useWorkspaceLibrary } from '@/features/sessions/state/use-workspace-library';
import { sessionKey, workspaceKey } from '@/shared/contracts/workspace';
import { selectLibrarySessions, type LibrarySession } from '@/features/sessions/model/workspace-library';
import { usePalette } from '@/shared/ui/theme/use-palette';

export function ChatLibrary({ visible, onClose, onNewChat }: { visible: boolean; onClose: () => void; onNewChat: () => void }) {
  const { t, i18n } = useTranslation();
  const palette = usePalette();
  const { activeProject } = useProjects();
  const { chatPreferences, updateChatPreferences } = useWorkspacePreferences();
  const registry = useWorkspaces();
  const [now, setNow] = useState(() => Date.now());
  const [filtersVisible, setFiltersVisible] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const library = useWorkspaceLibrary(visible, showArchived);
  const multipleServers = library.servers.length > 1;
  const [projectVisible, setProjectVisible] = useState(false);
  const [query, setQuery] = useState('');
  const [server, setServer] = useState('');
  const [projectFilter, setProject] = useState('');
  const serverFilter = library.servers.some((entry) => entry.id === server) ? server : '';
  const project = [...library.sessions, ...library.archivedSessions].some((row) => workspaceKey(row) === projectFilter) ? projectFilter : '';
  const [renaming, setRenaming] = useState<LibrarySession>();
  const [rowMenu, setRowMenu] = useState<LibrarySession>();
  const [more, setMore] = useState<LibrarySession>();
  const [moving, setMoving] = useState<LibrarySession>();
  const [title, setTitle] = useState('');
  const { busy, error, setError, reset, run } = useLibraryOperation(visible, t('chat:library.couldNotUpdate'));
  const { refresh } = library;
  useEffect(() => {
    if (!visible) return;
    void refresh();
    const timer = setInterval(() => { setNow(Date.now()); void refresh(); }, 20000);
    return () => clearInterval(timer);
  }, [visible, refresh]);
  const close = () => { reset(); setProjectVisible(false); setRenaming(undefined); setRowMenu(undefined); setMore(undefined); setMoving(undefined); onClose(); };
  const rows = selectLibrarySessions(library.sessions, library.archivedSessions, {
    showArchived,
    hideSubagentChats: Boolean(chatPreferences.hideSubagentChats),
    connectionId: multipleServers ? serverFilter : undefined,
    projectKey: project,
    query,
  });
  function rowActions(row: LibrarySession): SwipeRowAction[] {
    const key = sessionKey(row);
    const label = row.session.title || t('chat:library.untitledChat');
    const running = row.status.type !== 'idle';
    const canArchiveRow = !row.archived && library.canArchive && row.contract === 'v2' && !row.session.parentID && !running;
    return row.archived ? [
      { label: t('chat:library.restore'), icon: 'archive-arrow-up-outline' as const, onPress: () => void run(key, () => library.manage(row, 'restore')) },
      { label: t('common:actions.delete'), icon: 'delete-outline' as const, onPress: () => void run(key, () => library.manage(row, 'delete')) },
    ] : [
      { label: t('chat:library.rename'), icon: 'pencil-outline' as const, onPress: () => { setRenaming(row); setTitle(label); setError(undefined); } },
      { label: t(row.favorite ? 'chat:library.unfavorite' : 'chat:library.favorite'), icon: row.favorite ? 'star-off-outline' as const : 'star-outline' as const, onPress: () => void run(key, () => library.manage(row, 'favorite', row.session.title)) },
      { label: t('chat:library.archive'), icon: 'archive-outline' as const, disabled: !canArchiveRow, onPress: () => void run(key, () => library.manage(row, 'archive')) },
      ...(!row.session.parentID ? [{ label: t('chat:sessionMore.more'), icon: 'dots-horizontal' as const, onPress: () => setMore(row) }] : []),
      { label: t('common:actions.delete'), icon: 'delete-outline' as const, onPress: () => void run(key, () => library.manage(row, 'delete')) },
    ];
  }
  function renderRow(row: LibrarySession) {
    const key = sessionKey(row);
    const label = row.session.title || t('chat:library.untitledChat');
    const running = row.status.type !== 'idle';
    const inFlight = busy === key;
    const policy = library.notificationPolicy(row);
    const actions = rowActions(row);
    return <View className={cn("pb-2")}>
      <SwipeRow title={label} actions={actions}>
        <View className="flex-row items-center">
        <Pressable accessibilityRole="button" accessibilityState={{ selected: row.current, busy: inFlight }}
          accessibilityLabel={`${t('chat:library.open', { title: label })}, ${row.serverName}, ${row.projectPath}${row.unread ? `, ${t('chat:library.unread')}` : ''}`} accessibilityHint={t('chat:library.swipeChatActions')}
          onPress={() => void run(key, () => registry.navigate(row), close)}
          className={cn(stylesClasses.row, "flex-1")} style={[{ backgroundColor: row.current ? palette.surfaceAlt : 'transparent' }]}>
          {inFlight ? <Spinner size={20} color={palette.tint} testID="chat-library-busy" />
            : <MaterialCommunityIcons name={row.favorite ? 'star-outline' : 'message-outline'} size={20} color={row.current || running || row.favorite || row.unread ? palette.tint : palette.muted} />}
          <View className={cn(stylesClasses.copy)}>
            <View className={cn(stylesClasses.titleLine)}>{row.unread ? <MaterialCommunityIcons name="circle" size={9} color={palette.tint} /> : null}{running ? <MaterialCommunityIcons name="progress-clock" size={15} color={palette.tint} /> : null}<Text numberOfLines={1} className={cn(stylesClasses.title, "text-foreground")}>{label}</Text>{!row.session.parentID && policy !== 'default' ? <MaterialCommunityIcons name={policy === 'muted' ? 'bell-off-outline' : policy === 'attention' ? 'bell-badge-outline' : 'bell-ring-outline'} size={14} color={palette.muted} /> : null}</View>
            <View className={cn(stylesClasses.metaLine)}>
              {multipleServers ? <Text testID="chat-library-server-chip" numberOfLines={1} className={cn(stylesClasses.chip, "text-muted-foreground border-border")}>{row.serverName}</Text> : null}
              <Text numberOfLines={1} className={cn(stylesClasses.metaText, "text-muted-foreground")}>{row.projectPath.split('/').pop()}{' · '}{row.archived
                ? t('chat:library.archivedAt', { time: formatRelativeTime(row.session.time.archived ?? row.session.time.updated) })
                : row.preview || (running ? t('chat:library.running') : formatRelativeTime(row.session.time.updated))}</Text>
            </View>
          </View>
        </Pressable>
        <Button variant="ghost" size="icon" accessibilityLabel={`${t('chat:sessionMore.more')} · ${label}`} onPress={() => setRowMenu(row)}>
          <Icon name="dots-horizontal" size={20} />
        </Button>
        </View>
      </SwipeRow>
    </View>;
  }
  return <>
    <OverlaySheet visible={visible && !projectVisible && !filtersVisible && !rowMenu && !more && !moving} fullScreen
      title={t('chat:cards.opencode')} testID="chat-library" scrollable={false} onClose={close}
      headerAction={<Button testID="chat-filters-button" variant="ghost" size="icon" accessibilityLabel={t('chat:library.filters')}
        onPress={() => setFiltersVisible(true)}><Icon name="filter-variant" size={24} /></Button>}>
      <Button testID="chat-library-new-chat" disabled={Boolean(busy)} onPress={onNewChat}><Icon name="plus" size={20} /><Text>{t('chat:library.newChat')}</Text></Button>
      <TextField testID="chat-library-search" label={t('chat:library.searchPlaceholder')} placeholder={t('chat:library.searchPlaceholder')} value={query} onChangeText={setQuery}></TextField>
      <View className="flex-row flex-wrap gap-2">
        {serverFilter ? <Button variant="secondary" onPress={() => setFiltersVisible(true)}><Text>{library.servers.find((entry) => entry.id === serverFilter)?.name}</Text></Button> : null}
        {project ? <Button variant="secondary" onPress={() => setFiltersVisible(true)}><Text>{[...library.sessions, ...library.archivedSessions].find((row) => workspaceKey(row) === project)?.projectPath.split('/').pop()}</Text></Button> : null}
        {showArchived || chatPreferences.hideSubagentChats ? <Button variant="secondary" onPress={() => setFiltersVisible(true)}><Icon name="filter-variant" /><Text>{t('chat:library.filters')}</Text></Button> : null}
      </View>
      <ListRow testID="chat-library-project-button" title={t('common:tabs.projects')} onPress={() => setProjectVisible(true)}
        left={({ color }) => <Icon name="folder-outline" color={color} />}
        right={({ color }) => <Icon name="chevron-right" color={color} />} />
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
      <FlashList data={librarySections(rows, now)} extraData={busy} keyExtractor={(item) => `${item.kind}:${item.id}`}
        getItemType={(item) => item.kind} style={{ flex: 1 }} keyboardShouldPersistTaps="handled" renderItem={({ item }) =>
          item.kind === 'session' ? renderRow(item.row) : <Text variant="label" className="text-muted-foreground px-2 pt-3 pb-1">
            {item.date !== undefined ? new Intl.DateTimeFormat(i18n?.resolvedLanguage || i18n?.language || 'en', { dateStyle: 'medium' }).format(item.date)
              : t(`chat:library.section.${item.id}`)}
          </Text>}
        ListEmptyComponent={<Text style={{ color: palette.muted }}>{t(query.trim() ? 'chat:library.noMatchingChats' : 'chat:library.noChats')}</Text>} />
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
    {visible && rowMenu ? <OverlaySheet visible title={rowMenu.session.title || t('chat:library.untitledChat')}
      onClose={() => setRowMenu(undefined)} testID="chat-library-actions" fitContent>
      {rowActions(rowMenu).map((action) => <Button key={action.label} variant="ghost" disabled={action.disabled}
        onPress={() => { setRowMenu(undefined); action.onPress(); }}><Icon name={action.icon} /><Text>{action.label}</Text></Button>)}
    </OverlaySheet> : null}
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
  "row": "min-h-target rounded-[12px] px-2 py-2 flex-row items-center gap-3",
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
