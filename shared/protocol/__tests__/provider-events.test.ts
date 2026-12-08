import { describe, expect, it, vi } from 'vitest';

import { serverDataResources } from '@/shared/protocol/opencode/server-data-events';
import { handleProviderEvent, type ProviderEventActions } from '@/shared/protocol/opencode/event-dispatch';

function createActions() {
  const calls = {
    refreshSessions: vi.fn(async () => undefined),
    refreshMcpServers: vi.fn(async () => undefined),
    refreshProjectCatalog: vi.fn(async () => undefined),
    refreshChatCapabilities: vi.fn(async () => undefined),
    refreshServerFeatures: vi.fn(async () => undefined),
    scheduleSessionRefresh: vi.fn(),
    setSessionStatuses: vi.fn(),
    setMcpAuthPrompt: vi.fn(),
  };
  const actions = {
    refreshSessions: calls.refreshSessions,
    refreshArchivedSessions: async () => undefined,
    scheduleSessionRefresh: calls.scheduleSessionRefresh,
    refreshPendingInteractions: async () => undefined,
    refreshServerFeatures: calls.refreshServerFeatures,
    refreshChatCapabilities: calls.refreshChatCapabilities,
    refreshProjectCatalog: calls.refreshProjectCatalog,
    refreshTerminals: async () => undefined,
    refreshWorktrees: async () => undefined,
    refreshMcpServers: calls.refreshMcpServers,
    refreshDiagnostics: async () => undefined,
    setSessionStatuses: calls.setSessionStatuses,
    setPromptError: vi.fn(),
    setDiffsBySession: vi.fn(),
    setTodosBySession: vi.fn(),
    setPendingPermissionsBySession: vi.fn(),
    setPendingQuestionsBySession: vi.fn(),
    setMcpAuthPrompt: calls.setMcpAuthPrompt,
    readPinnedDiffMessage: () => undefined,
  } as unknown as ProviderEventActions;
  return { actions, calls };
}

