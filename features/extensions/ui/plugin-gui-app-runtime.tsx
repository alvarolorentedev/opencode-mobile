import { View } from 'react-native';

import { usePluginGuiAppRuntime } from '@/features/extensions/state/use-plugin-gui-app-runtime';
import PluginGuiAppDom from '@/features/extensions/ui/plugin-gui-app-dom';

export function PluginGuiAppRuntime() {
  const { instances, states, events, onHostCall, onError } = usePluginGuiAppRuntime();
  if (!instances.length) return null;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', opacity: 0 }}>
      <PluginGuiAppDom
        instances={instances}
        states={states}
        events={events}
        onHostCall={onHostCall}
        onError={onError}
        dom={{ style: { width: 1, height: 1 }, matchContents: false }}
      />
    </View>
  );
}
