import type { CommandContext } from '@/runtime/core/commands/context';
import { agentsOptions, capabilitiesOptions } from '@/features/ai/runtime';
import { forgetSessionContent } from '@/features/chat/runtime';
import type { FavoriteSession } from '@/features/sessions/index';
import { approvalsAccess, createInteractionCommands, createSessionPermissionCommands, forgetSessionCreation, pendingInteractionsKey, projectSessionsKey, resolveNewSessionConfig, savedPermissionOptions, sessionCatalogAccess, sessionCatalogOptions, sessionCreationCommands, sessionEditCommands, sessionRefreshCommands, type SessionChatConfig } from '@/features/sessions/runtime';
import type { PendingQuestionAnswer, ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import type { WorkspaceTarget } from '@/shared/contracts/workspace';
import type { QueryIdentity } from '@/shared/server-data/keys';
import { createSessionNavigationCommands } from './session-navigation';

const permissionReplyKey = (queryKey: readonly unknown[], id: string) => [...queryKey, 'permission-reply', id];

export type SessionRefreshCommands = ReturnType<typeof sessionRefreshCommands>;

export function createSessionCommands(context: CommandContext) {
  const { connections, queryClient, store, clock } = context;
  const pendingRenames = new Map<string, Promise<void>>();
  const moveAttempts = new Map<string, { destination: string; status: 'pending' | 'unresolved' }>();
  const hasLocalPrompts = (sessionIds: readonly string[]) => {
    const prompt = store.getState().prompt;
    return Object.values(prompt).some((entry) =>
      sessionIds.some((id) => (entry?.outbox?.bySession[id]?.length ?? 0) > 0));
  };
  const isPermissionReplyPending = (identity: QueryIdentity, client: ScopedOpencodeClient, id: string) =>
    queryClient.isMutating({ mutationKey: permissionReplyKey(pendingInteractionsKey(identity, client), id), exact: true }) > 0;

  function refresh(target: WorkspaceTarget, scopeKey: string, revision?: number): SessionRefreshCommands {
    function getCommands() {
      const manager = connections.get(target.connectionId);
      const access = manager?.getProjectAccess(target.projectPath);
      if (!manager || !access || (access.revision ?? 0) !== (revision ?? 0)) return undefined;
      const { identity, client } = access;
      const isCurrent = () => access.isCurrent() && Boolean(manager.realtime.getProjectSources(target.projectPath, scopeKey));
      if (!isCurrent()) return undefined;
      return sessionRefreshCommands({
        cache: queryClient, identity, client, isCurrent, clock,
        isPermissionReplyPending: (id) => isPermissionReplyPending(identity, client, id),
        readSelectedSessionId: () => store.getState().selection[scopeKey]?.currentSessionId,
        onSessionLocation(session) {
          if (!session.directory || store.getState().selection[scopeKey]?.currentSessionId !== session.id) return;
          const moved = store.getState().chat[scopeKey]?.movedSession;
          if (moved?.sessionId === session.id && moved.directory === session.directory) return;
          store.getState().setChat(scopeKey, { movedSession: { sessionId: session.id, directory: session.directory } });
        },
      });
    }
    return {
      async refreshSessions() { return getCommands()?.refreshSessions() ?? []; },
      async refreshSessionStatuses() { await getCommands()?.refreshSessionStatuses(); },
      async refreshSessionSummary(sessionId: string) { await getCommands()?.refreshSessionSummary(sessionId); },
      async refreshPendingInteractions() { await getCommands()?.refreshPendingInteractions(); },
    };
  }

  function runRename(key: string, rename: () => Promise<void>) {
    const previous = pendingRenames.get(key);
    const next = previous ? previous.then(rename, rename) : rename();
    pendingRenames.set(key, next);
    return next.finally(() => { if (pendingRenames.get(key) === next) pendingRenames.delete(key); });
  }

  function creation(target: WorkspaceTarget, scopeKey: string, revision?: number) {
    function requireCommands() {
      const manager = connections.get(target.connectionId);
      const access = manager?.getProjectAccess(target.projectPath);
      if (!access || !manager || (access.revision ?? 0) !== (revision ?? 0)) throw new Error('This server is no longer available.');
      const { identity, client } = access;
      const sources = () => manager.realtime.getProjectSources(target.projectPath, scopeKey);
      return sessionCreationCommands({
        cache: queryClient, identity, client, clock,
        isCurrent: () => access.isCurrent() && Boolean(sources()),
        inheritedConfig() {
          if (!sources()?.demanded) return {};
          const preferences = store.getState().registry.connections.find(({ id }) => id === target.connectionId)?.preferences;
          return resolveNewSessionConfig({
            sessions: queryClient.getQueryData(projectSessionsKey(identity, client)) ?? [],
            agents: queryClient.getQueryData(agentsOptions(identity, client).queryKey) ?? [],
            models: queryClient.getQueryData(capabilitiesOptions(identity, client).queryKey)?.models ?? [],
            recentModelIds: preferences?.recentModelIds,
            autoApprove: preferences?.autoApprove === true,
          });
        },
      });
    }
    return {
      async createSession(title?: string, config?: SessionChatConfig) { return requireCommands().createSession(title, config); },
      async forkSession(sessionId: string, messageId?: string) {
        const session = await requireCommands().forkSession(sessionId, messageId);
        await navigation(target, scopeKey, revision).openSession(session.id);
        return session;
      },
    };
  }

  const { navigation, cancelBootstrap } = createSessionNavigationCommands(context,
    (target, scopeKey, revision) => creation(target, scopeKey, revision).createSession());

  function editing(target: WorkspaceTarget, scopeKey: string, revision?: number) {
    function requireCommands() {
      const manager = connections.get(target.connectionId);
      const access = manager?.getProjectAccess(target.projectPath);
      const sources = manager?.realtime.getProjectSources(target.projectPath, scopeKey);
      if (!manager || !access || !sources || (access.revision ?? 0) !== (revision ?? 0)) throw new Error('This server is no longer available.');
      const { client, identity } = access;
      return sessionEditCommands({
        cache: queryClient, identity, client, catalogClient: manager.getCatalogClient(), runRename, hasLocalPrompts, moveAttempts,
        isCurrent: () => access.isCurrent() && Boolean(manager.realtime.getProjectSources(target.projectPath, scopeKey)),
        refreshSessions: sources.refreshSessions, refreshSessionDiff: sources.refreshSessionDiff, refreshMessages: sources.refreshMessages,
        refreshActiveSessions: async () => {
          const catalogClient = manager.getCatalogClient();
          if (catalogClient) await queryClient.fetchQuery({ ...sessionCatalogOptions(identity, catalogClient), staleTime: 0 });
        },
        clearSession(sessionId) {
          forgetSessionContent(queryClient, identity, client, sessionId);
          const state = store.getState();
          state.setShellValue('favoriteSessions', (items) => items.filter((item) => item.connectionScope !== identity.connectionScope || item.sessionId !== sessionId));
          if (state.selection[scopeKey]?.currentSessionId === sessionId) state.setSelection(scopeKey, { currentSessionId: undefined, explicitSessionId: undefined });
        },
        removeFavorite(sessionId) {
          const { setShellValue } = store.getState();
          const scope = identity.connectionScope;
          let removed: FavoriteSession[] = [];
          setShellValue('favoriteSessions', (items) => {
            removed = items.filter((item) => item.connectionScope === scope && item.sessionId === sessionId);
            return items.filter((item) => item.connectionScope !== scope || item.sessionId !== sessionId);
          });
          return () => setShellValue('favoriteSessions', (items) => [...items, ...removed]);
        },
      });
    }
    return {
      async deleteSession(id: string) { return requireCommands().deleteSession(id); },
      async renameSession(id: string, title: string) { return requireCommands().renameSession(id, title); },
      async setArchived(id: string, archived: boolean) { return requireCommands().setArchived(id, archived); },
      async moveSession(id: string, directory: string) { return requireCommands().moveSession(id, directory); },
      async revertSession(id: string, messageId: string) { return requireCommands().revertSession(id, messageId); },
      async unrevertSession(id: string) { return requireCommands().unrevertSession(id); },
    };
  }
  function interactions(target: WorkspaceTarget, revision?: number) {
    function readScope() {
      const manager = connections.get(target.connectionId);
      const scope = manager?.getProjectAccess(target.projectPath);
      if (!manager || !scope || (scope.revision ?? 0) !== (revision ?? 0)) return undefined;
      return { manager, scope };
    }
    function getCommands(kind: 'permission' | 'question') {
      const access = readScope();
      if (!access) throw new Error(kind === 'permission' ? 'This permission request is no longer available.' : 'This question is no longer available.');
      const { manager, scope } = access;
      const approvals = approvalsAccess(queryClient, scope.identity, scope.client);
      return createInteractionCommands({
        client: scope.client,
        isCurrent: scope.isCurrent,
        readPermissions: () => approvals.read().permissions,
        readQuestions: () => approvals.read().questions,
        updatePermissions: approvals.setPermissions,
        updateQuestions: approvals.setQuestions,
        runPermissionReply(id, run) {
          const mutationKey = permissionReplyKey(approvals.queryKey, id);
          if (queryClient.isMutating({ mutationKey, exact: true })) throw new Error('This permission request is no longer available.');
          return queryClient.getMutationCache().build(queryClient, { mutationKey, retry: false, networkMode: 'always', gcTime: 0, mutationFn: run }).execute(undefined);
        },
        refreshMessages: (sessionId, silent) => manager.realtime.getProjectSources(target.projectPath)?.refreshMessages(sessionId, silent) ?? Promise.resolve(),
        refreshSavedPermissions: async () => {
          if (manager.isDemanded()) await queryClient.fetchQuery(savedPermissionOptions(scope.identity, scope.client));
        },
      });
    }

    return {
      async replyToPermission(id: string, reply: 'once' | 'always' | 'reject') { return getCommands('permission').replyToPermission(id, reply); },
      async replyToQuestion(id: string, answers: PendingQuestionAnswer[]) { return getCommands('question').replyToQuestion(id, answers); },
      async rejectQuestion(id: string) { return getCommands('question').rejectQuestion(id); },
    };
  }

  function permissions(target: WorkspaceTarget, scopeKey: string, revision?: number) {
    function commands() {
      const manager = connections.get(target.connectionId);
      const access = manager?.getProjectAccess(target.projectPath);
      const sources = manager?.realtime.getProjectSources(target.projectPath, scopeKey);
      if (!manager || !access || !sources || (access.revision ?? 0) !== (revision ?? 0)) {
        throw new Error('This server is no longer available.');
      }
      return createSessionPermissionCommands({
        client: access.client,
        isCurrent: () => access.isCurrent() && Boolean(manager.realtime.getProjectSources(target.projectPath, scopeKey)),
        applySession: sessionCatalogAccess(queryClient, access.identity, access.client).applyServerSession,
      });
    }
    return {
      prepare(sessionID: string, action: Parameters<ReturnType<typeof createSessionPermissionCommands>['prepare']>[1]) {
        return commands().prepare(sessionID, action);
      },
      apply(prepared: Parameters<ReturnType<typeof createSessionPermissionCommands>['apply']>[0]) {
        return commands().apply(prepared);
      },
    };
  }

  return {
    navigation, cancelBootstrap,
    creation, editing, refresh,
    forgetSessionCreation: (identity: QueryIdentity, client: ScopedOpencodeClient, sessionId?: string) =>
      forgetSessionCreation(queryClient, identity, client, sessionId),
    interactions,
    permissions,
    isPermissionReplyPending,
  };
}
