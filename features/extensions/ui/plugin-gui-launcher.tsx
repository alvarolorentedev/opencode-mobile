import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import { useExtensions } from '@/features/extensions/context';
import { PluginGuiOverlay } from '@/features/extensions/ui/plugin-gui-overlay';
import type { Session } from '@/shared/protocol/opencode/types';

/** Keeps the chat's plugin panel host mounted independently from the actions sheet. */
export function PluginGuiLauncher({ session, visible, onVisibleChange, onAvailabilityChange }: {
  session?: Session;
  visible: boolean;
  onVisibleChange: (visible: boolean) => void;
  onAvailabilityChange: (available: boolean) => void;
}) {
  const { extensions } = useExtensions();
  const load = extensions.pluginGui.load;
  const loadRef = useRef(load);

  useEffect(() => {
    loadRef.current = load;
  }, [load]);

  useEffect(() => {
    if (Platform.OS !== 'web') void loadRef.current().catch(() => undefined);
  }, []);

  const plugins = extensions.pluginGui.plugins;
  // The navbar control exists when the connection has at least one active
  // plugin advertising a renderable GUI (features.gui). It is not gated on
  // the selected session: same-server, globally installed plugins must show
  // on every chat, including a brand-new empty one. The API has no finer
  // "has a Panel" flag without evaluating the bundle.
  const available = Platform.OS !== 'web' && plugins.length > 0;
  useEffect(() => onAvailabilityChange(available), [available, onAvailabilityChange]);
  if (!available) return null;

  return <PluginGuiOverlay visible={visible} session={session} onClose={() => onVisibleChange(false)} />;
}
