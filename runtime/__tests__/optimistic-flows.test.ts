import '../../tests/helpers/native-view-hosts';
import '../../tests/helpers/native-animation';
import '../../tests/helpers/cloud-link-platform';
import { describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';

import { canRememberOpenedSession, reconcileProjectSessionSelection, rememberOpenedSession, rememberedSessionForWorkspace } from '@/runtime/core/project-session-selection';
import { createSessionNavigationCommands } from '@/runtime/core/commands/session-navigation';
import { getLiveTranscriptBuffer } from '@/features/chat/model/live-transcript';
import { forgetSessionCreation, recentlyCreatedSessionIds, sessionCreationCommands } from '@/features/sessions/services/session-creation';
import { sessionCatalogAccess } from '@/features/sessions/services/session-catalog-access';
import { sessionEditCommands } from '@/features/sessions/services/session-editing';
import { sessionRefreshCommands } from '@/features/sessions/services/session-refresh';
import { UNATTENDED_PERMISSIONS } from '@/features/sessions/model/unattended-permissions';
import type { SessionChatConfig } from '@/features/sessions/model/chat-config';
import { createAppStore } from '@/runtime/core/store';
import type { CommandContext } from '@/runtime/core/commands/context';
import type { RealtimeScopeInput } from '@/runtime/realtime/create-realtime';
import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import { projectQueryKey } from '@/shared/server-data/keys';

import { createSessionExecutionActions } from '@/features/sessions/services/session-execution';
import { createInteractionCommands } from '@/features/sessions/services/interaction-commands';
import { projectSessionsKey, sessionCatalogKey } from '@/features/sessions/services/queries';
import { i18n } from '@/shared/i18n/index';
import { defaultChatPreferences } from '@/shared/preferences/opencode-preferences';
import type { PromptCommandInput } from '@/features/chat/runtime';

import { promptFixture } from './real-prompt-fixture';

vi.mock('expo-router', () => ({ usePathname: () => '/' }));
vi.mock('expo-clipboard', () => ({}));

function sessionData(id: string): {
  id: string; title: string; time: { created: number; updated: number; archived?: number };
  directory?: string; parentID?: string; location?: { directory?: string };
} {
  return { id, title: '', time: { created: 1_000, updated: 1_000 } };
}

function sessionCreationFixture({ inherited = {} }: { inherited?: SessionChatConfig } = {}) {
  const api = {
    session: {
      create: vi.fn(async (input?: SessionChatConfig & { id?: string; title?: string; metadata?: Record<string, unknown> }) => ({
        ...sessionData(input?.id ?? 'new'),
        ...(input?.agent ? { agent: input.agent } : {}),
        ...(input?.model ? { model: input.model } : {}),
        ...(input?.id ? {
          ...(input.permissions ? { permissions: input.permissions } : {}),
          ...(input.metadata ? { metadata: input.metadata } : {}),
        } : {}),
      })),
      fork: vi.fn(async () => sessionData('fork')),
      switchModel: vi.fn(async () => {}), list: vi.fn(async (_input?: { parentID?: string | null; archived?: boolean; cursor?: string; limit?: number; directory?: string }) => ({ data: [] as ReturnType<typeof sessionData>[] })),
      active: vi.fn(async () => ({})), remove: vi.fn(async () => {}),
      update: vi.fn(async () => {}), move: vi.fn(async () => {}), get: vi.fn(async () => sessionData('s')),
      interrupt: vi.fn(async () => {}), wait: vi.fn(async () => {}),
      revert: { stage: vi.fn(async () => {}), clear: vi.fn(async () => {}) },
    },
    experimental: { session: { wait: vi.fn(async () => {}) } },
    permission: { request: { list: vi.fn(async () => ({ data: [] as unknown[] })) } },
    form: { list: vi.fn(async () => ({ data: [] })) },
  };
  const cache = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  const identity = { connectionId: 'server', connectionScope: 'scope', authRevision: 0 };
  const client = { __opencode: { contract: 'v2', directory: '/repo' }, api } as unknown as ScopedOpencodeClient;
  const catalog = sessionCatalogAccess(cache, identity, client);
  const commands = sessionCreationCommands({ cache, identity, client, isCurrent: () => true, clock: () => 1_000, inheritedConfig: () => inherited });
  return { ...commands, cache, catalog, client, identity, api };
}

function sessionEditFixture(moveAttempts = new Map<string, { destination: string; status: 'pending' | 'unresolved' }>()) {
  const { cache, catalog, client, identity, api } = sessionCreationFixture();
  const catalogSessions = () => catalog.readCatalog()?.sessions ?? catalog.readSessions();
  (api.session.list as any).mockImplementation(async (query?: { parentID?: string | null; archived?: boolean }) => ({
    data: catalogSessions()
      .filter((session) => (query?.parentID === undefined || (query.parentID === null ? !session.parentID : session.parentID === query.parentID))
        && (query?.archived === undefined || Boolean(session.time.archived) === query.archived))
      .map((session) => ({ ...session, location: { directory: session.directory } })),
  }));
  (api.session.get as any).mockImplementation(async ({ sessionID }: { sessionID: string }) => {
    const session = catalogSessions().find(({ id }) => id === sessionID) ?? sessionData(sessionID);
    return { ...session, location: { directory: session.directory } };
  });
  const inbox = vi.fn(async (_sessionId?: string) => [] as unknown[]);
  (client as unknown as { promptInbox: unknown }).promptInbox = {
    listAll: inbox,
    list: vi.fn(async () => []),
    listNotices: vi.fn(async () => []),
    cancel: vi.fn(async () => {}),
    prepare: vi.fn(async () => {}),
    submit: vi.fn(async () => ({ id: 'x' })),
  };
  const refreshMessages = vi.fn(async (..._args: unknown[]) => []);
  const clearSession = vi.fn();
  const removeFavorite = vi.fn(() => vi.fn());
  const refreshActiveSessions = vi.fn(async () => {});
  const commands = sessionEditCommands({ cache, client, identity, isCurrent: () => true, moveAttempts,
    clearSession, removeFavorite, runRename: (_key, rename) => rename(), refreshSessions: async () => [],
    refreshSessionDiff: async () => [], refreshMessages, refreshActiveSessions,
  });
  return { cache, catalog, client, inbox, moveAttempts, ...commands, clearSession, removeFavorite, refreshActiveSessions, refreshMessages, api };
}

function sessionNavigationFixture(sessions: { id: string; time?: { created: number; updated: number; archived?: number } }[] = [], overrides: Partial<RealtimeScopeInput> = {}) {
  const target = { connectionId: 'server', projectPath: '/repo' };
  const scopeKey = JSON.stringify([target.connectionId, target.projectPath]);
  const identity = { connectionId: target.connectionId, connectionScope: 'scope', authRevision: 0 };
  const client = { __opencode: { contract: 'v2', directory: target.projectPath } } as ScopedOpencodeClient;
  const store = createAppStore({ settings: { serverUrl: 'http://server', username: '', password: '', directory: '' }, chatPreferences: {} as never, controlPlaneUrl: '' });
  const queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  const key = projectSessionsKey(identity, client);
  const catalogKey = sessionCatalogKey(identity, client.__opencode.contract);
  const writeSessions = (next: { id: string; time?: { created: number; updated: number; archived?: number } }[], complete = true) => {
    queryClient.setQueryData(key, next);
    queryClient.setQueryData(catalogKey, { sessions: next, statuses: {}, complete });
  };
  const sources = {
    projectPath: target.projectPath,
    workspaceKey: scopeKey,
    busy: false,
    onEvent: () => {},
    refreshSessions: async () => {},
    refreshMessages: async () => [],
    refreshSessionDiff: async () => [],
    refreshSessionTodos: async () => [],
    refreshPendingInteractions: async () => {},
    ...overrides,
  };
  const manager = {
    getProjectAccess: () => ({ client, identity, revision: 0, isCurrent: () => true }),
    realtime: { getProjectSources: () => sources },
  };
  const commands = createSessionNavigationCommands({ store, queryClient, clock: Date.now,
    connections: { get: () => manager } as unknown as CommandContext['connections'],
  }, async () => { throw new Error('The fixture did not expect a session to be created.'); });
  writeSessions(sessions);
  return {
    ...commands.navigation(target, scopeKey, 0),
    writeSessions,
    select: (patch: Parameters<ReturnType<typeof store.getState>['setSelection']>[1]) => store.getState().setSelection(scopeKey, patch),
    read: () => store.getState().selection[scopeKey],
  };
}

function deferredGate<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function sessionExecutionFixture() {
  const session = {
    compact: vi.fn(async () => {}), command: vi.fn(async () => {}), shell: vi.fn(async () => {}),
    generate: vi.fn(async () => ({ text: 'answer' })), switchAgent: vi.fn(async () => {}),
  };
  const input: Parameters<typeof createSessionExecutionActions>[0] = {
    client: { __opencode: { contract: 'v2' }, api: { session } } as unknown as ScopedOpencodeClient,
    isCurrentClient: () => true,
    availableAgents: [{ id: 'build', label: 'Build', mode: 'primary' }],
    commands: [],
    refreshSessions: async () => [],
    refreshMessages: async () => [],
    chatPreferences: { ...defaultChatPreferences, mode: 'build' },
    sessions: [],
  };
  return { input, session };
}

describe('local-first session selection', () => {
  it('keeps an explicit selection while the project catalog is stale, then reconciles later removal', async () => {
    const previous = [{ id: 'old' }];
    let explicitSessionId: string | undefined = 'target';
    let currentSessionId: string | undefined = 'target';
    const setCurrentSessionId = vi.fn((id?: string) => { currentSessionId = id; });
    const reconcile = (sessions: { id: string }[]) => reconcileProjectSessionSelection({
      sessions, currentSessionId, explicitSessionId, setCurrentSessionId,
      clearExplicitSessionId: () => { explicitSessionId = undefined; },
    });

    reconcile(previous);
    expect(setCurrentSessionId).not.toHaveBeenCalled();
    expect(currentSessionId).toBe('target');
    expect(explicitSessionId).toBe('target');

    // Another stale list must not override the tap while the target is loading.
    reconcile([...previous]);
    expect(setCurrentSessionId).not.toHaveBeenCalled();

    reconcile([...previous, { id: 'target' }]);
    expect(explicitSessionId).toBeUndefined();
    expect(setCurrentSessionId).not.toHaveBeenCalled();

    reconcile(previous);
    expect(setCurrentSessionId).toHaveBeenCalledWith('old');
    expect(currentSessionId).toBe('old');
  });

  it('keeps a restored selection while the project catalog is still loading', () => {
    let currentSessionId: string | undefined = 'remembered';
    const setCurrentSessionId = vi.fn((id?: string) => { currentSessionId = id; });
    reconcileProjectSessionSelection({
      sessions: [], sessionsComplete: false, currentSessionId, explicitSessionId: undefined,
      setCurrentSessionId, clearExplicitSessionId: () => {},
    });
    expect(setCurrentSessionId).not.toHaveBeenCalled();
    expect(currentSessionId).toBe('remembered');
  });

  it('validates a remembered selection after the first session catalog load', async () => {
    let writeSessions!: (next: { id: string }[]) => void;
    const refreshSessions = vi.fn(async () => {
      writeSessions([{ id: 'newest' }, { id: 'remembered' }]);
    });
    const context = sessionNavigationFixture([], { refreshSessions });
    writeSessions = context.writeSessions;
    context.select({ currentSessionId: 'remembered' });

    await expect(context.ensureActiveSession()).resolves.toBe('remembered');
    expect(refreshSessions).toHaveBeenCalledTimes(1);
    expect(context.read()).toMatchObject({ currentSessionId: 'remembered', isBootstrappingChat: false });
  });

  it('falls back when the remembered session is archived', async () => {
    const archived = { id: 'remembered', time: { created: 1, updated: 2, archived: 3 } };
    const context = sessionNavigationFixture([{ id: 'newest' }, archived]);
    context.select({ currentSessionId: 'remembered' });

    await expect(context.ensureActiveSession()).resolves.toBe('newest');
    expect(context.read().currentSessionId).toBe('newest');
  });

  it('keeps a remembered selection when the refreshed catalog is incomplete or fails', async () => {
    let writeSessions!: (next: { id: string }[], complete?: boolean) => void;
    const refreshSessions = vi.fn(async () => { writeSessions([{ id: 'partial' }], false); });
    const context = sessionNavigationFixture([], { refreshSessions });
    writeSessions = context.writeSessions;
    context.select({ currentSessionId: 'remembered' });
    await expect(context.ensureActiveSession()).resolves.toBeUndefined();
    expect(context.read().currentSessionId).toBe('remembered');

    const failedRefresh = vi.fn(async () => { throw new Error('Request failed'); });
    const failed = sessionNavigationFixture([], { refreshSessions: failedRefresh });
    failed.select({ currentSessionId: 'remembered' });
    await expect(failed.ensureActiveSession()).rejects.toThrow('Request failed');
    expect(failed.read().currentSessionId).toBe('remembered');
  });

  it('reconciles when the server catalogue completeness changes', () => {
    let currentSessionId: string | undefined = 'remembered';
    const setCurrentSessionId = vi.fn((id?: string) => { currentSessionId = id; });
    const reconcile = (sessions: { id: string }[], sessionsComplete: boolean) => reconcileProjectSessionSelection({
      sessions, sessionsComplete, currentSessionId, setCurrentSessionId, clearExplicitSessionId: () => {},
    });
    reconcile([], false);
    expect(currentSessionId).toBe('remembered');
    reconcile([{ id: 'newest' }], true);
    expect(currentSessionId).toBe('newest');
  });

  it('only remembers an explicit or confirmed foreground session', () => {
    expect(canRememberOpenedSession({ focused: false, sessionId: 's', explicit: true, sessionsComplete: true, sessionExists: true })).toBe(false);
    expect(canRememberOpenedSession({ focused: true, sessionId: 's', explicit: false, sessionsComplete: false, sessionExists: true })).toBe(false);
    expect(canRememberOpenedSession({ focused: true, sessionId: 's', explicit: false, sessionsComplete: true, sessionExists: false })).toBe(false);
    expect(canRememberOpenedSession({ focused: true, sessionId: 's', explicit: true, sessionsComplete: false, sessionExists: false })).toBe(true);
    expect(canRememberOpenedSession({ focused: true, sessionId: 's', explicit: false, sessionsComplete: true, sessionExists: true })).toBe(true);
  });

  it('refreshes a stale catalog before falling back from an absent remembered selection', async () => {
    let writeSessions!: (next: { id: string }[]) => void;
    const refreshSessions = vi.fn(async () => {
      writeSessions([{ id: 'newest' }, { id: 'remembered' }]);
    });
    const context = sessionNavigationFixture([{ id: 'stale' }], { refreshSessions });
    writeSessions = context.writeSessions;
    context.select({ currentSessionId: 'remembered' });

    await expect(context.ensureActiveSession()).resolves.toBe('remembered');
    expect(refreshSessions).toHaveBeenCalledTimes(1);
  });

  it('selects the active session before transcript hydration finishes', async () => {
    const hydration = deferredGate();
    const refreshMessages = vi.fn(async () => hydration.promise);
    const context = sessionNavigationFixture([{ id: 'target' }], { refreshMessages });

    await expect(context.ensureActiveSession()).resolves.toBe('target');
    expect(context.read()).toMatchObject({ currentSessionId: 'target', isBootstrappingChat: false });
    expect(refreshMessages).toHaveBeenCalledTimes(1);
    hydration.resolve();
    await hydration.promise;
  });

  it('opens the remembered session and falls back when it is gone', async () => {
    const context = sessionNavigationFixture([{ id: 'newest' }, { id: 'remembered' }]);
    context.select({ currentSessionId: 'remembered' });
    await expect(context.ensureActiveSession()).resolves.toBe('remembered');

    context.select({ currentSessionId: 'gone' });
    await expect(context.ensureActiveSession()).resolves.toBe('newest');
    expect(context.read().currentSessionId).toBe('newest');
  });

  it('applies a restored session only to its own workspace', () => {
    const remembered = { scopeKey: '["server","/repo"]', sessionId: 'ses_1' };
    expect(rememberedSessionForWorkspace(remembered, '["server","/repo"]')).toBe('ses_1');
    expect(rememberedSessionForWorkspace(remembered, '["server","/other"]')).toBeUndefined();
    expect(rememberedSessionForWorkspace(remembered, '["server",""]')).toBeUndefined();
    expect(rememberedSessionForWorkspace(undefined, '["server","/repo"]')).toBeUndefined();
  });

  it('remembers only a defined session and skips an identical write', () => {
    const setLastOpenedSession = vi.fn();
    rememberOpenedSession({ scopeKey: '["server","/repo"]', currentSessionId: undefined, setLastOpenedSession });
    expect(setLastOpenedSession).not.toHaveBeenCalled();

    rememberOpenedSession({ scopeKey: '["server","/repo"]', currentSessionId: 'ses_1', setLastOpenedSession });
    expect(setLastOpenedSession).toHaveBeenCalledWith({ scopeKey: '["server","/repo"]', sessionId: 'ses_1' });

    setLastOpenedSession.mockClear();
    rememberOpenedSession({
      scopeKey: '["server","/repo"]', currentSessionId: 'ses_1',
      lastOpenedSession: { scopeKey: '["server","/repo"]', sessionId: 'ses_1' }, setLastOpenedSession,
    });
    expect(setLastOpenedSession).not.toHaveBeenCalled();
  });

  it('refreshes a cached selection so its paging window can be rebuilt', async () => {
    const refreshMessages = vi.fn(async () => []);
    const context = sessionNavigationFixture([{ id: 'target' }], { refreshMessages, hasMessages: () => true });
    context.select({ currentSessionId: 'target' });

    await expect(context.ensureActiveSession()).resolves.toBe('target');
    expect(refreshMessages).toHaveBeenCalledWith('target', true, { reconcileLive: true });
  });

  it('revalidates one chat boundary and suppresses the immediate focus duplicate', async () => {
    const refreshSessionSummary = vi.fn(async (_sessionId: string) => {});
    const refreshSessionStatuses = vi.fn(async () => {});
    const transcript = deferredGate<unknown[]>();
    const refreshMessages = vi.fn((_sessionId: string, _silent?: boolean) => transcript.promise);
    const refreshSessionDiff = vi.fn(async (_sessionId: string, _silent?: boolean) => []);
    const refreshSessionTodos = vi.fn(async (_sessionId: string) => []);
    const refreshPendingInteractions = vi.fn(async () => {});
    const context = sessionNavigationFixture([{ id: 'target' }], {
      refreshSessionSummary, refreshSessionStatuses, refreshMessages, refreshSessionDiff, refreshSessionTodos, refreshPendingInteractions,
    });

    const opened = context.revalidateSession('target', { silent: true });
    expect(refreshSessionDiff).not.toHaveBeenCalled();
    transcript.resolve([]);
    await opened;
    await context.revalidateSession('target', { silent: true });

    expect(refreshSessionSummary).toHaveBeenCalledOnce();
    expect(refreshSessionStatuses).toHaveBeenCalledOnce();
    expect(refreshMessages).toHaveBeenCalledOnce();
    expect(refreshMessages).toHaveBeenCalledWith('target', true, { reconcileLive: true });
    expect(refreshSessionDiff).toHaveBeenCalledOnce();
    expect(refreshSessionTodos).toHaveBeenCalledOnce();
    expect(refreshPendingInteractions).toHaveBeenCalledOnce();
  });

  it('refreshes only the selected session row from its V2 summary', async () => {
    const fixture = sessionCreationFixture();
    const { cache, catalog, client, identity, api } = fixture;
    const previous = { id: 'target', title: 'old', time: { created: 1_000, updated: 1_000 } };
    catalog.setSessions([previous]);
    cache.setQueryData(sessionCatalogKey(identity, 'v2'), { sessions: [previous], statuses: { target: { type: 'idle' } } });
    api.session.get.mockResolvedValueOnce({
      id: 'target', title: 'renamed', time: { created: 1_000, updated: 2_000 }, location: { directory: '/repo' },
    } as never);
    const commands = sessionRefreshCommands({ cache, identity, client, isCurrent: () => true, clock: () => 1_001, isPermissionReplyPending: () => false });

    await commands.refreshSessionSummary('target');

    expect(catalog.readSessions()).toEqual([
      expect.objectContaining({ id: 'target', title: 'renamed', directory: '/repo' }),
    ]);
    expect(catalog.readCatalog()).toEqual(expect.objectContaining({
      sessions: [expect.objectContaining({ id: 'target', title: 'renamed' })],
      statuses: { target: { type: 'idle' } },
    }));
    expect(api.session.list).not.toHaveBeenCalled();
  });

  it('does not let a superseded bootstrap overwrite an explicit selection', async () => {
    const fetchGate = deferredGate<{ id: string }[]>();
    const context = sessionNavigationFixture([], { refreshSessions: async () => context.writeSessions(await fetchGate.promise) });
    const ensuring = context.ensureActiveSession();
    expect(context.read().isBootstrappingChat).toBe(true);
    await context.openSession('explicit');
    fetchGate.resolve([{ id: 'remembered' }]);

    await expect(ensuring).resolves.toBeUndefined();
    expect(context.read()).toMatchObject({ currentSessionId: 'explicit', explicitSessionId: 'explicit', isBootstrappingChat: false });
  });

  it('accepts a just-selected session but still validates a missing deep-link target', async () => {
    const refreshSessions = vi.fn(async () => []);
    const context = sessionNavigationFixture([], { refreshSessions });
    context.select({ currentSessionId: 'explicit', explicitSessionId: 'explicit' });

    await expect(context.ensureActiveSession()).resolves.toBe('explicit');
    expect(refreshSessions).not.toHaveBeenCalled();

    context.select({ currentSessionId: 'missing', explicitSessionId: undefined, pendingDeepLink: { sessionId: 'missing' } });
    await expect(context.ensureActiveSession()).resolves.toBeUndefined();
    expect(refreshSessions).toHaveBeenCalledTimes(1);
  });

  it('openSession returns after selection without waiting for hydration', async () => {
    const hydration = deferredGate();
    const refreshMessages = vi.fn(async () => hydration.promise);
    const fetched = deferredGate();
    const context = sessionNavigationFixture([], { refreshMessages, refreshSessions: () => fetched.promise });
    const ensuring = context.ensureActiveSession();
    expect(context.read().isBootstrappingChat).toBe(true);

    await expect(context.openSession('target')).resolves.toBeUndefined();
    expect(context.read()).toMatchObject({ currentSessionId: 'target', explicitSessionId: 'target', isBootstrappingChat: false });
    expect(refreshMessages).toHaveBeenCalledWith('target', false, { reconcileLive: true });
    fetched.resolve();
    await expect(ensuring).resolves.toBeUndefined();
    hydration.resolve();
    await hydration.promise;
  });

  it('retains an absent supervised row without claiming it is archived', async () => {
    const fixture = sessionCreationFixture();
    const root = { ...sessionData('root'), directory: '/repo' };
    fixture.catalog.setSessions([root]);
    fixture.cache.setQueryData(fixture.catalog.catalogKey, { sessions: [root], statuses: { root: { type: 'busy' } } });
    (fixture.api.session.list as any).mockResolvedValue({ data: [] });
    const commands = sessionRefreshCommands({
      cache: fixture.cache, identity: fixture.identity, client: fixture.client, isCurrent: () => true,
      clock: () => 2_000, isPermissionReplyPending: () => false,
    });

    await commands.refreshSessions();

    expect(fixture.catalog.readSessions()).toEqual([root]);
    expect(fixture.catalog.readSessions()[0].time.archived).toBeUndefined();
    expect(fixture.catalog.readStatuses()).toHaveProperty('root');
    fixture.cache.clear();
  });

  it('createSession shows the returned session before the list refresh resolves', async () => {
    const fixture = sessionCreationFixture();
    const { cache, catalog, client, identity, api } = fixture;
    const created = { id: 'new', title: '', time: { created: 1000, updated: 1000 } };
    api.session.create.mockResolvedValueOnce(created);
    const reply = deferredGate<{ data: ReturnType<typeof sessionData>[] }>();
    api.session.list.mockReset().mockReturnValueOnce(reply.promise);
    const commands = sessionRefreshCommands({ cache, identity, client, isCurrent: () => true, clock: () => 1_001, isPermissionReplyPending: () => false });
    const list = commands.refreshSessions();

    await expect(fixture.createSession()).resolves.toEqual(created);
    expect(api.session.list).toHaveBeenCalledExactlyOnceWith({ directory: '/repo', archived: false });
    expect(api.session.create).toHaveBeenCalledOnce();
    expect(api.session.switchModel).not.toHaveBeenCalled();
    expect(catalog.readSessions()).toEqual([created]);
    expect(cache.getQueryData(catalog.catalogKey)).toEqual({ sessions: [], statuses: { new: { type: 'idle' } } });
    expect(recentlyCreatedSessionIds(cache, identity, client, new Set(), 1001)).toEqual(new Set(['new']));

    reply.resolve({ data: [] });
    await expect(list).resolves.toEqual([created]);
    expect(recentlyCreatedSessionIds(cache, identity, client, new Set(['new']), 1002)).toEqual(new Set());
    expect(recentlyCreatedSessionIds(cache, identity, client, new Set(), 1003)).toEqual(new Set());
    cache.clear();
  });

  it('createSession creates with the inherited agent, model, and permissions', async () => {
    const inherited: SessionChatConfig = {
      agent: 'plan',
      model: { providerID: 'openai', id: 'gpt-5', variant: 'high' },
      permissions: [{ action: 'edit', resource: '*', effect: 'allow' }],
    };
    const fixture = sessionCreationFixture({ inherited });
    await expect(fixture.createSession()).resolves.toEqual({
      ...sessionData('new'),
      agent: 'plan',
      model: inherited.model,
    });
    expect(fixture.api.session.create).toHaveBeenCalledExactlyOnceWith({
      location: { directory: '/repo' },
      model: inherited.model,
      agent: 'plan',
      permissions: inherited.permissions,
    });
    expect(fixture.api.session.switchModel).not.toHaveBeenCalled();
    expect(fixture.catalog.readSessions()[0]).toMatchObject({ agent: 'plan', model: inherited.model });
    fixture.cache.clear();
  });

  it('createSession applies an explicitly staged agent and model over the inherited configuration', async () => {
    const inherited: SessionChatConfig = {
      agent: 'plan',
      model: { providerID: 'openai', id: 'gpt-5', variant: 'high' },
      permissions: [{ action: 'edit', resource: '*', effect: 'allow' }],
    };
    const staged = { agent: 'build', model: { providerID: 'anthropic', id: 'claude-sonnet' } };
    const fixture = sessionCreationFixture({ inherited });
    await expect(fixture.createSession(undefined, staged)).resolves.toMatchObject({
      agent: 'build', model: staged.model,
    });
    expect(fixture.api.session.create).toHaveBeenCalledExactlyOnceWith({
      location: { directory: '/repo' },
      agent: 'build',
      model: staged.model,
      permissions: inherited.permissions,
    });
    fixture.cache.clear();
  });

  it('createSession keeps the server defaults without inherited configuration', async () => {
    const fixture = sessionCreationFixture();
    await expect(fixture.createSession()).resolves.toEqual(sessionData('new'));
    expect(fixture.api.session.create).toHaveBeenCalledExactlyOnceWith({ location: { directory: '/repo' } });
    expect(fixture.catalog.readSessions()[0].model).toBeUndefined();
    fixture.cache.clear();
  });

  it('createSession enables Unattended atomically with its inherited baseline metadata', async () => {
    const inherited: SessionChatConfig = {
      agent: 'plan',
      model: { providerID: 'openai', id: 'gpt-5', variant: 'high' },
      permissions: [{ action: 'edit', resource: '*', effect: 'ask' }],
    };
    const fixture = sessionCreationFixture({ inherited });
    const created = await fixture.createSession(undefined, { unattended: true });
    const input = fixture.api.session.create.mock.calls[0][0] as {
      id: string; permissions: unknown; metadata: Record<string, unknown>;
    };
    expect(input.id).toMatch(/^ses_[0-9A-Za-z]{26}$/);
    expect(input.permissions).toEqual([...UNATTENDED_PERMISSIONS]);
    expect(input.metadata).toEqual({
      'opencodeMobile.unattendedBaseline': {
        version: 1, sessionID: input.id, permissions: inherited.permissions,
      },
    });
    expect(created).toMatchObject({
      id: input.id, agent: 'plan', model: inherited.model,
      permissions: [...UNATTENDED_PERMISSIONS], metadata: input.metadata,
    });
    expect(fixture.catalog.readSessions()[0].id).toBe(input.id);
    fixture.cache.clear();
  });

  it('createSession accepts a confirmed empty Unattended baseline', async () => {
    const fixture = sessionCreationFixture();
    const created = await fixture.createSession(undefined, { unattended: true });
    expect(created.permissions).toEqual([...UNATTENDED_PERMISSIONS]);
    expect(created.metadata?.['opencodeMobile.unattendedBaseline']).toEqual({
      version: 1, sessionID: created.id, permissions: [],
    });
    expect(fixture.catalog.readSessions()[0].id).toBe(created.id);
    expect(fixture.api.session.remove).not.toHaveBeenCalled();
    fixture.cache.clear();
  });

  it('createSession rejects a missing Unattended baseline even when the expected baseline is empty', async () => {
    const fixture = sessionCreationFixture();
    fixture.api.session.create.mockImplementationOnce(async (input?: SessionChatConfig & { id?: string }) => ({
      ...sessionData(input!.id!), permissions: [...UNATTENDED_PERMISSIONS],
    }));
    await expect(fixture.createSession(undefined, { unattended: true })).rejects.toThrow('did not confirm');
    expect(fixture.api.session.remove).not.toHaveBeenCalled();
    expect(fixture.catalog.readSessions()).toEqual([]);
    fixture.cache.clear();
  });

  it.each([
    ['malformed metadata', (id: string) => ({ 'opencodeMobile.unattendedBaseline': { version: 1, sessionID: id, permissions: 'invalid' } })],
    ['another session owner', () => ({ 'opencodeMobile.unattendedBaseline': { version: 1, sessionID: 'ses_other', permissions: [] } })],
  ])('createSession rejects an Unattended baseline with %s', async (_label, metadataFor) => {
    const fixture = sessionCreationFixture();
    fixture.api.session.create.mockImplementationOnce(async (input?: SessionChatConfig & { id?: string }) => ({
      ...sessionData(input!.id!), permissions: [...UNATTENDED_PERMISSIONS], metadata: metadataFor(input!.id!),
    }));
    await expect(fixture.createSession(undefined, { unattended: true })).rejects.toThrow('did not confirm');
    expect(fixture.api.session.remove).not.toHaveBeenCalled();
    expect(fixture.catalog.readSessions()).toEqual([]);
    fixture.cache.clear();
  });

  it('createSession never deletes for an invalid baseline when the permissions are also unconfirmed', async () => {
    const inherited: SessionChatConfig = { permissions: [{ action: 'edit', resource: '*', effect: 'deny' }] };
    const fixture = sessionCreationFixture({ inherited });
    fixture.api.session.create.mockImplementationOnce(async (input?: SessionChatConfig & { id?: string }) => ({
      ...sessionData(input!.id!), permissions: inherited.permissions,
      metadata: { 'opencodeMobile.unattendedBaseline': { version: 1, sessionID: 'ses_other', permissions: inherited.permissions } },
    }));
    await expect(fixture.createSession(undefined, { unattended: true })).rejects.toThrow('did not confirm');
    expect(fixture.api.session.remove).not.toHaveBeenCalled();
    expect(fixture.catalog.readSessions()).toEqual([]);
    fixture.cache.clear();
  });

  it('createSession rejects an unconfirmed Unattended response and only cleans up an owned session', async () => {
    const inherited: SessionChatConfig = { permissions: [{ action: 'edit', resource: '*', effect: 'deny' }] };
    const fixture = sessionCreationFixture({ inherited });
    fixture.api.session.create.mockImplementationOnce(async (input?: SessionChatConfig & { id?: string; metadata?: Record<string, unknown> }) => ({
      ...sessionData(input!.id!), permissions: inherited.permissions, metadata: input!.metadata,
    }));
    await expect(fixture.createSession(undefined, { unattended: true })).rejects.toThrow('did not confirm');
    expect(fixture.api.session.remove).toHaveBeenCalledWith({ sessionID: expect.stringMatching(/^ses_/) });
    expect(fixture.catalog.readSessions()).toEqual([]);

    fixture.api.session.remove.mockClear();
    fixture.api.session.create.mockImplementationOnce(async (input?: SessionChatConfig & { id?: string; metadata?: Record<string, unknown> }) => ({
      ...sessionData('another-session'), permissions: [...UNATTENDED_PERMISSIONS], metadata: input!.metadata,
    }));
    await expect(fixture.createSession(undefined, { unattended: true })).rejects.toThrow('did not confirm');
    expect(fixture.api.session.remove).not.toHaveBeenCalled();
    expect(fixture.catalog.readSessions()).toEqual([]);
    fixture.cache.clear();
  });

  it('publishes the returned fork and removes the grace entry when the session is removed', async () => {
    const fixture = sessionCreationFixture();
    const { cache, catalog, client, identity, api } = fixture;
    await expect(fixture.forkSession('source', 'point')).resolves.toEqual(sessionData('fork'));
    expect(api.session.fork).toHaveBeenCalledExactlyOnceWith({ sessionID: 'source', before: 'point' });
    expect(catalog.readSessions()).toEqual([sessionData('fork')]);
    expect(recentlyCreatedSessionIds(cache, identity, client, new Set(), 1001)).toEqual(new Set(['fork']));
    forgetSessionCreation(cache, identity, client, 'fork');
    expect(recentlyCreatedSessionIds(cache, identity, client, new Set(), 1002)).toEqual(new Set());
    cache.clear();
  });

  it('renameSession echoes the title and rolls back on failure', async () => {
    const fixture = sessionEditFixture();
    const rename = deferredGate<void>();
    fixture.api.session.update.mockReturnValueOnce(rename.promise);
    fixture.catalog.setSessions([{ id: 's', title: 'Old' }] as ReturnType<typeof fixture.catalog.readSessions>);

    const renaming = fixture.renameSession('s', 'New');
    expect(fixture.catalog.readSessions()[0].title).toBe('New');
    rename.reject(new Error('rename failed'));
    await expect(renaming).rejects.toThrow('rename failed');
    expect(fixture.catalog.readSessions()[0].title).toBe('Old');
    fixture.cache.clear();
  });

  it('deleteSession hides the row and status immediately and clears the session after the server confirms', async () => {
    const fixture = sessionEditFixture();
    const remove = deferredGate<void>();
    fixture.api.session.remove.mockReturnValueOnce(remove.promise);
    fixture.catalog.setSessions([sessionData('delete'), sessionData('keep')]);
    fixture.cache.setQueryData(fixture.catalog.catalogKey, {
      sessions: [sessionData('delete'), sessionData('keep')], statuses: { delete: { type: 'busy' } },
    });

    const deleting = fixture.deleteSession('delete');
    expect(fixture.catalog.readSessions()).toEqual([sessionData('keep')]);
    expect(fixture.cache.getQueryData(fixture.catalog.catalogKey)).toEqual({ sessions: [sessionData('keep')], statuses: {} });
    expect(fixture.clearSession).not.toHaveBeenCalled();
    expect(fixture.refreshActiveSessions).not.toHaveBeenCalled();

    remove.resolve();
    await expect(deleting).resolves.toBeUndefined();
    expect(fixture.clearSession).toHaveBeenCalledExactlyOnceWith('delete');
    expect(fixture.refreshActiveSessions).toHaveBeenCalledOnce();
    fixture.cache.clear();
  });

  it('deleteSession restores the row, catalog entry, status and favorite when the server rejects', async () => {
    const fixture = sessionEditFixture();
    const restoreFavorite = vi.fn();
    fixture.removeFavorite.mockReturnValueOnce(restoreFavorite);
    const remove = deferredGate<void>();
    fixture.api.session.remove.mockReturnValueOnce(remove.promise);
    const catalogSession = { ...sessionData('delete'), directory: '/repo' };
    fixture.catalog.setSessions([sessionData('delete'), sessionData('keep')]);
    fixture.cache.setQueryData(fixture.catalog.catalogKey, {
      sessions: [catalogSession, sessionData('keep')], statuses: { delete: { type: 'busy' } },
    });

    const deleting = fixture.deleteSession('delete');
    expect(fixture.removeFavorite).toHaveBeenCalledExactlyOnceWith('delete');
    expect(fixture.catalog.readSessions()).toEqual([sessionData('keep')]);
    expect(fixture.cache.getQueryData(fixture.catalog.catalogKey)).toEqual({ sessions: [sessionData('keep')], statuses: {} });

    remove.reject(new Error('delete failed'));
    await expect(deleting).rejects.toThrow('delete failed');
    expect(restoreFavorite).toHaveBeenCalledOnce();
    expect(fixture.catalog.readSessions()).toEqual([sessionData('delete'), sessionData('keep')]);
    expect(fixture.cache.getQueryData(fixture.catalog.catalogKey)).toEqual({
      sessions: [catalogSession, sessionData('keep')], statuses: { delete: { type: 'busy' } },
    });
    expect(fixture.clearSession).not.toHaveBeenCalled();
    fixture.cache.clear();
  });

  it('archives an idle root session and removes it from the active catalog', async () => {
    const fixture = sessionEditFixture();
    const session = { ...sessionData('s1'), directory: '/repo' };
    fixture.catalog.setSessions([session]);
    fixture.cache.setQueryData(fixture.catalog.catalogKey, {
      sessions: [session], statuses: { s1: { type: 'idle' } },
    });
    fixture.api.session.get.mockResolvedValueOnce({ ...session, location: { directory: '/repo' } })
      .mockResolvedValueOnce({ ...session, time: { ...session.time, archived: 2_000 } });

    await fixture.setArchived('s1', true);

    expect(fixture.api.session.update).toHaveBeenCalledWith({ sessionID: 's1', archived: true });
    expect(fixture.catalog.readSessions()[0].time.archived).toBe(2_000);
    expect(fixture.catalog.readCatalog()?.sessions).toEqual([]);
    expect(fixture.refreshActiveSessions).toHaveBeenCalledOnce();
    fixture.cache.clear();
  });

  it('blocks archive when a subagent is still busy or its inbox is not empty', async () => {
    const fixture = sessionEditFixture();
    const root = { ...sessionData('s1'), directory: '/repo' };
    const child = { ...sessionData('s2'), directory: '/repo', parentID: 's1' };
    fixture.catalog.setSessions([root, child]);
    fixture.cache.setQueryData(fixture.catalog.catalogKey, {
      sessions: [root, child], statuses: { s1: { type: 'idle' }, s2: { type: 'busy' } },
    });
    fixture.api.session.active.mockResolvedValueOnce({ s2: { type: 'running' } });
    await expect(fixture.setArchived('s1', true)).rejects.toThrow('finish');
    expect(fixture.api.session.update).not.toHaveBeenCalled();

    fixture.cache.setQueryData(fixture.catalog.catalogKey, {
      sessions: [root, child], statuses: { s1: { type: 'idle' }, s2: { type: 'idle' } },
    });
    fixture.inbox.mockResolvedValueOnce([{ id: 'queued' }] as never);
    await expect(fixture.setArchived('s1', true)).rejects.toThrow('pending work');
    expect(fixture.api.session.update).not.toHaveBeenCalled();
    fixture.cache.clear();
  });

  it('moves an idle root only after the family is verified', async () => {
    const fixture = sessionEditFixture();
    const root = { ...sessionData('s1'), directory: '/repo' };
    const child = { ...sessionData('s2'), directory: '/repo', parentID: 's1' };
    fixture.catalog.setSessions([root, child]);
    fixture.cache.setQueryData(fixture.catalog.catalogKey, {
      sessions: [root, child], statuses: { s1: { type: 'idle' }, s2: { type: 'busy' } },
    });
    fixture.api.session.active.mockResolvedValueOnce({ s2: { type: 'running' } });
    await expect(fixture.moveSession('s1', '/new')).rejects.toThrow('finish');
    expect(fixture.api.session.move).not.toHaveBeenCalled();

    fixture.cache.setQueryData(fixture.catalog.catalogKey, {
      sessions: [root, child], statuses: { s1: { type: 'idle' }, s2: { type: 'idle' } },
    });
    const moved = { ...root, location: { directory: '/new' } };
    fixture.api.session.get.mockResolvedValueOnce({ ...root, location: { directory: '/repo' } }).mockResolvedValue(moved);

    await expect(fixture.moveSession('s1', '/new')).resolves.toMatchObject({ confirmed: true });
    expect(fixture.api.session.move).toHaveBeenCalledWith({ sessionID: 's1', directory: '/new' });
    fixture.cache.clear();
  });

  it('keeps an ambiguous move unresolved even when the old directory and inbox look unchanged', async () => {
    const fixture = sessionEditFixture();
    const root = { ...sessionData('s1'), directory: '/repo' };
    fixture.catalog.setSessions([root]);
    fixture.cache.setQueryData(fixture.catalog.catalogKey, { sessions: [root], statuses: { s1: { type: 'idle' } } });
    fixture.api.session.move.mockRejectedValueOnce(new Error('offline'));
    fixture.api.session.get.mockResolvedValue(root);

    await expect(fixture.moveSession('s1', '/new')).resolves.toMatchObject({ confirmed: false });
    await expect(fixture.moveSession('s1', '/new')).rejects.toThrow('still unconfirmed');
    expect(fixture.api.session.move).toHaveBeenCalledOnce();
    fixture.cache.clear();
  });

  it('blocks archive when a family status read fails', async () => {
    const fixture = sessionEditFixture();
    const root = { ...sessionData('s1'), directory: '/repo' };
    fixture.catalog.setSessions([root]);
    fixture.cache.setQueryData(fixture.catalog.catalogKey, { sessions: [root], statuses: {} });
    fixture.api.session.active.mockRejectedValueOnce(new Error('offline'));
    await expect(fixture.setArchived('s1', true)).rejects.toThrow('verify');
    expect(fixture.api.session.update).not.toHaveBeenCalled();
    fixture.cache.clear();
  });

  it('rejects a concurrent move before the second preflight can pass', async () => {
    const fixture = sessionEditFixture();
    const root = { ...sessionData('s1'), directory: '/repo' };
    fixture.catalog.setSessions([root]);
    fixture.cache.setQueryData(fixture.catalog.catalogKey, { sessions: [root], statuses: { s1: { type: 'idle' } } });
    const gate = deferredGate<ReturnType<typeof sessionData>>();
    fixture.api.session.get.mockImplementationOnce(() => gate.promise).mockResolvedValue({ ...root, location: { directory: '/new' } });

    const first = fixture.moveSession('s1', '/new');
    await expect(fixture.moveSession('s1', '/new')).rejects.toThrow('already in progress');
    gate.resolve({ ...root, location: { directory: '/repo' } });
    await expect(first).resolves.toMatchObject({ confirmed: true });
    expect(fixture.api.session.move).toHaveBeenCalledOnce();
    fixture.cache.clear();
  });

  it('treats an accepted move with a failed confirmation read as unresolved', async () => {
    const fixture = sessionEditFixture();
    const root = { ...sessionData('s1'), directory: '/repo' };
    fixture.catalog.setSessions([root]);
    fixture.cache.setQueryData(fixture.catalog.catalogKey, { sessions: [root], statuses: { s1: { type: 'idle' } } });
    fixture.api.session.get.mockResolvedValueOnce({ ...root, location: { directory: '/repo' } })
      .mockRejectedValueOnce(new Error('offline'));

    await expect(fixture.moveSession('s1', '/new')).resolves.toMatchObject({ confirmed: false, session: { id: 's1' } });
    expect(fixture.api.session.move).toHaveBeenCalledOnce();
    // The guard is not cleared by a failed read, and no automatic replay occurs.
    await expect(fixture.moveSession('s1', '/new')).rejects.toThrow('still unconfirmed');
    expect(fixture.api.session.move).toHaveBeenCalledOnce();
    fixture.cache.clear();
  });

  it('keeps an unresolved move guard across a new project binding', async () => {
    const first = sessionEditFixture();
    const root = { ...sessionData('s1'), directory: '/repo' };
    first.catalog.setSessions([root]);
    first.cache.setQueryData(first.catalog.catalogKey, { sessions: [root], statuses: { s1: { type: 'idle' } } });
    first.api.session.move.mockRejectedValueOnce(new Error('offline'));
    first.api.session.get.mockResolvedValue({ ...root, location: { directory: '/repo' } });
    await expect(first.moveSession('s1', '/new')).resolves.toMatchObject({ confirmed: false });

    const second = sessionEditFixture(first.moveAttempts);
    await expect(second.moveSession('s1', '/new')).rejects.toThrow('still unconfirmed');
    expect(second.api.session.move).not.toHaveBeenCalled();
    first.cache.clear(); second.cache.clear();
  });

  it('does not clear an unresolved move guard for a conflict response', async () => {
    const fixture = sessionEditFixture();
    const root = { ...sessionData('s1'), directory: '/repo' };
    fixture.catalog.setSessions([root]);
    fixture.cache.setQueryData(fixture.catalog.catalogKey, { sessions: [root], statuses: { s1: { type: 'idle' } } });
    fixture.api.session.move.mockRejectedValueOnce(Object.assign(new Error('conflict'), { status: 409 }));
    fixture.api.session.get.mockResolvedValue({ ...root, location: { directory: '/repo' } });

    await expect(fixture.moveSession('s1', '/new')).resolves.toMatchObject({ confirmed: false });
    await expect(fixture.moveSession('s1', '/new')).rejects.toThrow('still unconfirmed');
    expect(fixture.api.session.move).toHaveBeenCalledOnce();
    fixture.cache.clear();
  });

  it('blocks on an incomplete family or missing root summary instead of guessing', async () => {
    const fixture = sessionEditFixture();
    const root = { ...sessionData('s1'), directory: '/repo' };
    fixture.catalog.setSessions([root]);
    fixture.cache.setQueryData(fixture.catalog.catalogKey, { sessions: [root], statuses: { s1: { type: 'idle' } } });

    fixture.api.session.list.mockRejectedValueOnce(new Error('offline'));
    await expect(fixture.setArchived('s1', true)).rejects.toThrow('family');
    expect(fixture.api.session.update).not.toHaveBeenCalled();

    fixture.api.session.get.mockRejectedValueOnce(new Error('offline'));
    await expect(fixture.moveSession('s1', '/new')).rejects.toThrow('family');
    expect(fixture.api.session.move).not.toHaveBeenCalled();
    fixture.cache.clear();
  });

  it('checks active and archived descendants with one query per parent', async () => {
    const fixture = sessionEditFixture();
    const root = { ...sessionData('s1'), directory: '/repo' };
    const child = { ...sessionData('s2'), directory: '/repo', parentID: 's1' };
    const archivedGrandchild = { ...sessionData('s3'), directory: '/repo', parentID: 's2', time: { created: 1, updated: 1, archived: 2 } };
    fixture.catalog.setSessions([root, child, archivedGrandchild]);
    fixture.cache.setQueryData(fixture.catalog.catalogKey, {
      sessions: [root, child, archivedGrandchild], statuses: { s1: { type: 'idle' }, s2: { type: 'idle' }, s3: { type: 'idle' } },
    });
    fixture.inbox.mockImplementation(async (id?: string) => id === 's3' ? [{ id: 'queued' }] : []);

    await expect(fixture.setArchived('s1', true)).rejects.toThrow('pending work');
    expect(fixture.api.session.update).not.toHaveBeenCalled();
    expect(fixture.api.session.list).toHaveBeenCalledTimes(3);
    expect(fixture.api.session.list.mock.calls.map(([input]) => input)).toEqual([
      { parentID: 's1', limit: 200 },
      { parentID: 's2', limit: 200 },
      { parentID: 's3', limit: 200 },
    ]);
    fixture.cache.clear();
  });


  it('revertSession stops and settles a running session before staging', async () => {
    const fixture = sessionEditFixture();
    const order: string[] = [];
    fixture.api.session.interrupt.mockImplementation(async () => { order.push('interrupt'); });
    fixture.api.experimental.session.wait.mockImplementation(async () => { order.push('wait'); });
    fixture.api.session.revert.stage.mockImplementation(async () => { order.push('revert'); });

    await fixture.revertSession('s', 'm1');

    expect(order).toEqual(['interrupt', 'wait', 'revert']);
    expect(fixture.api.session.revert.stage).toHaveBeenCalledWith({ sessionID: 's', messageID: 'm1' });
    fixture.cache.clear();
  });

  it('revertSession does not stage when the session cannot be stopped', async () => {
    const fixture = sessionEditFixture();
    fixture.api.session.interrupt.mockRejectedValueOnce(new Error('stop failed'));

    await expect(fixture.revertSession('s', 'm1')).rejects.toThrow('stop failed');

    expect(fixture.api.experimental.session.wait).not.toHaveBeenCalled();
    expect(fixture.api.session.revert.stage).not.toHaveBeenCalled();
    fixture.cache.clear();
  });

  it('keeps a staged revert successful when the follow-up refresh fails', async () => {
    const fixture = sessionEditFixture();
    fixture.refreshMessages.mockRejectedValueOnce(new Error('refresh failed'));

    await expect(fixture.revertSession('s', 'm1')).resolves.toBeUndefined();

    expect(fixture.api.session.revert.stage).toHaveBeenCalledExactlyOnceWith({ sessionID: 's', messageID: 'm1' });
    fixture.cache.clear();
  });

  it('unrevert replaces the displayed transcript after the server clears the rewind', async () => {
    const fixture = sessionEditFixture();
    await fixture.unrevertSession('s');

    expect(fixture.api.session.revert.clear).toHaveBeenCalledExactlyOnceWith({ sessionID: 's' });
    expect(fixture.refreshMessages).toHaveBeenCalledExactlyOnceWith('s', true, { mode: 'replace' });
    fixture.cache.clear();
  });
});

describe('non-blocking prompt reconciliation', () => {
  it('rechecks the remote-move guard after asynchronous prompt preparation', async () => {
    const { runtime, store, scopeKey } = promptFixture({ activeProjectPath: '/repo' });
    const sending = runtime.value.sendPrompt('s', 'Hello');
    store.getState().setChat(scopeKey, { movedSession: { sessionId: 's', directory: '/new' } });
    await expect(sending).rejects.toThrow('new folder');
    expect(store.getState().prompt[scopeKey]?.error?.message).toContain('new folder');
  });

  it('checks writability once at command and shell entry before any write', async () => {
    const { input, session } = sessionExecutionFixture();
    let writable = true;
    const assertWritable = vi.fn(() => {
      if (!writable) throw new Error('Open this chat in its new folder before sending.');
    });
    const actions = createSessionExecutionActions({ ...input, assertWritable });

    writable = false;
    await expect(actions.executeCommand('s', 'compact', '')).rejects.toThrow('new folder');
    expect(assertWritable).toHaveBeenCalledOnce();
    await expect(actions.executeShell('s', 'ls')).rejects.toThrow('new folder');
    expect(assertWritable).toHaveBeenCalledTimes(2);
    expect(session.compact).not.toHaveBeenCalled();
    expect(session.command).not.toHaveBeenCalled();
    expect(session.shell).not.toHaveBeenCalled();
  });

  it('returns after admission without a transcript read', async () => {
    const submitPrompt = vi.fn<PromptCommandInput['submitPrompt']>(async () =>
      'accepted');
    const refreshSessionDiff = vi.fn(async () => []);
    const refreshSessionTodos = vi.fn(async () => []);
    const scheduleSessionRefresh = vi.fn();
    const { runtime, store, scopeKey } = promptFixture({
      chatPreferences: { ...defaultChatPreferences, mode: 'summary' },
      refreshSessionDiff, refreshSessionTodos, scheduleSessionRefresh, submitPrompt,
    }, 'prompt-scope');
    const markLocalSend = vi.spyOn(getLiveTranscriptBuffer(store.getState().transcriptLive, scopeKey).localSends, 'set');

    let resolved = false;
    const sending = runtime.value.sendPrompt('s', 'Hello').then((value: boolean) => {
      resolved = true;
      return value;
    });
    await runtime.settle();
    expect(resolved).toBe(true);
    await expect(sending).resolves.toBe(true);
    expect(submitPrompt).toHaveBeenCalledOnce();
    expect(submitPrompt).toHaveBeenCalledWith(expect.objectContaining({ agent: 'build' }), 'steer');
    expect(markLocalSend).toHaveBeenCalledWith('s', expect.any(Number));
    runtime.update({ availableAgents: [] });
    await expect(runtime.value.sendPrompt('s', 'Keep this draft')).rejects.toThrow(i18n.t('chat:composer.noEligibleAgent'));
    expect(submitPrompt).toHaveBeenCalledOnce();
    await runtime.settle();
    expect(runtime.value.promptError?.message).toBe(i18n.t('chat:composer.noEligibleAgent'));
    expect(scheduleSessionRefresh).toHaveBeenCalledOnce();
    expect(markLocalSend).toHaveBeenCalledOnce();
    expect(refreshSessionDiff).not.toHaveBeenCalled();
    expect(refreshSessionTodos).not.toHaveBeenCalled();
    runtime.unmount();
  });
});

describe('optimistic session configuration', () => {
  it('applies the selected model and reasoning variant immediately and restores it when the switch fails', async () => {
    const previous = { providerID: 'old-provider', id: 'old-model' };
    const sessions = [{ id: 's', title: 'chat', model: previous }] as PromptCommandInput['sessions'];
    const setSessions = vi.fn((value: Parameters<PromptCommandInput['setSessions']>[0]) => {
      sessions.splice(0, sessions.length, ...(typeof value === 'function' ? value(sessions) : value));
    });
    const { runtime, api } = promptFixture({ sessions, setSessions });
    const model = { providerID: 'provider', id: 'model', variant: 'high' };
    const fail = deferredGate<void>();
    api.session.switchModel.mockReturnValueOnce(fail.promise);

    const switching = runtime.value.switchSessionModel('s', model);
    expect(sessions[0].model).toEqual(model);
    fail.reject(new Error('switch failed'));
    await expect(switching).rejects.toThrow('switch failed');
    expect(sessions[0].model).toEqual(previous);

    api.session.switchModel.mockResolvedValueOnce(undefined);
    await runtime.value.switchSessionModel('s', model);
    expect(sessions[0].model).toEqual(model);
    runtime.unmount();
  });

  it('applies the selected agent immediately and restores it when the switch fails', async () => {
    const sessions = [{ id: 's', title: 'chat', agent: 'build' }] as PromptCommandInput['sessions'];
    const setSessions = vi.fn((value: Parameters<PromptCommandInput['setSessions']>[0]) => {
      sessions.splice(0, sessions.length, ...(typeof value === 'function' ? value(sessions) : value));
    });
    const { runtime, api } = promptFixture({ sessions, setSessions });
    const fail = deferredGate<void>();
    api.session.switchAgent.mockReturnValueOnce(fail.promise);

    const switching = runtime.value.switchSessionAgent('s', 'plan');
    expect(sessions[0].agent).toBe('plan');
    fail.reject(new Error('switch failed'));
    await expect(switching).rejects.toThrow('switch failed');
    expect(sessions[0].agent).toBe('build');

    api.session.switchAgent.mockResolvedValueOnce(undefined);
    await runtime.value.switchSessionAgent('s', 'plan');
    expect(sessions[0].agent).toBe('plan');
    runtime.unmount();
  });

  it('does not restore an older agent choice over a newer one', async () => {
    const sessions = [{ id: 's', title: 'chat', agent: 'build' }] as PromptCommandInput['sessions'];
    const setSessions = vi.fn((value: Parameters<PromptCommandInput['setSessions']>[0]) => {
      sessions.splice(0, sessions.length, ...(typeof value === 'function' ? value(sessions) : value));
    });
    const { runtime, api } = promptFixture({ sessions, setSessions });
    const slow = deferredGate<void>();
    api.session.switchAgent.mockReturnValueOnce(slow.promise).mockResolvedValueOnce(undefined);

    const first = runtime.value.switchSessionAgent('s', 'plan');
    await runtime.value.switchSessionAgent('s', 'general');
    slow.reject(new Error('old switch failed'));
    await expect(first).rejects.toThrow('old switch failed');
    expect(sessions[0].agent).toBe('general');
    runtime.unmount();
  });
});

describe('interaction refresh suppression', () => {
  it('does not re-add a request whose reply is in flight', async () => {
    const { cache, client, identity, api } = sessionCreationFixture();
    const request = { id: 'p1', sessionID: 's', permission: 'edit', patterns: [], always: [], metadata: {} };
    api.permission.request.list.mockResolvedValue({ data: [{ id: 'p1', sessionID: 's', action: 'edit', resources: [] }] });
    api.form.list.mockRejectedValue(new Error('Forms unavailable'));
    let suppressed = true;
    const key = projectQueryKey(identity, client, 'pending-interactions');
    const cachedQuestions = { s: [{ id: 'q' }] };
    cache.setQueryData(key, { permissions: {}, questions: cachedQuestions });
    const commands = sessionRefreshCommands({ cache, identity, client, isCurrent: () => true, clock: () => 1_001,
      isPermissionReplyPending: (id) => suppressed && id === request.id });
    await commands.refreshPendingInteractions();
    expect(cache.getQueryData(key)).toEqual({ permissions: {}, questions: cachedQuestions });

    suppressed = false;
    await commands.refreshPendingInteractions();
    expect(cache.getQueryData(key)).toEqual({ permissions: { s: [request] }, questions: cachedQuestions });
    cache.clear();
  });
});

describe('session status reconciliation', () => {
  it('refreshes busy statuses without a catalog read and falls back when status reads fail', async () => {
    const { cache, catalog, client, identity, api } = sessionCreationFixture();
    const commands = sessionRefreshCommands({ cache, identity, client, isCurrent: () => true, clock: () => 1_001,
      isPermissionReplyPending: () => false });
    catalog.setSessionStatuses({ previous: { type: 'busy' } });
    api.session.list.mockReset();
    api.session.active.mockReset().mockResolvedValueOnce({ running: {} });
    await commands.refreshSessionStatuses();
    expect(cache.getQueryData(catalog.catalogKey)).toEqual({ sessions: [], statuses: {
      previous: { type: 'idle' }, running: { type: 'busy' },
    } });
    expect(api.session.list).not.toHaveBeenCalled();

    const sessions = [{ id: 'recovered', title: '', time: { created: 1000, updated: 1000 } }];
    api.session.active.mockRejectedValueOnce(new Error('status unavailable'));
    api.session.active.mockResolvedValueOnce({});
    api.session.list.mockResolvedValueOnce({ data: sessions });
    await commands.refreshSessionStatuses();
    expect(api.session.list).toHaveBeenCalledExactlyOnceWith({ directory: '/repo', archived: false });
    expect(catalog.readSessions()).toEqual(sessions);
    expect(cache.getQueryData(catalog.catalogKey)).toEqual({ sessions: [], statuses: { recovered: { type: 'idle' } } });
    cache.clear();
  });
});

describe('optimistic interaction replies', () => {
  it('removes a permission immediately and restores it when the reply fails', async () => {
    const reply = deferredGate();
    const request = { id: 'p1', sessionID: 's' };
    const client = {
      compatibility: {
        permission: { reply: vi.fn(() => reply.promise), list: async () => ({ data: [request] }) },
        question: { list: async () => ({ data: [] }) },
      },
    } as unknown as ScopedOpencodeClient;
    let permissions: Record<string, any[]> = { s: [request] };
    const suppressed = new Set<string>();
    const refreshMessages = vi.fn(async () => []);
    const input = {
      client,
      isCurrent: () => true,
      readPermissions: () => permissions,
      readQuestions: () => ({}),
      updatePermissions: (value: any) => {
        permissions = typeof value === 'function' ? value(permissions) : value;
      },
      updateQuestions: () => undefined,
      runPermissionReply: (id: string, run: () => Promise<void>) => {
        suppressed.add(id);
        return run().finally(() => suppressed.delete(id));
      },
      refreshMessages,
      refreshSavedPermissions: vi.fn(async () => undefined),
    };
    const commands = createInteractionCommands(input);

    const replying = commands.replyToPermission('p1', 'once');
    await Promise.resolve();
    expect(permissions.s).toEqual([]);
    expect(suppressed.has('p1')).toBe(true);

    reply.reject(new Error('reply failed'));
    await expect(replying).rejects.toThrow('reply failed');
    expect(permissions.s).toEqual([request]);
    expect(suppressed.has('p1')).toBe(false);
    expect(refreshMessages).not.toHaveBeenCalled();

  });

  it('keeps the permission removed after a successful reply', async () => {
    const request = { id: 'p1', sessionID: 's' };
    const client = {
      compatibility: {
        permission: { reply: vi.fn(() => Promise.resolve()), list: async () => ({ data: [request] }) },
        question: { list: async () => ({ data: [] }) },
      },
    } as unknown as ScopedOpencodeClient;
    let permissions: Record<string, any[]> = { s: [request] };
    const suppressed = new Set<string>();
    const refreshMessages = vi.fn(async () => []);
    const input = {
      client,
      isCurrent: () => true,
      readPermissions: () => permissions,
      readQuestions: () => ({}),
      updatePermissions: (value: any) => {
        permissions = typeof value === 'function' ? value(permissions) : value;
      },
      updateQuestions: () => undefined,
      runPermissionReply: (id: string, run: () => Promise<void>) => {
        suppressed.add(id);
        return run().finally(() => suppressed.delete(id));
      },
      refreshMessages,
      refreshSavedPermissions: vi.fn(async () => undefined),
    };
    const commands = createInteractionCommands(input);

    await expect(commands.replyToPermission('p1', 'once')).resolves.toBeUndefined();
    expect(permissions.s).toEqual([]);
    expect(suppressed.has('p1')).toBe(false);
    expect(refreshMessages).toHaveBeenCalledWith('s', true);

  });
});

describe('command agent eligibility', () => {
  it('uses the V2 session agent before the connection preference', async () => {
    const { input, session } = sessionExecutionFixture();
    const actions = createSessionExecutionActions({
      ...input,
      chatPreferences: { ...input.chatPreferences, mode: 'build' },
      availableAgents: [{ id: 'build', label: 'Build', mode: 'primary' }, { id: 'plan', label: 'Plan', mode: 'all' }],
      sessions: [{ id: 's', title: '', agent: 'plan', time: { created: 1, updated: 1 } }],
    });
    await actions.executeCommand('s', 'review', '');
    expect(session.switchAgent).toHaveBeenCalledWith({ sessionID: 's', agent: 'plan' });
  });

  it('repairs stale selections at execution and refuses an unverifiable agent', async () => {
    const { input, session } = sessionExecutionFixture();
    const selected: typeof input = { ...input, chatPreferences: { ...input.chatPreferences, mode: 'summary' },
      availableAgents: [{ id: 'build', label: 'Build', mode: 'primary' }, { id: 'plan', label: 'Plan', mode: 'all' }], currentConfig: { default_agent: 'plan' } };
    const actions = createSessionExecutionActions(selected);
    await actions.executeCommand('s', 'review', '');
    expect(session.switchAgent).toHaveBeenCalledWith({ sessionID: 's', agent: 'plan' });
    expect(session.command).toHaveBeenCalledWith({ sessionID: 's', name: 'review', text: '' });
    const unavailable = createSessionExecutionActions({ ...selected, availableAgents: [{ id: 'general', label: 'General', mode: 'subagent' }] });
    await expect(unavailable.executeCommand('s', 'review', '')).rejects.toThrow(i18n.t('chat:composer.noEligibleAgent'));
    expect(session.command).toHaveBeenCalledOnce();
  });

  it('routes built-in compact and btw before the server command', async () => {
    const { input, session } = sessionExecutionFixture();
    const actions = createSessionExecutionActions(input);

    await actions.executeCommand('s', 'compact', '');
    expect(session.compact).toHaveBeenCalledWith({ sessionID: 's' });
    expect(session.command).not.toHaveBeenCalled();

    await expect(actions.executeCommand('s', 'btw', 'why?')).resolves.toEqual({ question: 'why?', answer: 'answer' });
    expect(session.generate).toHaveBeenCalledWith({ sessionID: 's', prompt: expect.stringContaining('why?') });
    expect(session.command).not.toHaveBeenCalled();

    await expect(actions.executeCommand('s', 'btw', '')).rejects.toThrow(i18n.t('chat:composer.sideQuestionEmpty'));
    await expect(actions.executeCommand('s', 'btw', 'why?', { attachments: [{ uri: 'file:///a' }] })).rejects.toThrow(i18n.t('chat:composer.builtinAttachmentsUnsupported'));

  });
});
