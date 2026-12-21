import type { Session, SessionStatus } from '@/shared/protocol/opencode/types';
import type { ConnectionRecord, WorkspaceCatalog, WorkspaceTarget } from '@/shared/contracts/workspace';
import { sessionKey, workspaceKey } from '@/shared/contracts/workspace';
import { getConnectionScope } from '@/shared/contracts/connection-scope';
import { compareStrings } from '@/shared/utilities/compare-labels';
import type { FavoriteSession } from './types';
import { sessionUnreadAt } from './session-utils';

type ConnectionStates = ReadonlyMap<string, { connection: { status: string }; contract?: 'v1' | 'v2' }>;
export type ProjectSessions = {
  connectionId: string;
  projectPath?: string;
  currentSessionId?: string;
  sessions: readonly Session[];
  previews?: Record<string, string>;
};

export type LibrarySession = WorkspaceTarget & {
  sessionId: string; session: Session; status: SessionStatus; serverName: string; preview?: string;
  current: boolean; favorite: boolean; unread: boolean;
  // V2-only session lifecycle actions hang off this contract gate.
  contract: 'v1' | 'v2';
  archived: boolean;
};

type LibrarySessionFilters = {
  showArchived: boolean;
  hideSubagentChats: boolean;
  connectionId?: string;
  projectKey?: string;
  query?: string;
};

function sortLibrarySessions(rows: LibrarySession[]) {
  return rows.sort((a, b) => Number(b.current) - Number(a.current)
    || Number(b.favorite) - Number(a.favorite)
    || Number(b.status.type !== 'idle') - Number(a.status.type !== 'idle')
    || (b.archived ? b.session.time.archived ?? b.session.time.updated : b.session.time.updated)
      - (a.archived ? a.session.time.archived ?? a.session.time.updated : a.session.time.updated)
    || compareStrings(sessionKey(a), sessionKey(b)));
}

export function selectLibrarySessions(active: readonly LibrarySession[], archived: readonly LibrarySession[], filters: LibrarySessionFilters) {
  const needle = filters.query?.trim().toLowerCase() ?? '';
  const source = filters.showArchived ? [...active, ...archived] : active;
  return sortLibrarySessions(source.filter((row) => (!filters.connectionId || row.connectionId === filters.connectionId)
    && (!filters.projectKey || workspaceKey(row) === filters.projectKey)
    && (!filters.hideSubagentChats || !row.session.parentID)
    && `${row.session.title} ${row.preview ?? ''} ${row.serverName} ${row.projectPath}`.toLowerCase().includes(needle)));
}

export function connectedConnections(connections: ConnectionRecord[], lifecycles: ConnectionStates) {
  return connections.filter((entry) => entry.enabled && lifecycles.get(entry.id)?.connection.status === 'connected');
}

