import { View, useWindowDimensions } from 'react-native';

import { UpdateBlockingSheet as OverlaySheet } from '@/features/updates/index';
import { useConnection } from '@/features/connections/context';
import { useSessionLibrary } from '@/features/sessions/context';
import { PluginGuiView } from '@/features/extensions/ui/plugin-gui-view';

export function PluginGuiOverlay({ pluginId, title, session, onClose }: {
  pluginId: string; title: string; session?: { id: string; directory?: string; title?: string }; onClose: () => void;
}) {
  const { height } = useWindowDimensions();
  const { settings } = useConnection();
  const { openSessionInProject } = useSessionLibrary();
  const effectiveSession = session ?? { id: '', directory: settings.directory || undefined, title: '' };
  return <OverlaySheet visible title={title} onClose={onClose} scrollable={false}>
    <View style={{ height: Math.max(240, height * 0.72), minHeight: 0 }}>
      <PluginGuiView key={pluginId} pluginId={pluginId} session={effectiveSession} onClose={onClose}
        onOpenSession={async (sessionID) => {
          await openSessionInProject(effectiveSession.directory ?? settings.directory ?? '', sessionID);
          onClose();
        }} />
    </View>
  </OverlaySheet>;
}
