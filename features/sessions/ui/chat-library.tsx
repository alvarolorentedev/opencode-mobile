import { useRouter } from 'expo-router';
import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useWorkspaceProjects } from '@/features/projects/index';
import { librarySections, type LibraryEntry } from '@/features/sessions/model/library-sections';
import { defaultLibraryScope, libraryLocations, scopedLibraryRows, type LibraryScope } from '@/features/sessions/model/library-scope';
import type { LibrarySession } from '@/features/sessions/model/workspace-library';
import { useWorkspaceLibrary } from '@/features/sessions/state/use-workspace-library';
import { usePluginSessionOwners } from '@/features/sessions/state/use-plugin-session-owners';
import { useUpdateBlocker } from '@/features/updates/context';
import { useWorkspacePreferences, useWorkspaces } from '@/runtime/workspace';
import { sessionKey } from '@/shared/contracts/workspace';
import { mergePluginSessionOwners, pluginSessionOwnerKey } from '@/shared/contracts/plugin-session-owner';
import { formatRelativeTime } from '@/shared/presentation/format';
import { Button } from '@/shared/ui/button';
import { DrawerSurface } from '@/shared/ui/drawer-surface';
import { Icon } from '@/shared/ui/icon';
import { Input } from '@/shared/ui/input';
import { Text } from '@/shared/ui/text';
import { usePalette } from '@/shared/ui/theme/use-palette';

import { ConversationFilters } from './conversation-filters';
import { LibraryActionSheet, type LibraryAction, type ManageAction } from './library-action-sheet';
import { SessionMoveSheet } from './session-move-sheet';
import { useLibraryOperation } from './use-library-operation';

