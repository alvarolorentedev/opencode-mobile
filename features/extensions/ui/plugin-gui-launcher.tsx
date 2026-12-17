import { useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';

import { useExtensions } from '@/features/extensions/context';
import { PluginGuiOverlay } from '@/features/extensions/ui/plugin-gui-overlay';
import type { Session } from '@/shared/protocol/opencode/types';

export type ChatPlugin = { id: string; label: string };

/** Discovers available panels for the current workspace and hosts the chosen one. */
export function PluginGuiLauncher({ session, pluginId, onClose, onPluginsChange }: {
  session?: Session; pluginId?: string; onClose: () => void; onPluginsChange: (plugins: readonly ChatPlugin[]) => void;
}) {
  const { extensions } = useExtensions();
  const load = extensions.pluginGui.load;
  const loadRef = useRef(load);
  useEffect(() => { loadRef.current = load; }, [load]);
  useEffect(() => {
    if (Platform.OS !== 'web') void loadRef.current().catch(() => undefined);
  }, []);
  const plugins = extensions.pluginGui.plugins;
  useEffect(() => { onPluginsChange(Platform.OS === 'web' ? EMPTY : plugins); }, [onPluginsChange, plugins]);
  const identity = JSON.stringify([extensions.pluginGui.scopeIdentity, session?.id, session?.directory]);
  const [selection, setSelection] = useState<{ id: string; identity: string }>();
  if (pluginId !== selection?.id) setSelection(pluginId ? { id: pluginId, identity } : undefined);
  const selected = plugins.find((entry) => entry.id === pluginId);
  const valid = selection?.identity === identity;
  useEffect(() => {
    if (pluginId && (!valid || (!selected && !extensions.pluginGui.loading))) onClose();
  }, [valid, pluginId, selected, extensions.pluginGui.loading, onClose]);
  if (Platform.OS === 'web' || !pluginId || !selected || !valid) return null;
  return <PluginGuiOverlay pluginId={pluginId} title={selected.label} session={session} onClose={onClose} />;
}

const EMPTY: readonly ChatPlugin[] = [];
