import type { QueryClient } from '@tanstack/react-query';

import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import type { QueryIdentity } from '@/shared/server-data/keys';
import type { TranscriptReadOptions } from '@/shared/contracts/transcript-read';
import {
  deleteSession as deleteRemoteSession,
  getSessionInboxItems,
  getV2SessionSummary,
  interruptSession,
  moveSession as moveRemoteSession,
  revertSession as revertRemoteSession,
  setSessionArchived,
  unrevertSession as unrevertRemoteSession,
  updateSessionTitle,
  waitForSessionIdle,
} from '@/shared/protocol/services/session-service';
import { listPendingInteractions } from '@/shared/protocol/opencode/client/interactions';

import { approvalsAccess } from './approvals';
import { forgetSessionCreation } from './session-creation';
import { sessionCatalogAccess } from './session-catalog-access';
import { archivedSessionsKey } from './queries';

type SessionEditContext = {
  cache: QueryClient;
  identity: QueryIdentity;
  client: ScopedOpencodeClient;
  isCurrent: () => boolean;
  clearSession: (sessionId: string) => void;
  removeFavorite: (sessionId: string) => () => void;
  runRename: (key: string, rename: () => Promise<void>) => Promise<void>;
  refreshSessions: () => Promise<unknown>;
  refreshSessionDiff: (sessionId: string, silent: boolean) => Promise<unknown>;
  refreshMessages: (sessionId: string, silent: boolean, options?: TranscriptReadOptions) => Promise<unknown>;
  refreshActiveSessions: () => Promise<unknown>;
  hasLocalPrompts?: (sessionIds: readonly string[]) => boolean;
  moveAttempts?: Map<string, { destination: string; status: 'pending' | 'unresolved' }>;
};

function without<T>(entries: Record<string, T>, id: string) {
  if (!(id in entries)) return entries;
  const next = { ...entries };
  delete next[id];
  return next;
}