function serverLabels(connections: ConnectionRecord[], lifecycles: ConnectionStates) {
  const servers = connectedConnections(connections, lifecycles);
  const nameCounts = new Map<string, number>();
  for (const entry of servers) nameCounts.set(entry.name, (nameCounts.get(entry.name) ?? 0) + 1);
  return servers.map((entry) => ({
    entry,
    label: (nameCounts.get(entry.name) ?? 0) > 1
      ? `${entry.name} · ${new URL(entry.settings.serverUrl).host}`
      : entry.name,
  }));
}
export function librarySessions(connections: ConnectionRecord[], projectSessions: readonly ProjectSessions[], lifecycles: ConnectionStates,
  catalogs: Record<string, Pick<WorkspaceCatalog, 'sessions' | 'statuses' | 'complete'>>,
  favoriteSessions: readonly FavoriteSession[], focus?: WorkspaceTarget) {
  const rows = new Map<string, LibrarySession>();
  const projectsByConnection = new Map<string, ProjectSessions[]>();
  for (const project of projectSessions) {
    const { connectionId } = project;
    const list = projectsByConnection.get(connectionId);
    if (list) list.push(project);
    else projectsByConnection.set(connectionId, [project]);
  }
  for (const { entry, label } of serverLabels(connections, lifecycles)) {
    const projects = projectsByConnection.get(entry.id) ?? [];
    if (projects.length === 0) continue;
    const contract = lifecycles.get(entry.id)?.contract ?? 'v2';
    const scope = getConnectionScope(entry.settings);
    const localByProject = new Map<string, ProjectSessions>();
    const liveSessionsByProject = new Map<string, Map<string, Session>>();
    const catalog = catalogs[entry.id];
    const catalogSessions = catalog?.sessions ?? [];
    // One row per stable session ID. The connection catalog is authoritative;
    // a project list only replaces it when it observed a newer update, so a
    // stale source/destination list cannot resurrect a moved duplicate.
    const chosen = new Map<string, Session>();
    const consider = (session: Session, fallbackDirectory?: string) => {
      const directory = session.directory ?? fallbackDirectory;
      if (!directory) return;
      const candidate = session.directory ? session : { ...session, directory };
      const previous = chosen.get(session.id);
      if (!previous || candidate.time.updated > previous.time.updated) chosen.set(session.id, candidate);
    };
    for (const session of catalogSessions) consider(session);
    for (const project of projects) for (const session of project.sessions) consider(session, project.projectPath);
    const catalogByIdAndDirectory = new Map<string, Session>();
    for (const session of catalogSessions) {
      if (!session.directory) continue;
      catalogByIdAndDirectory.set(`${session.id}\u0000${session.directory}`, session);
    }
    for (const project of projects) {
      const { sessions, projectPath } = project;
      if (projectPath && !localByProject.has(projectPath)) {
        localByProject.set(projectPath, project);
        const liveById = new Map<string, Session>();
        for (const session of sessions) {
          if (!liveById.has(session.id)) liveById.set(session.id, session);
        }
        liveSessionsByProject.set(projectPath, liveById);
      }
    }
    const favorites = favoriteSessions.filter((favorite) => favorite.connectionScope === scope);
    const favoriteKeys = new Set(favorites.map((favorite) => `${favorite.projectPath}\u0000${favorite.sessionId}`));
    for (const session of chosen.values()) {
      const projectPath = session.directory;
      if (!projectPath || session.time.archived) continue;
      const target = { connectionId: entry.id, projectPath, sessionId: session.id };
      const key = sessionKey(target);
      const local = localByProject.get(projectPath);
      const status = catalog?.statuses[session.id] ?? { type: 'idle' };
      const current = focus?.connectionId === entry.id && (!focus.projectPath || focus.projectPath === projectPath) && local?.currentSessionId === session.id;
      const resolved = liveSessionsByProject.get(projectPath)?.get(session.id) ?? session;
      rows.set(key, {
        ...target,
        session: resolved,
        serverName: label,
        status,
        preview: local?.previews?.[session.id],
        current,
        favorite: favoriteKeys.has(`${projectPath}\u0000${session.id}`),
        unread: !current && status.type === 'idle' && sessionUnreadAt(resolved) !== undefined,
        contract,
        archived: false,
      });
    }
    for (const favorite of favorites) {
      // Once the active catalog has finished every page, absence is evidence
      // that the favorite is archived, deleted or otherwise unavailable. Keep
      // the fallback only while completeness is unknown; otherwise archived
      // favorites would reappear as active rows.
      if (catalog?.complete) continue;
      const target = { connectionId: entry.id, projectPath: favorite.projectPath, sessionId: favorite.sessionId };
      const key = sessionKey(target);
      const known = catalogByIdAndDirectory.get(`${favorite.sessionId}\u0000${favorite.projectPath}`);
      if (rows.has(key) || known?.time.archived) continue;
      rows.set(key, {
        ...target,
        session: {
          id: favorite.sessionId,
          title: favorite.title ?? '',
          directory: favorite.projectPath,
          time: { created: favorite.favoritedAt, updated: favorite.favoritedAt },
        },
        serverName: label,
        status: { type: 'idle' },
        current: false,
        favorite: true,
        unread: false,
        contract,
        archived: false,
      });
    }
  }
  return sortLibrarySessions([...rows.values()]);
}

// Root archived chats for the on-demand archived view. Uses the archived
// catalog passed in by the demand-driven query, never the active catalog.
export function archivedLibrarySessions(
  connections: ConnectionRecord[],
  catalogs: Record<string, Pick<WorkspaceCatalog, 'sessions' | 'statuses'>>,
  lifecycles: ConnectionStates,
  favoriteSessions: readonly FavoriteSession[],
) {
  const rows: LibrarySession[] = [];
  for (const { entry, label } of serverLabels(connections, lifecycles)) {
    const catalog = catalogs[entry.id];
    if (!catalog) continue;
    const contract = lifecycles.get(entry.id)?.contract ?? 'v2';
    const scope = getConnectionScope(entry.settings);
    const favorites = new Set(favoriteSessions
      .filter((favorite) => favorite.connectionScope === scope)
      .map((favorite) => favorite.sessionId));
    for (const session of catalog.sessions) {
      if (!session.directory || !session.time.archived) continue;
      rows.push({
        connectionId: entry.id,
        projectPath: session.directory,
        sessionId: session.id,
        session,
        status: catalog.statuses[session.id] ?? { type: 'idle' },
        serverName: label,
        current: false,
        favorite: favorites.has(session.id),
        unread: false,
        contract,
        archived: true,
      });
    }
  }
  return sortLibrarySessions(rows);
}
