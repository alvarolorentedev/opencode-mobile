import type { QueryClient } from '@tanstack/react-query';

import { isV2Client } from '@/shared/protocol/opencode/contracts/contract';
import { listPendingInteractions } from '@/shared/protocol/opencode/client/interactions';
import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import type { SessionStatus } from '@/shared/protocol/opencode/types';
import { getActiveSessionStatuses, getV2SessionSummary, listSessions } from '@/shared/protocol/services/session-service';
import type { QueryIdentity } from '@/shared/server-data/keys';
import { projectSessionsCompleteKey } from './queries';

import { areSessionListsEqual, areSessionStatusMapsEqual, groupPendingRequestsBySession, mergeSessionStatuses } from '../model/session-utils';
import { approvalsAccess } from './approvals';
import { recentlyCreatedSessionIds } from './session-creation';
import { sessionCatalogAccess } from './session-catalog-access';

export function sessionRefreshCommands({ cache, identity, client, isCurrent, clock, isPermissionReplyPending, readSelectedSessionId, onSessionLocation }: {
  cache: QueryClient;
  identity: QueryIdentity;
  client: ScopedOpencodeClient;
  isCurrent: () => boolean;
  clock: () => number;
  isPermissionReplyPending: (id: string) => boolean;
  readSelectedSessionId?: () => string | undefined;
  /** Reported when an authoritative summary places the session elsewhere. */
  onSessionLocation?: (session: { id: string; directory?: string }) => void;
}) {
  const catalog = sessionCatalogAccess(cache, identity, client);
  const approvals = approvalsAccess(cache, identity, client);

  async function refreshSessions() {
    if (!client.__opencode.directory) {
      catalog.setSessions([]);
      catalog.setSessionStatuses({});
      cache.setQueryData(projectSessionsCompleteKey(identity, client), true);
      return [];
    }
    const result = await listSessions(client);
    if (!isCurrent()) return result.sessions;
    cache.setQueryData(projectSessionsCompleteKey(identity, client), result.complete);

    const now = clock();
    const seen = new Set(result.sessions.map(({ id }) => id));
    const recent = recentlyCreatedSessionIds(cache, identity, client, seen, now);
    const previous = catalog.readSessions();
    const selected = readSelectedSessionId?.();
    const statuses = catalog.readStatuses();
    const approvals = approvalsAccess(cache, identity, client).read();
    // A complete active list proves that a previously known, absent session is
    // no longer active (archived, deleted, moved or unavailable). Retain the
    // row only while it still needs supervision or is the open chat, and keep
    // its summary exactly as last observed: absence is not archive metadata.
    const retainedUnresolved = result.complete
      ? previous.filter(({ id }) => !seen.has(id) && (id === selected
        || statuses[id]?.type !== 'idle'
        || Boolean(approvals.permissions[id]?.length)
        || Boolean(approvals.questions[id]?.length)))
      : [];
    const retained = [
      ...(recent.size ? previous.filter(({ id }) => recent.has(id) && !seen.has(id)) : []),
      ...retainedUnresolved,
    ];
    const merged = new Map(retained.map((session) => [session.id, session]));
    const sessions = [...merged.values(), ...result.sessions];
    catalog.setSessions((current) => areSessionListsEqual(current, sessions) ? current : sessions);
    catalog.setSessionStatuses((current) => {
      const next = mergeSessionStatuses(current, result.statuses, now);
      for (const { id } of retained) {
        if (!next[id]) next[id] = current[id] ?? { type: 'idle' };
      }
      return areSessionStatusMapsEqual(current, next) ? current : next;
    });
    return sessions;
  }

  async function refreshSessionStatuses() {
    const active = await getActiveSessionStatuses(client).catch(() => undefined);
    if (!isCurrent()) return;
    if (!active) {
      await refreshSessions();
      return;
    }
    catalog.setSessionStatuses((current) => {
      const fetched: Record<string, SessionStatus> = {};
      for (const id of Object.keys(current)) fetched[id] = { type: id in active ? 'busy' : 'idle' };
      for (const id of Object.keys(active)) fetched[id] = { type: 'busy' };
      const next = mergeSessionStatuses(current, fetched, clock());
      return areSessionStatusMapsEqual(current, next) ? current : next;
    });
  }

  // Opening a chat reads only that session's summary. A full project list read
  // can page through every session just to refresh one row.
  async function refreshSessionSummary(sessionId: string) {
    if (!isV2Client(client)) return;
    const session = await getV2SessionSummary(client, sessionId);
    if (!isCurrent()) return;
    if (session.directory && session.directory !== client.__opencode.directory) {
      onSessionLocation?.(session);
    }
    catalog.setSessions((current) => {
      const index = current.findIndex(({ id }) => id === session.id);
      if (index < 0) {
        // Opening an archived chat needs a display summary in the project list
        // so the header and archived notice can render. The active library
        // filters it and the connection catalog stays active-only.
        return session.directory && session.directory === client.__opencode.directory
          ? [session, ...current]
          : current;
      }
      const next = current.slice();
      next[index] = { ...next[index], ...session };
      return next;
    });
    catalog.setCatalogSession(session);
  }

  async function refreshPendingInteractions() {
    const { permissions, questions } = await listPendingInteractions(client);
    if (!isCurrent()) return;
    const visible = <T extends { id: string }>(requests: T[]) => requests.filter(({ id }) => !isPermissionReplyPending(id));
    if (permissions) approvals.setPermissions(groupPendingRequestsBySession(visible(permissions)));
    if (questions) approvals.setQuestions(groupPendingRequestsBySession(visible(questions)));
  }

  return { refreshSessions, refreshSessionStatuses, refreshSessionSummary, refreshPendingInteractions };
}