export function sessionEditCommands({
  cache, identity, client, isCurrent, clearSession, removeFavorite, runRename, refreshSessions, refreshSessionDiff,
  refreshMessages, refreshActiveSessions, hasLocalPrompts = () => false, moveAttempts = new Map(),
}: SessionEditContext) {
  const catalog = sessionCatalogAccess(cache, identity, client);
  const approvals = approvalsAccess(cache, identity, client);
  const check = () => { if (!isCurrent()) throw new Error('This server is no longer available.'); };

  function familyIds(sessionId: string) {
    // The connection catalog carries cross-project rows that the current
    // project list may not have written yet; use both without duplicating.
    const byId = new Map(catalog.readSessions().map((session) => [session.id, session]));
    for (const session of catalog.readCatalog()?.sessions ?? []) byId.set(session.id, session);
    const sessions = [...byId.values()];
    const root = sessions.find(({ id }) => id === sessionId);
    if (!root) throw new Error('This chat is no longer available.');
    if (root.parentID) throw new Error('Only root chats can be archived or moved.');
    const ids = new Set([sessionId]);
    const frontier = [sessionId];
    while (frontier.length > 0) {
      const parents = new Set(frontier.splice(0));
      for (const session of sessions) {
        if (!session.parentID || !parents.has(session.parentID) || ids.has(session.id)) continue;
        ids.add(session.id);
        frontier.push(session.id);
      }
    }
    return { root, ids: [...ids] };
  }

  // Missing or incomplete state is never evidence that a chat is safe to
  // archive or move. A failed read blocks the action.
  async function assertQuiescent(sessionId: string) {
    if (!client.api) throw new Error('This action requires OpenCode 2.');
    const { ids } = familyIds(sessionId);
    const statuses = catalog.readStatuses();
    for (const id of ids) {
      const status = statuses[id];
      if (!status) throw new Error('Could not verify that this chat is idle. Try again.');
      if (status.type !== 'idle') throw new Error('Wait for this chat and its subagents to finish first.');
    }
    const pending = approvals.read();
    if (ids.some((id) => pending.permissions[id]?.length || pending.questions[id]?.length)) {
      throw new Error('Answer or dismiss this chat’s pending requests first.');
    }
    if (hasLocalPrompts(ids)) throw new Error('Send or cancel this chat’s queued messages first.');
    let inboxes: Awaited<ReturnType<typeof getSessionInboxItems>>[];
    try {
      inboxes = await Promise.all(ids.map((id) => getSessionInboxItems(client, id)));
    } catch {
      throw new Error('Could not verify this chat’s pending work. Try again.');
    }
    if (!isCurrent()) throw new Error('This server is no longer available.');
    if (inboxes.some((items) => items.length > 0)) throw new Error('Finish or cancel this chat’s pending work first.');
    try {
      const interactions = await listPendingInteractions(client);
      if (!isCurrent()) throw new Error('This server is no longer available.');
      if (ids.some((id) => interactions.permissions?.some((request) => request.sessionID === id)
        || interactions.questions?.some((request) => request.sessionID === id))) {
        throw new Error('Answer or dismiss this chat’s pending requests first.');
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes('pending requests')) throw error;
      throw new Error('Could not verify this chat’s pending requests. Try again.');
    }
  }

  async function deleteSession(sessionId: string) {
    check();
    // Remove the row, its status and its pin on the tap so the library does not
    // wait for the server; restore them when the delete is rejected.
    const previousSessions = catalog.readSessions();
    const previousSession = previousSessions.find(({ id }) => id === sessionId);
    const previousCatalog = catalog.readCatalog();
    const previousCatalogSession = previousCatalog?.sessions.find(({ id }) => id === sessionId);
    const previousStatus = previousCatalog?.statuses[sessionId];
    const restoreFavorite = removeFavorite(sessionId);
    catalog.setSessions((current) => current.filter(({ id }) => id !== sessionId));
    catalog.removeCatalogSession(sessionId);
    catalog.setSessionStatuses((current) => without(current, sessionId));
    try {
      await deleteRemoteSession(client, sessionId);
    } catch (error) {
      restoreFavorite();
      if (isCurrent()) {
        if (previousSession) {
          catalog.setSessions((current) => current.some(({ id }) => id === sessionId) ? current : [previousSession, ...current]);
        }
        if (previousCatalogSession) catalog.restoreCatalogSession(previousCatalogSession);
        if (previousStatus) {
          catalog.setSessionStatuses((current) => sessionId in current ? current : { ...current, [sessionId]: previousStatus });
        }
      }
      throw error;
    }
    moveAttempts.delete(`${identity.connectionScope}:${sessionId}`);
    if (!isCurrent()) return;
    clearSession(sessionId);
    approvals.setPermissions((current) => without(current, sessionId));
    approvals.setQuestions((current) => without(current, sessionId));
    forgetSessionCreation(cache, identity, client, sessionId);
    catalog.setSessions((current) => current.filter(({ id }) => id !== sessionId));
    catalog.setSessionStatuses((current) => without(current, sessionId));
    void refreshActiveSessions().catch(() => undefined);
  }

  async function renameSession(sessionId: string, title: string) {
    const nextTitle = title.trim();
    if (!nextTitle) throw new Error('Enter a session title.');
    check();
    // Serializing edits keeps a failed response from rolling back a newer
    // accepted title. Only the project's own list is echoed while it runs.
    const key = [...catalog.projectKey, 'rename', sessionId];
    await runRename(JSON.stringify(key), async () => {
      check();
      const previousTitle = catalog.readSessions().find(({ id }) => id === sessionId)?.title;
      catalog.setSessions((current) => current.map((session) => session.id === sessionId ? { ...session, title: nextTitle } : session));
      try {
        await updateSessionTitle(client, sessionId, nextTitle);
      } catch (error) {
        if (isCurrent() && previousTitle !== undefined) {
          catalog.setSessions((current) => current.map((session) => session.id === sessionId && session.title === nextTitle
            ? { ...session, title: previousTitle } : session));
        }
        throw error;
      }
    });
  }

  async function refreshAfterRevert(sessionId: string) {
    if (!isCurrent()) return;
    // The server already accepted the rewind; a stale cache read must not turn
    // that success into a failure or skip the composer restore.
    await Promise.allSettled([refreshSessions(), refreshMessages(sessionId, true, { mode: 'replace' }), refreshSessionDiff(sessionId, true)]);
  }

  async function revertSession(sessionId: string, messageId: string) {
    check();
    // Stop first, then let OpenCode finish settling before the rewind.
    await interruptSession(client, sessionId);
    check();
    await waitForSessionIdle(client, sessionId);
    check();
    await revertRemoteSession(client, sessionId, messageId);
    await refreshAfterRevert(sessionId);
  }

  async function unrevertSession(sessionId: string) {
    check();
    await unrevertRemoteSession(client, sessionId);
    await refreshAfterRevert(sessionId);
  }

  function statusOf(error: unknown) {
    const failure = error as { status?: unknown; cause?: { status?: unknown } } | undefined;
    const value = failure?.status ?? failure?.cause?.status;
    return typeof value === 'number' ? value : undefined;
  }

  async function moveSession(sessionId: string, directory: string) {
    check();
    if (!client.api) throw new Error('Moving chats requires OpenCode 2.');
    const destination = directory.trim();
    if (!destination) throw new Error('Choose a destination folder.');
    const { root } = familyIds(sessionId);
    if (root.directory === destination) throw new Error('This chat is already in that folder.');
    const attemptKey = `${identity.connectionScope}:${sessionId}`;
    const previous = moveAttempts.get(attemptKey);
    if (previous) {
      // Never authorize a repeat from UI state. Reconcile the authoritative
      // location and native inbox; a missing move item alone is not proof of
      // failure because the move may have been applied or still be queued.
      const current = await getV2SessionSummary(client, sessionId).catch(() => undefined);
      const inbox = await getSessionInboxItems(client, sessionId).catch(() => undefined);
      if (current?.directory === previous.destination) {
        moveAttempts.delete(attemptKey);
        return { session: current, confirmed: true as const };
      }
      if (!inbox) throw new Error('The previous move could not be verified. Check the chat’s folder before trying again.');
      if (inbox.some((item) => item.type === 'move')) throw new Error('A move is already queued for this chat.');
      // The original directory plus a temporarily empty inbox is not proof the
      // move failed: the server may still be processing it, or the event may
      // not have landed. Keep the unresolved guard until authoritative
      // evidence (destination reached, deletion, or a definite response) says
      // otherwise. Only an app restart or a definite failure clears it.
      throw new Error('The previous move is still unconfirmed. Check the chat’s folder before trying again.');
    }
    await assertQuiescent(sessionId);
    check();
    moveAttempts.set(attemptKey, { destination, status: 'pending' });
    try {
      const session = await moveRemoteSession(client, sessionId, destination);
      if (session.directory === destination) {
        moveAttempts.delete(attemptKey);
        return { session, confirmed: true as const };
      }
      moveAttempts.set(attemptKey, { destination, status: 'unresolved' });
      return { session, confirmed: false as const };
    } catch (error) {
      const status = statusOf(error);
      if (status !== undefined && status < 500 && status !== 408) {
        moveAttempts.delete(attemptKey);
        throw error;
      }
      const current = await getV2SessionSummary(client, sessionId).catch(() => undefined);
      if (current?.directory === destination) {
        moveAttempts.delete(attemptKey);
        return { session: current, confirmed: true as const };
      }
      moveAttempts.set(attemptKey, { destination, status: 'unresolved' });
      if (current) return { session: current, confirmed: false as const };
      throw new Error('Could not confirm the move. Check the chat’s folder before trying again.');
    }
  }

  async function setArchived(sessionId: string, archived: boolean) {
    check();
    if (archived) await assertQuiescent(sessionId);
    check();
    const previousSessions = catalog.readSessions();
    const previousSession = previousSessions.find(({ id }) => id === sessionId);
    const previousCatalog = catalog.readCatalog();
    const previousCatalogSession = previousCatalog?.sessions.find(({ id }) => id === sessionId);
    const previousStatus = previousCatalog?.statuses[sessionId];
    const optimistic = previousSession
      ? { ...previousSession, time: { ...previousSession.time, archived: archived ? Date.now() : undefined } }
      : undefined;
    if (optimistic) {
      catalog.setSessions((current) => current.map((session) => session.id === sessionId ? optimistic : session));
    }
    if (archived) {
      catalog.removeCatalogSession(sessionId);
      catalog.setSessionStatuses((current) => without(current, sessionId));
    }
    try {
      const authoritative = await setSessionArchived(client, sessionId, archived);
      if (!isCurrent()) return authoritative;
      catalog.setSessions((current) => current.some(({ id }) => id === sessionId)
        ? current.map((session) => session.id === sessionId ? { ...session, ...authoritative } : session)
        : current);
      if (archived) catalog.removeCatalogSession(sessionId);
      else {
        catalog.restoreCatalogSession(authoritative);
        catalog.setSessionStatuses((current) => current[sessionId] ? current : { ...current, [sessionId]: { type: 'idle' } });
      }
      void cache.invalidateQueries({ queryKey: archivedSessionsKey(identity, client.__opencode.contract) });
      void refreshActiveSessions().catch(() => undefined);
      return authoritative;
    } catch (error) {
      if (isCurrent()) {
        if (previousSession) {
          catalog.setSessions((current) => current.map((session) => session.id === sessionId ? previousSession : session));
        }
        if (previousCatalogSession) catalog.restoreCatalogSession(previousCatalogSession);
        if (previousStatus) catalog.setSessionStatuses((current) => sessionId in current ? current : { ...current, [sessionId]: previousStatus });
      }
      throw error;
    }
  }

  return { deleteSession, renameSession, revertSession, unrevertSession, setArchived, moveSession };
}
