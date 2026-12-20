import { useCallback, useMemo } from 'react';

import { useAppCore, useAppStore } from '@/runtime/core';
import { getConnectionScope } from '@/shared/contracts/connection-scope';
import type { WorkspaceTarget } from '@/shared/contracts/workspace';

export function usePluginGuiScreenTarget(connectionId?: string, projectPath?: string, sessionId?: string) {
  const core = useAppCore();
  const connections = useAppStore((state) => state.registry.connections);
  const catalogs = useAppStore((state) => state.catalogs);
  const focus = useAppStore((state) => state.registry.focus);
  const connection = connectionId ?? focus?.connectionId;
  const target = useMemo<WorkspaceTarget | undefined>(() => connection ? {
    connectionId: connection,
    projectPath: projectPath ?? (focus?.connectionId === connection ? focus.projectPath : '') ?? '',
  } : undefined, [connection, focus, projectPath]);
  const entry = connections.find((record) => record.id === connection);
  const catalog = connection ? catalogs[connection]?.catalog : undefined;
  const session = useMemo(() => {
    if (!connection) return undefined;
    const found = sessionId ? catalog?.sessions.find((item) => item.id === sessionId) : undefined;
    const directory = found?.directory ?? projectPath ?? entry?.settings.directory ?? '';
    const title = found?.title ?? '';
    if (!sessionId && !projectPath && !entry) return undefined;
    return found ?? (sessionId || projectPath ? { id: sessionId ?? '', directory, title } : undefined);
  }, [catalog?.sessions, connection, entry, projectPath, sessionId]);
  const openSession = useCallback(async (id: string) => {
    if (!entry) throw new Error('This server is not available.');
    const found = catalog?.sessions.find((item) => item.id === id);
    const directory = found?.directory ?? session?.directory ?? projectPath ?? entry.settings.directory ?? '';
    await core.commands.connection.openSessionInProject(directory, id, getConnectionScope(entry.settings));
  }, [catalog?.sessions, core, entry, projectPath, session?.directory]);
  return { target, session, openSession };
}
