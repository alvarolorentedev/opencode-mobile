import { useEffect, useRef, type ComponentRef, type ReactNode } from 'react';
import { Platform, Pressable, ScrollView, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useRouter } from 'expo-router';

import { useExtensions } from '@/features/extensions/context';
import { PluginGuiView } from '@/features/extensions/ui/plugin-gui-view';
import { useWorkspaces } from '@/runtime/workspace';
import { workspaceKey, type WorkspaceTarget } from '@/shared/contracts/workspace';
import { Button } from '@/shared/ui/button';
import { Spinner } from '@/shared/ui/spinner';
import { Text } from '@/shared/ui/text';
import { usePalette } from '@/shared/ui/theme/use-palette';

type Props = {
  target?: WorkspaceTarget;
  selectedPlugin?: string;
  onSelectPlugin: (id?: string) => void;
  showPluginContext: boolean;
  children: ReactNode;
};

export function MissionPluginWorkspace(props: Props) {
  if (Platform.OS === 'web' || !props.target) return <View className="flex-1">
    <MissionViewSelector plugins={[]} onSelect={props.onSelectPlugin} />
    {props.children}
  </View>;
  return <ScopedWorkspace key={workspaceKey(props.target)} {...props} target={props.target} />;
}

function MissionViewSelector({ plugins, selected, onSelect }: {
  plugins: { id: string; label: string }[];
  selected?: string;
  onSelect: (id?: string) => void;
}) {
  const { t } = useTranslation();
  const palette = usePalette();
  const rail = useRef<ComponentRef<typeof ScrollView>>(null);
  const offsets = useRef<Record<string, number>>({});
  useEffect(() => {
    const offset = offsets.current[selected ?? ''];
    if (offset !== undefined) rail.current?.scrollTo?.({ x: Math.max(0, offset - 16), animated: false });
  }, [selected, plugins.length]);

  return <ScrollView ref={rail} horizontal showsHorizontalScrollIndicator={false}
    contentContainerStyle={{ gap: 8, paddingHorizontal: 16, paddingVertical: 8 }}>
    {[{ id: '', label: t('chat:mission.overview') }, ...plugins].map(({ id, label }) => {
      const active = id === (selected ?? '');
      return <Pressable key={id} accessibilityRole="button" accessibilityState={{ selected: active }}
        onLayout={({ nativeEvent }) => {
          offsets.current[id] = nativeEvent.layout.x;
          if (active && nativeEvent.layout.x > 16) rail.current?.scrollTo?.({ x: nativeEvent.layout.x - 16, animated: false });
        }}
        onPress={() => onSelect(id || undefined)}
        style={{ minHeight: 48, paddingHorizontal: 14, justifyContent: 'center', borderRadius: 24,
          borderWidth: 1, borderColor: active ? palette.tint : palette.border,
          backgroundColor: active ? palette.tint : palette.surface }}>
        <Text variant="description" style={{ color: active ? palette.background : palette.text }}>{label}</Text>
      </Pressable>;
    })}
  </ScrollView>;
}

function ScopedWorkspace({ target, children, selectedPlugin, onSelectPlugin, showPluginContext }: Props & { target: WorkspaceTarget }) {
  const { t } = useTranslation();
  const router = useRouter();
  const { navigate, connections } = useWorkspaces();
  const { extensions } = useExtensions(target, true);
  const { plugins, loading, error, retry, scopeIdentity, resolved } = extensions.pluginGui;
  const plugin = plugins.find((entry) => entry.id === selectedPlugin);
  const server = connections.find((entry) => entry.id === target.connectionId);
  useEffect(() => {
    if (resolved && selectedPlugin && !plugin) onSelectPlugin();
  }, [resolved, selectedPlugin, plugin, onSelectPlugin]);

  return <View className="flex-1">
    <View>
      {showPluginContext && plugins.length ? <Text variant="label" className="px-4 pt-1 text-muted-foreground">
        {t('chat:mission.pluginsOn', { server: server?.name ?? target.connectionId })}
      </Text> : null}
      <MissionViewSelector plugins={plugins} selected={plugin?.id} onSelect={onSelectPlugin} />
    </View>
    {!plugin ? <>
      {error ? <View className="flex-row items-center gap-2 px-4">
        <Text className="text-muted-foreground flex-1">{t('settings:extensions.gui.unavailable')}</Text>
        <Button variant="ghost" onPress={() => { void retry().catch(() => undefined); }}><Text>{t('common:actions.retry')}</Text></Button>
      </View> : null}
      {loading && plugins.length ? <Spinner size="small" /> : null}
      {children}
    </> : <PluginGuiView key={`${scopeIdentity}:${plugin.id}`} pluginId={plugin.id} target={target}
      session={{ id: '', directory: target.projectPath }} onClose={() => onSelectPlugin()}
      onOpenSession={async (sessionId) => {
        await navigate({ ...target, sessionId });
        router.navigate('/');
      }} />}
  </View>;
}