export function ChatLibrary({ visible, onClose, onNewChat, onSessionOpened }: {
  visible: boolean; onClose: () => void; onNewChat: () => void; onSessionOpened?: () => void;
}) {
  useUpdateBlocker(visible);
  const { t, i18n } = useTranslation();
  const palette = usePalette();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const registry = useWorkspaces();
  const { groups } = useWorkspaceProjects();
  const { chatPreferences, updateChatPreferences } = useWorkspacePreferences();
  const pluginOwners = usePluginSessionOwners();
  const [scope, setScope] = useState<LibraryScope>(() => defaultLibraryScope(!chatPreferences.hideSubagentChats));
  const [filtering, setFiltering] = useState(false);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [target, setTarget] = useState<{ row: LibrarySession; mode: LibraryAction }>();
  const [now, setNow] = useState(Date.now);
  const list = useRef<FlashListRef<LibraryEntry>>(null);
  const browseOffset = useRef(0);
  const restoreOffset = useRef(false);
  const library = useWorkspaceLibrary(visible, scope.archived);
  const { busy, error, setError, reset, run } = useLibraryOperation(visible, t('chat:library.couldNotUpdate'));
  const { refresh } = library;
  useEffect(() => {
    if (!visible) return;
    void refresh();
    const timer = setInterval(() => { setNow(Date.now()); void refresh(); }, 20000);
    return () => clearInterval(timer);
  }, [visible, refresh]);

  const allRows = useMemo(() => [...library.sessions, ...(scope.archived ? library.archivedSessions : [])],
    [library.sessions, library.archivedSessions, scope.archived]);
  const rows = useMemo(() => scopedLibraryRows(allRows, scope, groups, query).filter((row) =>
    !mergePluginSessionOwners(pluginOwners[pluginSessionOwnerKey(row.connectionId, row.sessionId)]).hideFromList),
  [allRows, scope, groups, query, pluginOwners]);
  const entries = useMemo(() => librarySections(rows, now, Boolean(query.trim())), [rows, now, query]);
  const locations = useMemo(() => libraryLocations(groups), [groups]);
  const serverName = registry.connections.find((entry) => entry.id === scope.server)?.name;
  const project = locations.find((entry) => entry.server === scope.server && entry.root === scope.project);
  const workspace = project?.checkouts.find((entry) => entry.directory === scope.workspace);
  const scopeLabel = [serverName ?? scope.server ?? t('common:servers.allServers'),
    project?.label ?? scope.project ?? t('common:servers.allProjects'), workspace?.name].filter(Boolean).join(' · ');
  const unavailable = Boolean(scope.server && !library.servers.some((entry) => entry.id === scope.server));
  const scopedServers = library.servers.filter((entry) => !scope.server || entry.id === scope.server);
  const loading = scopedServers.some((entry) => registry.catalogs[entry.id]?.loading) || Boolean(library.archivedLoading);
  const partial = scopedServers.some((entry) => registry.catalogs[entry.id]?.error || registry.catalogs[entry.id]?.complete === false)
    || Boolean(library.archivedError);
  const clearScope = () => setScope((value) => ({ ...value, server: undefined, project: undefined, workspace: undefined }));
  const restoreBrowse = () => { restoreOffset.current = true; };
  const cancelSearch = () => {
    Keyboard.dismiss(); setQuery(''); setSearching(false); restoreBrowse();
  };
  const close = () => {
    reset(); setTarget(undefined); setFiltering(false); cancelSearch(); onClose();
  };
  const setMode = (mode?: LibraryAction) => {
    setError(undefined);
    setTarget((current) => current && mode ? { ...current, mode } : undefined);
  };
  const manage = (action: ManageAction, title?: string, policy?: import('@/shared/preferences/session-notification-policy').SessionNotificationPolicy) => {
    if (!target) return;
    void run(sessionKey(target.row), () => library.manage(target.row, action, title, policy), () => setTarget(undefined));
  };
  const openRow = (row: LibrarySession) => void run(sessionKey(row), () => registry.navigate(row), () => { close(); onSessionOpened?.(); });
  const parentOf = (row: LibrarySession) => allRows.find((candidate) =>
    candidate.connectionId === row.connectionId && candidate.sessionId === row.session.parentID);
  function renderRow(row: LibrarySession) {
    const key = sessionKey(row);
    const label = row.session.title || t('chat:library.untitledChat');
    const owner = mergePluginSessionOwners(pluginOwners[pluginSessionOwnerKey(row.connectionId, row.sessionId)]);
    const location = locations.find((entry) => entry.server === row.connectionId &&
      (entry.root === row.projectPath || entry.checkouts.some((checkout) => checkout.directory === row.projectPath)));
    const parent = row.session.parentID ? parentOf(row)?.session.title : undefined;
    const metadata = row.session.parentID
      ? [parent || t('chat:library.subagentConversation'), row.serverName]
      : [row.serverName, location?.label ?? row.projectPath.split('/').filter(Boolean).pop()];
    return <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, minHeight: 52,
      borderRadius: 14, backgroundColor: row.current ? palette.bubbleUser : 'transparent' }}>
      <Pressable accessibilityRole="button" accessibilityState={{ selected: row.current, busy: busy === key }}
        accessibilityLabel={[t('chat:library.open', { title: label }), row.serverName, row.projectPath,
          ...owner.badges, row.status.type !== 'idle' ? t('chat:library.running') : undefined, row.unread ? t('chat:library.unread') : undefined].filter(Boolean).join(', ')}
        onPress={() => openRow(row)} style={{ flex: 1, minWidth: 0, paddingVertical: 8, paddingHorizontal: 8, gap: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0, width: '100%' }}>
          {row.favorite ? <Icon testID={`chat-library-favorite-${row.sessionId}`} name="star" size={16} color={palette.tint} /> : null}
          {row.unread ? <Icon name="circle" size={8} color={palette.tint} /> : null}
          {row.status.type !== 'idle' ? <Icon name="progress-clock" size={16} color={palette.tint} /> : null}
          <Text numberOfLines={1} variant="title" style={{ flex: 1, minWidth: 0 }}>{label}</Text>
        </View>
        <Text numberOfLines={1} variant="label" className="text-muted-foreground">
          {[...owner.badges, ...metadata, row.status.type !== 'idle' ? t('chat:library.running') : undefined, row.archived ? t('chat:library.archivedAt', { time: formatRelativeTime(row.session.time.archived ?? row.session.time.updated) })
            : formatRelativeTime(row.session.time.updated)].filter(Boolean).join(' · ')}
        </Text>
      </Pressable>
      <Button variant="ghost" size="icon" accessibilityLabel={`${t('chat:sessionMore.more')} · ${label}`}
        onPress={() => { Keyboard.dismiss(); setError(undefined); setTarget({ row, mode: 'actions' }); }}>
        <Icon name="dots-horizontal" size={20} color={palette.muted} />
      </Button>
    </View>;
  }
  return <DrawerSurface visible={visible} onClose={close} title={t('chat:library.conversations')} testID="chat-library">
    <View style={{ flex: 1, paddingTop: insets.top, paddingBottom: insets.bottom }}>
      {filtering ? <ConversationFilters initial={scope} groups={groups} servers={registry.connections} defaultSubagents={false}
        onClose={() => { setFiltering(false); restoreBrowse(); }} onApply={(value) => {
          setScope(value); updateChatPreferences({ hideSubagentChats: !value.subagents }); setFiltering(false); restoreBrowse();
        }} /> : <>
        <View className="flex-row items-center justify-between px-3">
          <Text variant="heading">{t('chat:library.conversations')}</Text>
          <View className="flex-row items-center">
            <Button testID="chat-library-new-chat" variant="ghost" size="icon" disabled={Boolean(busy)}
              accessibilityLabel={t('chat:library.newChat')} onPress={() => { reset(); cancelSearch(); onNewChat(); }}><Icon name="square-edit-outline" size={22} /></Button>
            <Button variant="ghost" size="icon" accessibilityLabel={t('common:actions.close')} onPress={close}><Icon name="close" size={22} /></Button>
          </View>
        </View>
        <View className="px-4 gap-2 pb-2">
          {searching ? <View className="flex-row items-center gap-1">
            <View className="flex-1 min-w-0 flex-row items-center gap-2 rounded-full bg-surface-alt px-3">
              <Icon name="magnify" size={20} color={palette.muted} />
              <Input autoFocus testID="chat-library-search" className="flex-1 w-auto border-0 shadow-none bg-transparent dark:bg-transparent px-0 focus-visible:ring-0 focus-visible:border-transparent" value={query} onChangeText={setQuery}
                accessibilityLabel={t('chat:library.searchPlaceholder')} placeholder={t('chat:library.searchPlaceholder')} />
              {query ? <Button variant="ghost" size="icon" accessibilityLabel={t('common:actions.remove')} onPress={() => setQuery('')}><Icon name="close" size={18} /></Button> : null}
            </View>
            <Button variant="ghost" onPress={cancelSearch}><Text>{t('common:actions.cancel')}</Text></Button>
          </View> : <Button testID="chat-library-search" variant="secondary" className="justify-start"
            onPress={() => { setSearching(true); restoreOffset.current = false; }}>
            <Icon name="magnify" size={20} /><Text className="text-muted-foreground">{t('chat:library.searchPlaceholder')}</Text>
          </Button>}
          <Button testID="chat-filters-button" variant="ghost" className="justify-start px-1"
            accessibilityLabel={`${t('chat:library.filters')}: ${scopeLabel}`}
            onPress={() => { Keyboard.dismiss(); setFiltering(true); }}>
            <Icon name="tune-variant" size={18} /><Text numberOfLines={2} style={{ flex: 1 }}>{scopeLabel}</Text><Icon name="chevron-down" size={18} />
          </Button>
          {scope.server || scope.project || scope.workspace ? <View className="flex-row flex-wrap gap-2">
            {scope.server ? <Button variant="secondary" size="sm" onPress={clearScope}><Text>{serverName ?? scope.server}</Text><Icon name="close" size={14} /></Button> : null}
            {scope.project ? <Button variant="secondary" size="sm" onPress={() => setScope({ ...scope, project: undefined, workspace: undefined })}>
              <Text>{project?.label ?? scope.project}</Text><Icon name="close" size={14} /></Button> : null}
            {scope.workspace ? <Button variant="secondary" size="sm" onPress={() => setScope({ ...scope, workspace: undefined })}>
              <Text>{workspace?.name ?? scope.workspace}</Text><Icon name="close" size={14} /></Button> : null}
          </View> : null}
          {scope.archived || scope.subagents ? <View className="flex-row flex-wrap gap-2">
            {scope.archived ? <Button variant="secondary" size="sm" onPress={() => setScope({ ...scope, archived: false })}>
              <Text>{t('chat:library.showArchived')}</Text><Icon name="close" size={14} /></Button> : null}
            {scope.subagents ? <Button variant="secondary" size="sm" onPress={() => { setScope({ ...scope, subagents: false }); updateChatPreferences({ hideSubagentChats: true }); }}>
              <Text>{t('chat:library.showSubagents')}</Text><Icon name="close" size={14} /></Button> : null}
          </View> : null}
        </View>
        {partial && rows.length ? <View className="px-4 pb-2">
          <Text variant="description" className="text-muted-foreground">{t('chat:library.partial')}</Text>
          <Button variant="ghost" onPress={() => { void refresh(); if (scope.archived) void library.refreshArchived(); }}>
            <Text>{t('common:actions.retry')}</Text>
          </Button>
        </View> : null}
        {error && !target ? <Text accessibilityRole="alert" className="text-destructive px-4">{error}</Text> : null}
        <FlashList ref={list} data={entries} extraData={busy} keyExtractor={(item) => `${item.kind}:${item.id}`}
          getItemType={(item) => item.kind} contentContainerStyle={{ paddingHorizontal: 8 }} style={{ flex: 1 }} keyboardShouldPersistTaps="handled" scrollEventThrottle={16}
          onScroll={(event) => { if (!searching) browseOffset.current = event.nativeEvent.contentOffset.y; }}
          onContentSizeChange={() => { if (restoreOffset.current) { restoreOffset.current = false; list.current?.scrollToOffset({ offset: browseOffset.current, animated: false }); } }}
          renderItem={({ item }) => item.kind === 'session' ? renderRow(item.row) : <Text variant="label" className="text-muted-foreground px-4 pt-3 pb-1">
            {item.date !== undefined ? new Intl.DateTimeFormat(i18n.resolvedLanguage || 'en', { dateStyle: 'medium' }).format(item.date)
              : t(`chat:library.section.${item.id}`)}
          </Text>}
          ListEmptyComponent={<View className="px-4 py-6 gap-3">
            {unavailable ? <View className="rounded-control bg-surface-alt p-4 gap-3">
              <View className="flex-row items-center gap-2">
                <Icon name="alert-outline" size={20} color={palette.muted} />
                <Text variant="title" style={{ flex: 1 }}>{serverName ?? scope.server} · {t('common:servers.status.idle')}</Text>
              </View>
              <Button variant="outline" onPress={() => { close(); router.push('/settings'); }}>
                <Text>{t('common:actions.openSettings')}</Text>
              </Button>
            </View> : null}
            {loading ? <View accessibilityLabel={t('chat:library.loading')} className="gap-3">
              {[0, 1, 2].map((item) => <View key={item} className="h-12 rounded-control bg-surface-alt" />)}
            </View> : null}
            {!loading && !unavailable ? <Text className="text-muted-foreground">
              {t(unavailable || partial || !library.servers.length ? 'common:labels.unavailable'
                : query.trim() || scope.server || scope.project || scope.workspace ? 'chat:library.noMatchingChats' : 'chat:library.noChats')}
            </Text> : null}
            {query ? <Button variant="outline" onPress={() => setQuery('')}><Text>{t('chat:library.clearSearch')}</Text></Button> : null}
            {scope.server || scope.project || scope.workspace ? <Button variant="outline" onPress={clearScope}><Text>{t('chat:library.allWorkspaces')}</Text></Button> : null}
            {unavailable || !library.servers.length ? <Button variant="outline" onPress={() => { close(); router.push('/settings'); }}>
              <Text>{t('common:actions.openSettings')}</Text>
            </Button> : null}
            {unavailable || partial ? <Button variant="outline" onPress={() => { void refresh(); if (scope.archived) void library.refreshArchived(); }}><Text>{t('common:actions.retry')}</Text></Button> : null}
          </View>} />
      </>}
    </View>
    {target && target.mode !== 'move' ? <LibraryActionSheet key={sessionKey(target.row)} row={target.row} mode={target.mode}
      canArchive={!target.row.archived && library.canArchive && target.row.contract === 'v2' && target.row.status.type === 'idle'}
      canMove={target.row.contract === 'v2' && target.row.status.type === 'idle'} parent={parentOf(target.row)}
      policy={library.notificationPolicy(target.row)} busy={busy === sessionKey(target.row)} error={error} onMode={setMode} onManage={manage}
      onOpenParent={openRow} /> : null}
    <SessionMoveSheet key={target?.mode === 'move' ? sessionKey(target.row) : 'no-move'} visible={visible && target?.mode === 'move'}
      row={target?.mode === 'move' ? target.row : undefined} onClose={() => setTarget(undefined)}
      onMove={(destination) => target ? library.move(target.row, destination) : Promise.resolve({ confirmed: false })} />
  </DrawerSurface>;
}
