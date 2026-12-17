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

export function useChatWorkspaceLabel() {
  const { t } = useTranslation();
  const { activeProject, activeCheckout } = useProjectCheckouts();
  const { connection } = useConnection();
  const { focus, connections } = useWorkspaces();
  const server = connections.find((entry) => entry.id === focus?.connectionId);
  const workspace = activeCheckout?.isMain ? t('project:worktrees.local') : activeCheckout?.name;
  const branch = activeCheckout?.branch;
  return { activeProject, activeCheckout, workspace, branch, server, connection,
    location: [server?.name, activeProject?.label, branch || workspace].filter(Boolean).join(' · '),
    status: t(`common:servers.status.${connection.status}`) };
}

// Context is informational. Changing the execution target belongs to New chat.
export function ChatWorkspaceContext({ title }: { title: string }) {
  const { t } = useTranslation();
  const palette = usePalette();
  const { activeProject, activeCheckout, workspace, branch, server, connection, location, status } = useChatWorkspaceLabel();
  const [visible, setVisible] = useState(false);
  return <>
    <Pressable testID="chat-workspace-context" accessibilityRole="button" accessibilityLabel={[title, status, location].filter(Boolean).join(', ')}
      onPress={() => setVisible(true)} style={{ flex: 1, minWidth: 0, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 2 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', maxWidth: '100%', gap: 2 }}>
        <Text numberOfLines={1} variant="title" accessibilityRole="header" style={{ flexShrink: 1 }}>{title}</Text>
        <Icon name="chevron-down" size={16} color={palette.muted} />
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '100%' }}>
        <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: connection.status === 'connected' ? palette.success : palette.muted }} />
        <Text numberOfLines={1} variant="label" className="text-muted-foreground" style={{ flexShrink: 1 }}>{location || status}</Text>
      </View>
    </Pressable>
    <OverlaySheet visible={visible} variant="actions" title={t('common:servers.projectContext')} fitContent onClose={() => setVisible(false)}>
      <WorkspaceDetail title={t('common:servers.server')} value={[server?.name, status].filter(Boolean).join(' · ')} />
      <WorkspaceDetail title={t('common:tabs.projects')} value={activeProject?.path || t('common:labels.unavailable')} />
      <WorkspaceDetail title={t('common:servers.workingDirectory')} value={[workspace, branch, activeCheckout?.directory].filter(Boolean).join(' · ') || t('common:labels.unavailable')} />
    </OverlaySheet>
  </>;
}

function WorkspaceDetail({ title, value }: { title: string; value: string }) {
  return <ListRow title={title} right={() => <View style={{ maxWidth: '58%', flexShrink: 1 }}>
    <Text numberOfLines={3} variant="description" className="text-muted-foreground" style={{ textAlign: 'right' }}>{value}</Text>
  </View>} />;
}
