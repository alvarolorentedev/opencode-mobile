import { View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { useExtensions } from '@/features/extensions/context';
import { usePluginGuiScreenTarget } from '@/features/extensions/state/use-plugin-gui-screen';
import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { Text } from '@/shared/ui/text';
import { PluginGuiView } from '@/features/extensions/ui/plugin-gui-view';

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export function PluginGuiScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string | string[]; session?: string | string[]; connection?: string | string[]; project?: string | string[] }>();
  const pluginId = first(params.id);
  const requestedSession = first(params.session);
  const requestedConnection = first(params.connection);
  const requestedProject = first(params.project);
  const insets = useSafeAreaInsets();
  const { target, session, openSession } = usePluginGuiScreenTarget(requestedConnection, requestedProject, requestedSession);
  const { extensions } = useExtensions(target);
  const plugin = extensions.pluginGui.plugins.find((entry) => entry.id === pluginId);
  const close = () => router.back();

  return (
    <View className="flex-1 bg-background" style={{ paddingTop: insets.top }}>
      <View className="flex-row items-center gap-2 border-b border-border px-2 py-2">
        <Button variant="ghost" size="icon" accessibilityLabel={t('common:actions.back')} onPress={close}>
          <Icon name="chevron-left" />
        </Button>
        <View className="min-w-0 flex-1">
          <Text variant="label" numberOfLines={1}>{plugin?.label ?? pluginId ?? t('settings:extensions.gui.title')}</Text>
          <Text variant="description" numberOfLines={1}>{t('settings:extensions.gui.title')}</Text>
        </View>
      </View>
      {!pluginId ? (
        <View className="flex-1 items-center justify-center gap-3 p-6">
          <Text variant="label" className="text-center">{t('settings:extensions.gui.unavailable')}</Text>
          <Button variant="outline" onPress={close}><Text>{t('common:actions.close')}</Text></Button>
        </View>
      ) : !session && requestedSession ? (
        <View className="flex-1 items-center justify-center gap-3 p-6">
          <Text variant="label" className="text-center">{t('settings:extensions.gui.sessionRequired')}</Text>
          <Button variant="outline" onPress={close}><Text>{t('common:actions.close')}</Text></Button>
        </View>
      ) : (
        <PluginGuiView
          pluginId={pluginId}
          target={target}
          session={session ?? { id: '', directory: requestedProject ?? '', title: '' }}
          onClose={close}
          onOpenSession={async (sessionID) => {
            await openSession(sessionID);
            router.navigate('/');
          }}
        />
      )}
    </View>
  );
}
