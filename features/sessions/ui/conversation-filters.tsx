import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';

import { UpdateBlockingSheet as OverlaySheet } from '@/features/updates/index';
import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { ListRow } from '@/shared/ui/list-row';
import { Switch } from '@/shared/ui/switch';
import { Text } from '@/shared/ui/text';

export type ConversationFiltersValue = { archived: boolean; hideSubagents: boolean; server: string; project: string };
type Option = { value: string; label: string; description?: string };

export function ConversationFilters({ initial, servers, projects, onClose, onApply }: {
  initial: ConversationFiltersValue; servers: Option[]; projects: (server: string) => Option[];
  onClose: () => void; onApply: (value: ConversationFiltersValue) => void;
}) {
  const { t } = useTranslation();
  const [value, setValue] = useState(initial);
  const radio = (option: Option, selected: boolean, onPress: () => void) => <ListRow key={option.value}
    title={option.label} description={option.description} accessibilityRole="radio" accessibilityState={{ checked: selected }}
    right={({ color }) => <Icon name={selected ? 'radiobox-marked' : 'radiobox-blank'} color={color} />} onPress={onPress} />;
  return <OverlaySheet visible fullScreen title={t('chat:library.filters')} onClose={onClose} scrollable={false} testID="conversation-filters">
    <ScrollView className="flex-1" keyboardShouldPersistTaps="handled">
      <View className="flex-row items-center justify-between min-h-target">
        <Text>{t('chat:library.showArchived')}</Text>
        <Switch testID="chat-show-archived" checked={value.archived} accessibilityLabel={t('chat:library.showArchived')}
          onCheckedChange={(archived) => setValue({ ...value, archived, project: '' })} />
      </View>
      <View className="flex-row items-center justify-between min-h-target">
        <Text>{t('chat:library.hideSubagents')}</Text>
        <Switch testID="chat-hide-subagents" checked={value.hideSubagents} accessibilityLabel={t('chat:library.hideSubagentChats')}
          onCheckedChange={(hideSubagents) => setValue({ ...value, hideSubagents })} />
      </View>
      <Text variant="title" className="mt-4">{t('common:servers.server')}</Text>
      {[{ value: '', label: t('common:servers.allServers') }, ...servers].map((option) =>
        radio(option, value.server === option.value, () => setValue({ ...value, server: option.value, project: '' })))}
      <Text variant="title" className="mt-4">{t('common:tabs.projects')}</Text>
      {[{ value: '', label: t('common:servers.allProjects') }, ...projects(value.server)].map((option) =>
        radio(option, value.project === option.value, () => setValue({ ...value, project: option.value })))}
    </ScrollView>
    <View className="flex-row gap-2">
      <Button variant="outline" onPress={() => setValue({ archived: false, hideSubagents: false, server: '', project: '' })}><Text>{t('chat:library.clearFilters')}</Text></Button>
      <Button testID="chat-apply-filters" className="flex-1" onPress={() => onApply(value)}><Text>{t('chat:library.applyFilters')}</Text></Button>
    </View>
  </OverlaySheet>;
}
