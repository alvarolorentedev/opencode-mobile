import { useCallback, useEffect, useMemo } from 'react';
import { useWorkspaces } from '@/runtime/workspace';
import { useAppCore, useAppStore, useConnectionLifecycles } from '@/runtime/core';
import {
  familyRootId,
  removeSessionNotificationPolicies,
  sessionNotificationPolicy,
  setSessionNotificationPolicy,
  type SessionNotificationPolicy,
} from '@/shared/preferences/session-notification-policy';
import { connectedConnections } from '@/features/sessions/model/workspace-library';
import { workspaceKey, type SessionTarget } from '@/shared/contracts/workspace';
import { getConnectionScope, getConnectionUiScope } from '@/shared/contracts/connection-scope';
import { hasComposerDraft } from '@/shared/presentation/composer-draft';
import { moveFavoriteSession, toggleFavoriteSession } from '../model/favorite-sessions';
import { useArchivedLibrarySessions, useLibrarySessions } from './use-library-sessions';

const EMPTY_POLICIES: never[] = [];

export function useWorkspaceLibrary(visible = true, showArchived = false) {
  const registry = useWorkspaces();
  const { connections, store, clock, commands: { session, workspace: { ensure, resolveKey } } } = useAppCore();
  const lifecycles = useConnectionLifecycles();
  const policies = useAppStore((state) => visible ? state.shell.sessionNotificationPolicies : EMPTY_POLICIES);
  const { catalogs } = registry;
  const visibleKey = visible && registry.focus ? resolveKey(registry.focus) : undefined;
  useEffect(() => {
    if (!visibleKey) return;
    const { setSelection } = store.getState();
    setSelection(visibleKey, { activeSessionsVisible: true });
    return () => { setSelection(visibleKey, { activeSessionsVisible: false }); };
  }, [store, visibleKey]);
  // The library is mounted while closed so its search/section state survives.
  // Skip the cross-project derivation until it is actually visible.
  const sessions = useLibrarySessions(catalogs, { visible });
  const archived = useArchivedLibrarySessions({ visible: visible && showArchived });
  const servers = useMemo(() => (visible
    ? connectedConnections(registry.connections, lifecycles)
    : []), [lifecycles, registry.connections, visible]);
  const canArchive = useMemo(() => visible && servers.some((entry) => lifecycles.get(entry.id)?.contract === 'v2'), [lifecycles, servers, visible]);
  const refresh = useCallback(async () => {
    await Promise.all(Object.values(catalogs).map((catalog) => catalog.refresh()));
  }, [catalogs]);
  const manage = useCallback(async (target: SessionTarget, action: 'rename' | 'delete' | 'favorite' | 'archive' | 'restore' | 'notification', title?: string, policy?: SessionNotificationPolicy) => {
    if (action === 'favorite') {
      const state = store.getState();
      const entry = state.registry.connections.find(({ id }) => id === target.connectionId);
      if (!entry) throw new Error('This server is no longer available.');
      const scope = getConnectionScope(entry.settings);
      state.setShellValue('favoriteSessions', (current) => toggleFavoriteSession(current, scope, target.sessionId, target.projectPath, title, clock()));
    } else if (action === 'notification') {
      const state = store.getState();
      const entry = state.registry.connections.find(({ id }) => id === target.connectionId);
      if (!entry) throw new Error('This server is no longer available.');
      const scope = getConnectionScope(entry.settings);
      const root = familyRootId(catalogs[target.connectionId]?.sessions ?? [], target.sessionId) ?? target.sessionId;
      state.setShellValue('sessionNotificationPolicies', (current) =>
        setSessionNotificationPolicy(current, scope, root, policy ?? 'default', clock()));
      return;
    } else {
      const binding = await ensure(target);
      if (!binding.enabled || connections.getLifecycle(target.connectionId).connection.status !== 'connected') throw new Error('Connect this server before changing its chats.');
      const editing = session.editing({ connectionId: target.connectionId, projectPath: binding.boundDirectory ?? '' }, resolveKey(target), binding.revision);
      if (action === 'rename') await editing.renameSession(target.sessionId, title ?? '');
      else if (action === 'delete') {
        await editing.deleteSession(target.sessionId);
        const state = store.getState();
        const entry = state.registry.connections.find(({ id }) => id === target.connectionId);
        if (entry) {
          state.setShellValue('sessionNotificationPolicies', (items) =>
            removeSessionNotificationPolicies(items, getConnectionScope(entry.settings), new Set([target.sessionId])));
        }
      } else await editing.setArchived(target.sessionId, action === 'archive');
    }
    await refresh();
    if (showArchived) await archived.refresh();
  }, [archived, catalogs, clock, connections, ensure, refresh, resolveKey, session, showArchived, store]);
  const move = useCallback(async (target: SessionTarget, destination: string) => {
    const state = store.getState();
    const entry = state.registry.connections.find(({ id }) => id === target.connectionId);
    if (!entry) throw new Error('This server is no longer available.');
    const scope = getConnectionScope(entry.settings);
    const owner = workspaceKey({ connectionId: getConnectionUiScope(entry.settings), projectPath: target.projectPath });
    if (hasComposerDraft(state.presentation, owner, target.sessionId)) {
      throw new Error('Clear this chat’s draft before moving it.');
    }
    const binding = await ensure(target);
    if (!binding.enabled || connections.getLifecycle(target.connectionId).connection.status !== 'connected') {
      throw new Error('Connect this server before changing its chats.');
    }
    const editing = session.editing({ connectionId: target.connectionId, projectPath: binding.boundDirectory ?? '' }, resolveKey(target), binding.revision);
    const result = await editing.moveSession(target.sessionId, destination);
    // The server may have applied an earlier, still-unresolved attempt. Use the
    // authoritative location it returned, not this caller's requested folder.
    const confirmedDirectory = result.session.directory;
    if (result.confirmed && confirmedDirectory) {
      store.getState().setShellValue('favoriteSessions', (items) => moveFavoriteSession(items, scope, target.sessionId, confirmedDirectory));
      await refresh();
      await registry.navigate({ connectionId: target.connectionId, projectPath: confirmedDirectory, sessionId: target.sessionId });
    } else {
      await refresh();
    }
    return result;
  }, [connections, ensure, refresh, registry, resolveKey, session, store]);

  const notificationPolicy = useCallback((target: SessionTarget): SessionNotificationPolicy => {
    const entry = store.getState().registry.connections.find(({ id }) => id === target.connectionId);
    if (!entry) return 'default';
    const scope = getConnectionScope(entry.settings);
    const root = familyRootId(catalogs[target.connectionId]?.sessions ?? [], target.sessionId);
    return sessionNotificationPolicy(policies, scope, root ?? target.sessionId);
  }, [catalogs, policies, store]);
  return { archivedSessions: archived.sessions, archivedLoading: showArchived && archived.loading,
    archivedError: showArchived && archived.error, refreshArchived: archived.refresh, canArchive, sessions, servers, refresh, manage, move, notificationPolicy };
}
