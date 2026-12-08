import { describe, expect, it, vi } from 'vitest';

import { createCoreEvents } from '@/runtime/core/events';
import { createAppStore } from '@/runtime/core/store';
import type { OpencodeEvent } from '@/shared/protocol/opencode/events';
import { getConnectionScope } from '@/shared/contracts/connection-scope';

function fixture() {
  const settings = { serverUrl: 'http://server', username: '', password: '', directory: '' };
  const store = createAppStore({ settings, chatPreferences: {} as never, controlPlaneUrl: '' });
  const connectionScope = getConnectionScope(settings);
  const workspaceKey = JSON.stringify(['connection', '/repo']);
  const setSessions = vi.fn();
  const removeCatalogSession = vi.fn();
  const refreshConnectionCatalog = vi.fn();
  const invalidateArchivedSessions = vi.fn();
  const events = createCoreEvents({ store, queryClient: {} as never });
  const dispatch = (event: OpencodeEvent) => events.dispatch(event, {
    workspaceKey, connectionScope, projectPath: '/repo', mcpQueryKey: [], isCurrent: () => true, pendingSessionIds: [],
    actions: {
      refreshSessions: async () => [], scheduleSessionRefresh: vi.fn(), refreshPendingInteractions: async () => undefined,
      refreshTerminals: async () => undefined, setSessions, removeCatalogSession, setSessionStatuses: vi.fn(),
      setPromptError: vi.fn(), setDiffsBySession: vi.fn(), setTodosBySession: vi.fn(),
      setPendingPermissionsBySession: vi.fn(), setPendingQuestionsBySession: vi.fn(),
      refreshConnectionCatalog, invalidateArchivedSessions,
    } as never,
  });
  return { store, workspaceKey, connectionScope, setSessions, removeCatalogSession, refreshConnectionCatalog, invalidateArchivedSessions, dispatch };
}

describe('session lifecycle events', () => {
  it('removes a deleted session but never invents archive metadata', () => {
    const f = fixture();
    f.dispatch({ type: 'session.deleted', data: { sessionID: 's' } } as OpencodeEvent);
    expect(f.setSessions).toHaveBeenCalledOnce();
    expect(f.removeCatalogSession).toHaveBeenCalledWith('s');
    expect(f.invalidateArchivedSessions).toHaveBeenCalled();

    const f2 = fixture();
    f2.dispatch({ type: 'session.archived', data: { sessionID: 's' } } as OpencodeEvent);
    expect(f2.refreshConnectionCatalog).toHaveBeenCalled();
    expect(f2.invalidateArchivedSessions).toHaveBeenCalled();
    expect(f2.setSessions).not.toHaveBeenCalled();
  });

  it('moves favorites and the open chat, and clears the notice when moved back', () => {
    const f = fixture();
    f.store.getState().setSelection(f.workspaceKey, { currentSessionId: 's' });
    f.store.getState().setShellValue('favoriteSessions', [{
      connectionScope: f.connectionScope, projectPath: '/repo', sessionId: 's', title: 'Chat', favoritedAt: 1,
    }]);

    f.dispatch({ type: 'session.moved', data: { sessionID: 's', location: { directory: '/new' } } } as OpencodeEvent);
    expect(f.store.getState().shell.favoriteSessions[0].projectPath).toBe('/new');
    expect(f.store.getState().chat[f.workspaceKey]?.movedSession).toEqual({ sessionId: 's', directory: '/new' });

    f.dispatch({ type: 'session.moved', data: { sessionID: 's', location: { directory: '/repo' } } } as OpencodeEvent);
    expect(f.store.getState().chat[f.workspaceKey]?.movedSession).toBeUndefined();
  });
});
