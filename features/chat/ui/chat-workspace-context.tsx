import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';

import { useConnection } from '@/features/connections/context';
import { useProjectCheckouts } from '@/features/projects/index';
import { useWorkspaces } from '@/runtime/workspace';
import { UpdateBlockingSheet as OverlaySheet } from '@/features/updates/index';
import { Icon } from '@/shared/ui/icon';
import { ListRow } from '@/shared/ui/list-row';
import { Text } from '@/shared/ui/text';
import { usePalette } from '@/shared/ui/theme/use-palette';

// Context is informational. Changing the execution target belongs to New chat.
export function ChatWorkspaceContext() {
  const { t } = useTranslation();
  const palette = usePalette();
  const { activeProject, activeCheckout } = useProjectCheckouts();
  const { connection } = useConnection();
  const { focus, connections } = useWorkspaces();
  const [visible, setVisible] = useState(false);
  const server = connections.find((entry) => entry.id === focus?.connectionId);
  const workspace = activeCheckout?.isMain ? t('project:worktrees.local') : activeCheckout?.name;
  const branch = activeCheckout?.branch;
  const location = [server?.name, activeProject?.label, branch || workspace].filter(Boolean).join(' · ');
  const status = t(`common:servers.status.${connection.status}`);
  return <>
    <Pressable testID="chat-workspace-context" accessibilityRole="button" accessibilityLabel={[status, location].filter(Boolean).join(', ')}
      onPress={() => setVisible(true)} className="min-h-target flex-row items-center gap-2 px-4">
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: connection.status === 'connected' ? palette.success : palette.muted }} />
      <Text numberOfLines={1} variant="description" className="flex-1 text-muted-foreground">{location || status}</Text>
      <Icon name="chevron-down" size={16} color={palette.muted} />
    </Pressable>
    <OverlaySheet visible={visible} title={t('common:servers.projectContext')} fitContent onClose={() => setVisible(false)}>
      <ListRow title={t('common:servers.server')} description={[server?.name, status].filter(Boolean).join(' · ')} />
      <ListRow title={t('common:tabs.projects')} description={activeProject?.path || t('common:labels.unavailable')} />
      <ListRow title={t('common:servers.workingDirectory')} description={[workspace, branch, activeCheckout?.directory].filter(Boolean).join(' · ') || t('common:labels.unavailable')} />
    </OverlaySheet>
  </>;
}
