import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';

import { useWorkspaceProjects } from '@/features/projects/index';
import { defaultLibraryScope, libraryLocations, type LibraryScope } from '@/features/sessions/model/library-scope';
import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { Input } from '@/shared/ui/input';
import { ListRow } from '@/shared/ui/list-row';
import { useOverlayDismiss } from '@/shared/ui/portal';
import { Switch } from '@/shared/ui/switch';
import { Text } from '@/shared/ui/text';

type Panel = 'summary' | 'server' | 'project' | 'workspace';
type Option = { key: string; label: string; description?: string; server?: string };

export function ConversationFilters({ initial, groups, servers, defaultSubagents, onClose, onApply }: {
  initial: LibraryScope; groups: ReturnType<typeof useWorkspaceProjects>['groups'];
  servers: { id: string; name: string }[]; defaultSubagents: boolean;
  onClose: () => void; onApply: (value: LibraryScope) => void;
}) {
  const { t } = useTranslation();
  const [value, setValue] = useState(initial);
  const [panel, setPanel] = useState<Panel>('summary');
  const [query, setQuery] = useState('');
  useOverlayDismiss(true, () => {
    if (panel === 'summary') onClose();
    else { setQuery(''); setPanel('summary'); }
  });
  const locations = useMemo(() => libraryLocations(groups), [groups]);
  const all = {
    server: t('common:servers.allServers'), project: t('common:servers.allProjects'),
    workspace: t('chat:library.allWorkspaces'),
  };
  const labels = {
    server: t('common:servers.server'), project: t('common:tabs.projects'), workspace: t('chat:library.workspace'),
  };
  const projects = locations.filter((entry) => !value.server || entry.server === value.server);
  const project = projects.find((entry) => entry.root === value.project && (!value.server || entry.server === value.server));
  const options: Record<Exclude<Panel, 'summary'>, Option[]> = {
    server: servers.map((entry) => ({ key: entry.id, label: entry.name })),
    project: projects.map((entry) => ({ key: entry.root, label: entry.label, description: [entry.serverName, entry.root].join(' · '), server: entry.server })),
    workspace: (project ? [project] : projects).flatMap((entry) => entry.checkouts.map((checkout) => ({
      key: checkout.directory, label: checkout.name, description: [entry.serverName, entry.label, checkout.branch, checkout.directory].filter(Boolean).join(' · '), server: entry.server,
    }))),
  };
  const open = (next: Panel) => { setQuery(''); setPanel(next); };
  function choose(key: string, server?: string) {
    if (panel === 'server') setValue({ ...value, server: key || undefined, project: undefined, workspace: undefined });
    if (panel === 'project') setValue({ ...value, server: key ? server : value.server, project: key || undefined, workspace: undefined });
    if (panel === 'workspace') {
      const owner = locations.find((entry) => entry.server === server && entry.checkouts.some((checkout) => checkout.directory === key));
      setValue({ ...value, server: key ? server : value.server, project: key ? owner?.root : value.project, workspace: key || undefined });
    }
    open('summary');
  }
  if (panel !== 'summary') {
    const choices: Option[] = [{ key: '', label: all[panel] }, ...options[panel]];
    const selected = value[panel] ?? '';
    return <View testID={`chat-scope-${panel}-options`} className="flex-1">
      <View className="flex-row items-center gap-2 px-2">
        <Button variant="ghost" size="icon" accessibilityLabel={t('common:actions.back')} onPress={() => open('summary')}><Icon name="arrow-left" /></Button>
        <Text variant="heading">{labels[panel]}</Text>
      </View>
      <View className="px-4 pb-2"><Input value={query} onChangeText={setQuery} placeholder={t('chat:library.searchPlaceholder')} accessibilityLabel={t('chat:library.searchPlaceholder')} /></View>
      <ScrollView keyboardShouldPersistTaps="handled">
        {choices.filter((option) => [option.label, option.description].some((text) => text?.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())))
          .map((option) => <ListRow key={JSON.stringify([option.server, option.key])} title={option.label} description={option.description}
            accessibilityRole="radio" accessibilityState={{ checked: selected === option.key }}
            right={({ color }) => selected === option.key ? <Icon name="check" color={color} /> : null}
            onPress={() => choose(option.key, option.server)} />)}
      </ScrollView>
    </View>;
  }
  const workspace = (project ? [project] : projects).flatMap((entry) => entry.checkouts).find((entry) => entry.directory === value.workspace);
  const summaries = {
    server: servers.find((entry) => entry.id === value.server)?.name ?? value.server ?? all.server,
    project: project?.label ?? value.project ?? all.project,
    workspace: workspace?.name ?? value.workspace ?? all.workspace,
  };
  return <View testID="conversation-filters" className="flex-1">
    <View className="flex-row items-center justify-between px-2">
      <Button variant="ghost" size="icon" accessibilityLabel={t('common:actions.back')} onPress={onClose}><Icon name="arrow-left" /></Button>
      <Text variant="heading">{t('chat:library.scopeTitle')}</Text>
      <View />
    </View>
    <ScrollView keyboardShouldPersistTaps="handled" className="flex-1">
      {(['server', 'project', 'workspace'] as const).map((field) => <ListRow key={field} testID={`chat-scope-${field}`} title={labels[field]}
        right={({ color }) => <View className="flex-row items-center gap-1 shrink">
          <Text numberOfLines={2} variant="description" className="text-muted-foreground">{summaries[field]}</Text>
          <Icon name="chevron-right" color={color} />
        </View>} onPress={() => open(field)} />)}
      <View className="flex-row items-center justify-between min-h-target px-3">
        <Text>{t('chat:library.showArchived')}</Text><Switch testID="chat-show-archived" checked={value.archived}
          accessibilityLabel={t('chat:library.showArchived')} onCheckedChange={(archived) => setValue({ ...value, archived })} />
      </View>
      <View className="flex-row items-center justify-between min-h-target px-3">
        <Text>{t('chat:library.showSubagents')}</Text><Switch testID="chat-show-subagents" checked={value.subagents}
          accessibilityLabel={t('chat:library.showSubagents')} onCheckedChange={(subagents) => setValue({ ...value, subagents })} />
      </View>
    </ScrollView>
    <View className="flex-row gap-2 px-3">
      <Button variant="outline" className="flex-1" onPress={() => setValue(defaultLibraryScope(defaultSubagents))}><Text>{t('chat:library.clearFilters')}</Text></Button>
      <Button testID="chat-apply-filters" className="flex-1" onPress={() => onApply(value)}><Text>{t('chat:library.applyFilters')}</Text></Button>
    </View>
  </View>;
}