describe('handleProviderEvent', () => {
  it('surfaces an MCP browser open failure and refreshes MCP servers', () => {
    const { actions, calls } = createActions();
    handleProviderEvent(
      { type: 'compatibility', payload: { id: 'e', type: 'mcp.browser.open.failed', properties: { mcpName: 'remote', url: 'https://example.com/auth' } } } as never,
      actions,
    );
    expect(calls.setMcpAuthPrompt).toHaveBeenCalledWith({ mcpName: 'remote', url: 'https://example.com/auth' });
    expect(calls.refreshMcpServers).not.toHaveBeenCalled();
  });

  it('refreshes the transcript tail on a part delta when it cannot be applied live', () => {
    const { actions, calls } = createActions();
    handleProviderEvent({ id: 'e', type: 'session.text.delta', data: { sessionID: 's1' } } as never, actions);
    expect(calls.scheduleSessionRefresh).toHaveBeenCalledWith('s1', { messages: true });
  });

  it('passes native event identity through to the live reducer', () => {
    const { actions } = createActions();
    const seen: unknown[] = [];
    Object.assign(actions, { applyTranscriptEvent: (event: unknown) => { seen.push(event); return true; } });
    const event = {
      id: 'e1', created: 1, durable: { aggregateID: 's1', seq: 4, version: 1 },
      type: 'session.text.delta', data: { sessionID: 's1', assistantMessageID: 'a1', ordinal: 0, delta: 'x' },
    };
    handleProviderEvent(event as never, actions);
    expect(seen[0]).toBe(event);
  });

  it('paints a part delta live without scheduling a transcript read', () => {
    const { actions, calls } = createActions();
    Object.assign(actions, { applyTranscriptEvent: () => true });
    handleProviderEvent({ id: 'e', type: 'session.text.delta', data: { sessionID: 's1' } } as never, actions);
    expect(calls.scheduleSessionRefresh).not.toHaveBeenCalled();
  });

  it('skips part updates for sessions outside the visible focus set', () => {
    const { actions, calls } = createActions();
    actions.focusSessionIds = new Set(['visible']);
    handleProviderEvent({ id: 'e', type: 'session.text.delta', data: { sessionID: 'background' } } as never, actions);
    expect(calls.scheduleSessionRefresh).not.toHaveBeenCalled();
    handleProviderEvent({ id: 'e2', type: 'session.tool.updated', data: { sessionID: 'visible' } } as never, actions);
    expect(calls.scheduleSessionRefresh).toHaveBeenCalledWith('visible', { messages: true });
  });

  it('always re-reads inbox transitions even for background sessions', () => {
    const { actions, calls } = createActions();
    actions.focusSessionIds = new Set(['visible']);
    handleProviderEvent({ id: 'e', type: 'session.inbox.enqueued', data: { sessionID: 'background' } } as never, actions);
    expect(calls.scheduleSessionRefresh).toHaveBeenCalledWith('background', { inboxOnly: true });
  });

  it('reconciles every live message when a turn completes', () => {
    const { actions, calls } = createActions();
    Object.assign(actions, { liveTranscriptMessageIds: () => ['a1', 'a2'] });
    handleProviderEvent({ id: 'e', type: 'session.idle', data: { sessionID: 's1' } } as never, actions);
    expect(calls.scheduleSessionRefresh).toHaveBeenCalledWith('s1', expect.objectContaining({ messages: true, messageIds: ['a1', 'a2'] }));
  });

  it('feeds a retry update to the live reducer while preserving retry status', () => {
    const { actions, calls } = createActions();
    const live = vi.fn(() => true);
    Object.assign(actions, { applyTranscriptEvent: live });
    handleProviderEvent({
      id: 'e', type: 'session.retry.scheduled',
      data: { sessionID: 's1', assistantMessageID: 'a1', attempt: 2, at: 10, error: { message: 'busy' } },
    } as never, actions);
    expect(live).toHaveBeenCalledOnce();
    expect(calls.setSessionStatuses).toHaveBeenCalled();
    expect(calls.scheduleSessionRefresh).toHaveBeenCalledWith('s1', expect.not.objectContaining({ messages: true }));
  });

  it('falls back to a page when a retry update cannot be reduced live', () => {
    const { actions, calls } = createActions();
    Object.assign(actions, { applyTranscriptEvent: () => false });
    handleProviderEvent({
      id: 'e', type: 'session.retry.scheduled',
      data: { sessionID: 's1', assistantMessageID: 'a1', attempt: 2, at: 10, error: { message: 'busy' } },
    } as never, actions);
    expect(calls.scheduleSessionRefresh).toHaveBeenCalledWith('s1', expect.objectContaining({ messages: true }));
  });

  it('fetches a remote turn prompt once and skips the local send', () => {
    const { actions, calls } = createActions();
    handleProviderEvent({ id: 'e', type: 'session.execution.started', data: { sessionID: 'remote' } } as never, actions);
    expect(calls.scheduleSessionRefresh).toHaveBeenCalledWith('remote', expect.objectContaining({ messages: true }));
    calls.scheduleSessionRefresh.mockClear();
    Object.assign(actions, { sendingSessionId: 'local' });
    handleProviderEvent({ id: 'e2', type: 'session.execution.started', data: { sessionID: 'local' } } as never, actions);
    expect(calls.scheduleSessionRefresh).toHaveBeenCalledWith('local', expect.not.objectContaining({ messages: true }));
  });

  it('rebuilds the window when a session compacts or reverts', () => {
    const { actions, calls } = createActions();
    handleProviderEvent({ id: 'e', type: 'session.compaction.started', data: { sessionID: 's1' } } as never, actions);
    expect(calls.scheduleSessionRefresh).toHaveBeenCalledWith('s1', expect.objectContaining({ messages: true, messageMode: 'replace' }));
    calls.scheduleSessionRefresh.mockClear();
    handleProviderEvent({
      id: 'e2',
      type: 'session.revert.staged',
      data: { sessionID: 's1', revert: { messageID: 'm1' } },
    } as never, actions);
    expect(calls.scheduleSessionRefresh).toHaveBeenCalledWith('s1', expect.objectContaining({
      messages: true,
      messageMode: 'replace',
      diff: true,
      todos: true,
      sessions: true,
    }));
  });

  it('refreshes the project catalog when project directories change', () => {
    const { actions, calls } = createActions();
    handleProviderEvent({ id: 'e', type: 'project.updated', data: { projectID: 'p1' } } as never, actions);
    expect(calls.refreshProjectCatalog).not.toHaveBeenCalled();
    expect(serverDataResources({ type: 'project.updated' } as never)).toContain('projects');
  });

  it('refreshes sessions when a subagent asks for permission', () => {
    const { actions, calls } = createActions();
    handleProviderEvent(
      { id: 'e', type: 'permission.asked', data: { id: 'perm-1', sessionID: 'child', action: 'edit', resources: [] } } as never,
      actions,
    );
    expect(calls.refreshSessions).toHaveBeenCalled();
  });

  it('removes a deleted session locally before the coalesced list refresh', () => {
    const { actions } = createActions();
    const setSessions = vi.fn();
    const setStatuses = vi.fn();
    const schedule = vi.fn();
    const removeCatalogSession = vi.fn();
    let explicitSessionId: string | undefined = 's1';
    Object.assign(actions, {
      setSessions,
      setSessionStatuses: setStatuses,
      scheduleSessionsRefresh: schedule,
      removeCatalogSession,
      clearExplicitSelection(sessionId: string) {
        if (explicitSessionId === sessionId) explicitSessionId = undefined;
      },
    });

    handleProviderEvent({ id: 'e', type: 'session.deleted', data: { sessionID: 's1' } } as never, actions);

    const update = setSessions.mock.calls[0][0];
    expect(update([{ id: 's1' }, { id: 's2' }])).toEqual([{ id: 's2' }]);
    expect(setStatuses).toHaveBeenCalledOnce();
    expect(removeCatalogSession).toHaveBeenCalledWith('s1');
    expect(explicitSessionId).toBeUndefined();
    expect(schedule).toHaveBeenCalledOnce();
  });

  it('keeps routine query invalidation separate from coalesced session reconciliation', () => {
    const { actions, calls } = createActions();
    const scheduleSessions = vi.fn();
    const scheduleCapabilities = vi.fn();
    const scheduleFeatures = vi.fn();
    const scheduleCatalog = vi.fn();
    Object.assign(actions, {
      scheduleSessionsRefresh: scheduleSessions,
      scheduleChatCapabilitiesRefresh: scheduleCapabilities,
      scheduleServerFeaturesRefresh: scheduleFeatures,
      scheduleProjectCatalogRefresh: scheduleCatalog,
    });

    handleProviderEvent({ id: 'e', type: 'session.renamed', data: { sessionID: 's' } } as never, actions);
    handleProviderEvent({ id: 'e', type: 'config.updated', data: {} } as never, actions);
    handleProviderEvent({ id: 'e', type: 'filesystem.changed', data: {} } as never, actions);
    handleProviderEvent({ id: 'e', type: 'project.updated', data: {} } as never, actions);

    expect(scheduleSessions).toHaveBeenCalledOnce();
    expect(serverDataResources({ type: 'config.updated' } as never)).toContain('configuration');
    expect(serverDataResources({ type: 'filesystem.changed' } as never)).toContain('directory');
    expect(serverDataResources({ type: 'project.updated' } as never)).toContain('projects');
    expect(serverDataResources({ type: 'artifact.updated' } as never)).toContain('artifacts');
    expect(scheduleCapabilities).not.toHaveBeenCalled();
    expect(scheduleFeatures).not.toHaveBeenCalled();
    expect(scheduleCatalog).not.toHaveBeenCalled();
    expect(calls.refreshSessions).not.toHaveBeenCalled();
    expect(calls.refreshChatCapabilities).not.toHaveBeenCalled();
    expect(calls.refreshServerFeatures).not.toHaveBeenCalled();
    expect(calls.refreshProjectCatalog).not.toHaveBeenCalled();
  });
});

