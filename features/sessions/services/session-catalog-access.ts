import type { QueryClient } from '@tanstack/react-query';

import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import { viewSession } from '@/shared/protocol/services/session-service';
import type { Session, SessionStatus } from '@/shared/protocol/opencode/types';
import type { QueryIdentity } from '@/shared/server-data/keys';

import { projectSessionsKey, sessionCatalogKey, type SessionCatalogData } from './queries';

type Update<T> = T | ((current: T) => T);

export const EMPTY_SESSIONS: Session[] = [];
export const EMPTY_STATUSES: Record<string, SessionStatus> = {};

export function removeCatalogSession(cache: QueryClient, key: readonly unknown[], sessionId: string) {
  cache.setQueryData<SessionCatalogData>(key, (current) => {
    if (!current?.sessions.some(({ id }) => id === sessionId)) return current;
    const statuses = { ...current.statuses };
    delete statuses[sessionId];
    return { sessions: current.sessions.filter(({ id }) => id !== sessionId), statuses };
  });
}

export function sessionCatalogAccess(cache: QueryClient, identity: QueryIdentity, client: ScopedOpencodeClient) {
  const projectKey = projectSessionsKey(identity, client);
  const catalogKey = sessionCatalogKey(identity, client.__opencode.contract);
  return {
    projectKey,
    catalogKey,
    readSessions: () => cache.getQueryData<Session[]>(projectKey) ?? EMPTY_SESSIONS,
    readComplete: () => {
      const state = cache.getQueryState<SessionCatalogData>(catalogKey);
      return state?.status === 'success' && state.data?.complete === true;
    },
    readStatuses: () => cache.getQueryData<SessionCatalogData>(catalogKey)?.statuses ?? EMPTY_STATUSES,
    readCatalog: () => cache.getQueryData<SessionCatalogData>(catalogKey),
    removeCatalogSession: (id: string) => removeCatalogSession(cache, catalogKey, id),
    restoreCatalogSession(session: Session) {
      cache.setQueryData<SessionCatalogData>(catalogKey, (current) => current && !current.sessions.some(({ id }) => id === session.id)
        ? { ...current, sessions: [session, ...current.sessions] } : current);
    },
    setCatalogSession(session: Session) {
      cache.setQueryData<SessionCatalogData>(catalogKey, (current) => {
        if (!current) return current;
        const index = current.sessions.findIndex(({ id }) => id === session.id);
        if (index < 0) return current;
        const sessions = current.sessions.slice();
        sessions[index] = { ...sessions[index], ...session };
        return { ...current, sessions };
      });
    },
    applyServerSession(session: Session) {
      cache.setQueryData<Session[]>(projectKey, (current) => current?.map((item) => item.id === session.id ? session : item));
      cache.setQueryData<SessionCatalogData>(catalogKey, (current) => current
        ? { ...current, sessions: current.sessions.map((item) => item.id === session.id ? session : item) }
        : current);
    },
    // One owner writes and projects the receipt. The caller's live binding is
    // checked after the request so a stale project cannot patch its cache.
    async reportSessionViewed(sessionId: string, idle: number, isCurrent: () => boolean): Promise<boolean> {
      try {
        await viewSession(client, sessionId, idle);
        if (!isCurrent()) return false;
      } catch {
        return false;
      }
      // The server ignores a stale or newer idle, so never advance viewed past
      // the confirmed idle.
      const apply = (session: Session) => {
        if (session.id !== sessionId) return session;
        const viewed = Math.max(session.time.viewed ?? 0, idle);
        return viewed === session.time.viewed ? session : { ...session, time: { ...session.time, viewed } };
      };
      cache.setQueryData<Session[]>(projectKey, (current) => current?.map(apply));
      cache.setQueryData<SessionCatalogData>(catalogKey, (current) => current
        ? { ...current, sessions: current.sessions.map(apply) }
        : current);
      return true;
    },
    setSessions(value: Update<Session[]>) {
      cache.setQueryData<Session[]>(projectKey, (current = EMPTY_SESSIONS) => typeof value === 'function' ? value(current) : value);
    },
    setSessionStatuses(value: Update<Record<string, SessionStatus>>) {
      cache.setQueryData<SessionCatalogData>(catalogKey, (current) => ({
        sessions: current?.sessions ?? EMPTY_SESSIONS,
        statuses: typeof value === 'function' ? value(current?.statuses ?? EMPTY_STATUSES) : value,
        complete: current?.complete,
      }));
    },

  };
}
