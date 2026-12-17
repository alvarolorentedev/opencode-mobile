import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { UpdateBlockingSheet } from '@/features/updates/index';
import { useWorkspaces } from '@/runtime/workspace';
import { Icon } from '@/shared/ui/icon';
import { ListRow } from '@/shared/ui/list-row';

export type WorkspaceUtility = 'terminal' | 'projects' | 'settings';

export function WorkspaceUtilitiesSheet({ visible, onClose, onSelect }: {
  visible: boolean;
  onClose: () => void;
  onSelect: (utility: WorkspaceUtility) => void;
}) {
  const { t } = useTranslation();
  const { connections, focus, terminalTarget } = useWorkspaces();
  const describe = (target: typeof focus) => {
    if (!target) return undefined;
    const server = connections.find(({ id }) => id === target.connectionId)?.name;
    const checkout = target.projectPath.split(/[/\\]/).filter(Boolean).at(-1);
    return [server, checkout].filter(Boolean).join(' · ') || undefined;
  };
  const rows = [
    { name: 'terminal', icon: 'console', description: describe(terminalTarget ?? focus) },
    { name: 'projects', icon: 'folder-outline', description: describe(focus) },
    { name: 'settings', icon: 'cog-outline', description: undefined },
  ] as const;

  return <UpdateBlockingSheet visible={visible} title={t('common:tabs.more')} variant="actions"
    fitContent onClose={onClose} testID="workspace-utilities-sheet">
    {rows.map(({ name, icon, description }, index) => <View key={name}>
      {index > 0 ? <View className="h-px bg-border mx-4" /> : null}
      <ListRow title={t(`common:tabs.${name}`)} description={description}
        accessibilityLabel={t(`common:tabs.${name}`)} accessibilityHint={description}
        left={({ color }) => <Icon name={icon} size={24} color={color} />}
        right={({ color }) => <Icon name="chevron-right" size={20} color={color} />}
        onPress={() => onSelect(name)} />
    </View>)}
  </UpdateBlockingSheet>;
}
