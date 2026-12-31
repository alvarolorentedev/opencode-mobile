import { queryOptions } from '@tanstack/react-query';

import { listSavedPermissionRules, withReadSignal, type ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import { listArchivedSessions, listSessions } from '@/shared/protocol/services/session-service';
import { connectionQueryKey, projectQueryKey, type QueryIdentity } from '@/shared/server-data/keys';

export type SessionCatalogData = {
  sessions: import('@/shared/protocol/opencode/types').Session[];
  statuses: Record<string, import('@/shared/protocol/opencode/types').SessionStatus>;
  complete?: boolean;
};

// The display list for one project. It is refreshed by the existing project
// activation path, so the query only carries data while that path writes it.
export function projectSessionsKey(identity: QueryIdentity, client: ScopedOpencodeClient) {
  return [...connectionQueryKey(identity, client.__opencode.contract), 'sessions', 'project', client.__opencode.directory ?? ''] as const;
}

// Completeness is separate from the displayed rows: an empty or partial page
// is not evidence that a remembered chat or project is gone.
export function projectSessionsCompleteKey(identity: QueryIdentity, client: ScopedOpencodeClient) {
  return [...projectSessionsKey(identity, client), 'complete'] as const;
}

export function projectSessionsOptions(identity: QueryIdentity, client: ScopedOpencodeClient) {
  return queryOptions({
    queryKey: projectSessionsKey(identity, client),
    queryFn: ({ signal }) => listSessions(withReadSignal(client, signal)).then((result) => result.sessions),
    enabled: false,
  });
}

// One connection-wide snapshot: every session plus its status. The status map
// is the single authority for session status; project lists never carry their
// own copy.
export function sessionCatalogKey(identity: QueryIdentity, contract: string) {
  return [...connectionQueryKey(identity, contract), 'sessions', 'catalog'] as const;
}

export function sessionCatalogOptions(identity: QueryIdentity, client: ScopedOpencodeClient) {
  return queryOptions({
    queryKey: sessionCatalogKey(identity, client.__opencode.contract),
    queryFn: ({ signal }) => listSessions(withReadSignal(client, signal)),
  });
}

export function archivedSessionsKey(identity: QueryIdentity, contract: string) {
  return [...connectionQueryKey(identity, contract), 'sessions', 'archived'] as const;
}

// Demand-driven: the archived view enables this query. It must never join the
// startup or ordinary polling path.
export function archivedSessionsOptions(identity: QueryIdentity, client: ScopedOpencodeClient) {
  return queryOptions({
    queryKey: archivedSessionsKey(identity, client.__opencode.contract),
    queryFn: ({ signal }) => listArchivedSessions(withReadSignal(client, signal)),
    enabled: false,
    staleTime: 0,
  });
}

export type PendingInteractionsData = {
  permissions: Record<string, import('@/shared/protocol/opencode/client').PendingPermissionRequest[]>;
  questions: Record<string, import('@/shared/protocol/opencode/client').PendingQuestionRequest[]>;
};

// Pending approvals are project-scoped server data. The refresh path writes
// this key; the runtime only selects from it.
export function pendingInteractionsKey(identity: QueryIdentity, client: ScopedOpencodeClient) {
  return projectQueryKey(identity, client, 'pending-interactions');
}

export function savedPermissionOptions(identity: QueryIdentity, client: ScopedOpencodeClient) {
  return queryOptions({
    queryKey: [...connectionQueryKey(identity, client.__opencode.contract), 'server', 'saved-permissions'],
    staleTime: 0,
    queryFn: ({ signal }) => listSavedPermissionRules(withReadSignal(client, signal)),
  });
}
