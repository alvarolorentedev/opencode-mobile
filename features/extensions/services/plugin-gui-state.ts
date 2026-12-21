import type { PluginGuiHostScope, PluginGuiHostState, PluginGuiRoute, PluginGuiServerView, PluginGuiSessionView } from '@/features/extensions/model/plugin-gui-host';
import type { AppCore } from '@/runtime/core';
import type { Session, SessionStatus } from '@/shared/protocol/opencode/types';

function serverState(core: AppCore, connectionId: string, enabled: boolean): PluginGuiServerView['state'] {
  if (!enabled) return 'stopped';
  const lifecycle = core.connections.getLifecycle(connectionId);
  const status = lifecycle?.connection.status;
  if (status === 'connected') return 'ready';
  if (status === 'connecting') return 'starting';
  if (status === 'error') return lifecycle.connection.kind === 'auth' || lifecycle.connection.kind === 'entitlement' ? 'auth' : 'failed';
  return 'stopped';
}

export function readPluginGuiHostState(
  core: AppCore,
  scope: PluginGuiHostScope,
  extras?: { route?: PluginGuiRoute; visible?: boolean; locale?: string },
): PluginGuiHostState {
  const app = core.store.getState();
  const records = app.registry.connections.filter((entry) => scope.half === 'app' ? entry.id === scope.connectionId : true);
  const activeId = scope.half === 'app' ? scope.connectionId : scope.serverKey;
  const servers: PluginGuiServerView[] = records.map((entry) => {
    const lifecycle = core.connections.getLifecycle(entry.id);
    const state = serverState(core, entry.id, entry.enabled);
    const version = lifecycle && 'version' in lifecycle.connection ? (lifecycle.connection as { version?: string }).version : undefined;
    return {
      key: entry.id,
      id: entry.id,
      name: entry.name,
      url: entry.settings.serverUrl,
      builtin: false,
      state,
      isLocal: false,
      current: entry.id === activeId,
      ...(version ? { version } : {}),
    };
  });
  const sessions: PluginGuiSessionView[] = [];
  for (const entry of records) {
    const catalog = app.catalogs[entry.id]?.catalog;
    const list = catalog?.sessions ?? [];
    const statuses = catalog?.statuses ?? {};
    for (const session of list) sessions.push(toSessionView(session, entry.id, statuses[session.id]));
  }
  if (sessions.length === 0) {
    const cached = readCachedSessions(core, records.map((entry) => entry.id));
    sessions.push(...cached);
  }
  const routed = scope.half === 'app' || !scope.session?.id
    ? null
    : sessions.find((session) => session.id === scope.session!.id && session.serverId === scope.connectionId)
      ?? {
        id: scope.session.id,
        serverId: scope.connectionId,
        directory: scope.session.directory,
        title: scope.session.title ?? '',
        busy: false,
        version: 0,
        updated: 0,
      };
  const owning = records.find((entry) => entry.id === activeId) ?? app.registry.connections.find((entry) => entry.id === activeId);
  const connected = Boolean(owning?.enabled && serverState(core, activeId, owning.enabled) === 'ready');
  // The owning connection's project context, never another server's active
  // chat directory. Explicit plugin directories still win in server requests.
  const focusedDirectory = app.registry.focus?.connectionId === activeId ? app.registry.focus.projectPath : undefined;
  const contextDirectory = scope.directory ?? focusedDirectory ?? (owning?.settings.directory.trim() || undefined);
  const baseRoute = extras?.route ?? (scope.half === 'app'
    ? { kind: 'home', server: activeId, ...(contextDirectory ? { directory: contextDirectory } : {}) }
    : scope.session?.id
      ? { kind: 'session', server: activeId, sessionId: scope.session.id, directory: scope.session.directory }
      : { kind: 'home', server: activeId, ...(contextDirectory ? { directory: contextDirectory } : {}) });
  const route = {
    ...baseRoute,
    ...(baseRoute.server ? {} : { server: activeId }),
    ...(baseRoute.directory || !contextDirectory ? {} : { directory: contextDirectory }),
  };
  return {
    servers,
    // Never fall back to another server: identity stays with the owning
    // connection even while its registry entry is unavailable.
    current: activeId,
    sessions,
    routed,
    route,
    connected,
    visible: extras?.visible ?? true,
    locale: extras?.locale ?? scope.locale,
  };
}

function toSessionView(session: Session, serverId: string, status?: SessionStatus): PluginGuiSessionView {
  return {
    id: session.id,
    serverId,
    directory: session.directory ?? '',
    title: session.title,
    ...(session.parentID ? { parentId: session.parentID } : {}),
    ...(session.projectID ? { projectId: session.projectID } : {}),
    ...(session.agent ? { agent: session.agent } : {}),
    busy: Boolean(status && status.type !== 'idle'),
    ...(status ? { status: status.type } : {}),
    version: Math.max(session.time.updated, session.time.created),
    updated: session.time.updated,
    created: session.time.created,
  };
}

function readCachedSessions(core: AppCore, connectionIds: string[]): PluginGuiSessionView[] {
  const output: PluginGuiSessionView[] = [];
  const allowed = new Set(connectionIds);
  for (const query of core.queryClient.getQueryCache().getAll()) {
    const key = query.queryKey;
    if (key[0] !== 'opencode' || typeof key[1] !== 'string' || !allowed.has(key[1])) continue;
    if (key[5] !== 'sessions' || key[6] !== 'catalog') continue;
    const data = query.state.data as { sessions?: Session[]; statuses?: Record<string, SessionStatus> } | undefined;
    if (!data?.sessions) continue;
    for (const session of data.sessions) output.push(toSessionView(session, key[1], data.statuses?.[session.id]));
  }
  return output;
}
