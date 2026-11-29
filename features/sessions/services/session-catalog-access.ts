import type { QueryClient } from '@tanstack/react-query';

import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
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
