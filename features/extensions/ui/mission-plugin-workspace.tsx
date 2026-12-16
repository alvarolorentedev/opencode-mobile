import { useState, type ReactNode } from 'react';
import { Platform, ScrollView, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useRouter } from 'expo-router';

import { useExtensions } from '@/features/extensions/context';
import { PluginGuiView } from '@/features/extensions/ui/plugin-gui-view';
import { useWorkspaces } from '@/runtime/workspace';
import { workspaceKey, type WorkspaceTarget } from '@/shared/contracts/workspace';
import { Button } from '@/shared/ui/button';
import { Spinner } from '@/shared/ui/spinner';
import { Text } from '@/shared/ui/text';

type Props = { target?: WorkspaceTarget; children: ReactNode };

export function MissionPluginWorkspace({ target, children }: Props) {
  if (Platform.OS === 'web' || !target) return <>{children}</>;
  return <ScopedWorkspace key={workspaceKey(target)} target={target}>{children}</ScopedWorkspace>;
}

function ScopedWorkspace({ target, children }: Props & { target: WorkspaceTarget }) {
  const { t } = useTranslation();
  const router = useRouter();
  const { navigate, connections } = useWorkspaces();
  const { extensions } = useExtensions(target, true);
  const { plugins, loading, error, retry } = extensions.pluginGui;
  const [selected, setSelected] = useState<string>();
  const plugin = plugins.find((entry) => entry.id === selected);
  const server = connections.find((entry) => entry.id === target.connectionId);

  return <View className="flex-1">
    {plugins.length ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 16, paddingVertical: 8 }}>
      <Button variant={!plugin ? 'secondary' : 'ghost'} accessibilityState={{ selected: !plugin }} onPress={() => setSelected(undefined)}>
        <Text>{t('chat:mission.title')}</Text>
      </Button>
      {plugins.map((entry) => <Button key={entry.id} variant={plugin?.id === entry.id ? 'secondary' : 'ghost'}
        accessibilityState={{ selected: plugin?.id === entry.id }} onPress={() => setSelected(entry.id)}><Text>{entry.label}</Text></Button>)}
    </ScrollView> : null}
    {!plugin ? <>
      {error ? <View className="flex-row items-center gap-2 px-4">
        <Text className="text-muted-foreground flex-1">{t('settings:extensions.gui.unavailable')}</Text>
        <Button variant="ghost" onPress={() => { void retry().catch(() => undefined); }}><Text>{t('common:actions.retry')}</Text></Button>
      </View> : null}
      {loading && plugins.length ? <Spinner size="small" /> : null}
      {children}
    </> : <>
      <Text variant="label" className="text-muted-foreground px-4 py-1">{server?.name} · {target.projectPath}</Text>
      <PluginGuiView key={plugin.id} pluginId={plugin.id} target={target}
        session={{ id: '', directory: target.projectPath }} onClose={() => setSelected(undefined)}
        onOpenSession={async (sessionId) => {
          await navigate({ ...target, sessionId });
          setSelected(undefined);
          router.navigate('/');
        }} />
    </>}
  </View>;
}