describe('native event status and legacy translation', () => {
  it('preserves native status payloads and translates compatible v1 approvals', async () => {
    const { getEventSessionStatus } = await import('@/shared/protocol/opencode/events');
    const { translateCompatibilityEvent } = await import('@/shared/protocol/opencode/compat/v1/events');
    const status = { type: 'retry', attempt: 3, next: 100, message: 'Retry', action: { reason: 'r', provider: 'p', title: 't', message: 'm', label: 'l' } } as const;
    expect(getEventSessionStatus({ type: 'session.status', data: { sessionID: 's', status } })).toEqual({ sessionID: 's', status });
    const translated = translateCompatibilityEvent({ directory: '/repo', payload: { type: 'permission.asked', properties: { id: 'r', sessionID: 's', permission: 'edit', patterns: ['src/*'], always: ['src/*'], metadata: {}, tool: { messageID: 'm', callID: 'c' } } } } as never);
    expect(translated).toMatchObject({ type: 'permission.asked', location: { directory: '/repo' }, data: { action: 'edit', resources: ['src/*'], source: { type: 'tool', messageID: 'm', id: 'c' } } });
    expect(translateCompatibilityEvent({ directory: '/repo', payload: { type: 'mcp.browser.open.failed', properties: { mcpName: 'tools', url: 'https://login.test' } } } as never).type).toBe('compatibility');
  });
});
