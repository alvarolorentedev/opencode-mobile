import { MutationObserver, type QueryClient } from '@tanstack/react-query';

import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import { newSessionId } from '@/shared/protocol/opencode/ids';
import type { Session } from '@/shared/protocol/opencode/types';
import { createSession as createRemoteSession, deleteSession, forkSession as forkRemoteSession } from '@/shared/protocol/services/session-service';
import type { QueryIdentity } from '@/shared/server-data/keys';

import type { SessionChatConfig } from '../model/chat-config';
import {
  isUnattendedPermissions,
  readUnattendedBaseline,
  sameSessionPermissions,
  UNATTENDED_PERMISSIONS,
  withUnattendedBaseline,
} from '../model/unattended-permissions';
import { projectSessionsKey } from './queries';
import { sessionCatalogAccess } from './session-catalog-access';

const CREATE_GRACE_MS = 10_000;
const creationKey = (identity: QueryIdentity, client: ScopedOpencodeClient) => [...projectSessionsKey(identity, client), 'creation'];
type Creation = { sessionId: string; recordedAt: number };

export function recentlyCreatedSessionIds(cache: QueryClient, identity: QueryIdentity, client: ScopedOpencodeClient, reconciled: ReadonlySet<string>, now: number) {
  const mutations = cache.getMutationCache();
  const missing = new Set<string>();
  for (const mutation of mutations.findAll({ mutationKey: creationKey(identity, client), exact: true, status: 'success' })) {
    const entry = mutation.state.data as Creation | undefined;
    if (!entry) continue;
    if (reconciled.has(entry.sessionId) || now - entry.recordedAt > CREATE_GRACE_MS) mutations.remove(mutation);
    else missing.add(entry.sessionId);
  }
  return missing;
}

export function forgetSessionCreation(cache: QueryClient, identity: QueryIdentity, client: ScopedOpencodeClient, sessionId?: string) {
  const mutations = cache.getMutationCache();
  for (const mutation of mutations.findAll({ mutationKey: creationKey(identity, client), exact: true, status: 'success' })) {
    if (!sessionId || (mutation.state.data as Creation | undefined)?.sessionId === sessionId) mutations.remove(mutation);
  }
}

export function sessionCreationCommands({ cache, identity, client, isCurrent, clock, inheritedConfig }: {
  cache: QueryClient;
  identity: QueryIdentity;
  client: ScopedOpencodeClient;
  isCurrent: () => boolean;
  clock: () => number;
  inheritedConfig: () => SessionChatConfig;
}) {
  const catalog = sessionCatalogAccess(cache, identity, client);

  async function publishCreated(work: () => Promise<Session>, scopeError: string) {
    let created: Session | undefined;
    const mutation = new MutationObserver(cache, {
      mutationKey: creationKey(identity, client),
      retry: false,
      networkMode: 'always',
      gcTime: CREATE_GRACE_MS,
      mutationFn: async () => {
        if (!isCurrent()) throw new Error(scopeError);
        created = await work();
        if (!isCurrent()) throw new Error(scopeError);
        return { sessionId: created.id, recordedAt: clock() } satisfies Creation;
      },
    });
    const unsubscribe = mutation.subscribe(() => {});
    try { await mutation.mutate(undefined); } finally { unsubscribe(); }
    if (!created || !isCurrent()) throw new Error(scopeError);
    const session = created;
    catalog.setSessions((current) => [session, ...current.filter(({ id }) => id !== session.id)]);
    catalog.restoreCatalogSession(session);
    catalog.setSessionStatuses((current) => ({ ...current, [session.id]: { type: 'idle' } }));
    return session;
  }

  return {
    createSession(title?: string, config?: SessionChatConfig) {
      const error = 'The active project changed before the session was created.';
      return publishCreated(async () => {
        const inherited = inheritedConfig();
        const previousPermissions = config?.permissions ?? inherited.permissions ?? [];
        const unattended = config?.unattended === true;
        if (unattended && (client.__opencode?.contract !== 'v2' || !client.api)) {
          throw new Error('Unattended mode requires OpenCode 2.');
        }
        const sessionId = unattended ? newSessionId() : undefined;
        const created = await createRemoteSession(client, {
          ...(sessionId ? { id: sessionId } : {}),
          ...(title?.trim() ? { title: title.trim() } : {}),
          ...inherited,
          // Explicit staged fields win; absent fields keep the inherited value.
          ...(config?.agent ? { agent: config.agent } : {}),
          ...(config?.model ? { model: config.model } : {}),
          ...(unattended
            ? {
                permissions: [...UNATTENDED_PERMISSIONS],
                metadata: withUnattendedBaseline(undefined, sessionId!, previousPermissions),
              }
            : config?.permissions ? { permissions: config.permissions } : {}),
        });
        if (!created) throw new Error('OpenCode did not return the created session.');
        if (unattended) {
          const baseline = readUnattendedBaseline(created.metadata, created.id);
          const ownsBaseline = created.id === sessionId && baseline !== undefined
            && sameSessionPermissions(baseline, previousPermissions);
          if (!ownsBaseline || !isUnattendedPermissions(created.permissions)) {
            // Remove only a session whose generated identity and stored baseline
            // prove this create call owns it; never delete a pre-existing row.
            if (ownsBaseline && isCurrent()) await deleteSession(client, created.id).catch(() => undefined);
            throw new Error('The server did not confirm the new session permissions.');
          }
        }
        if (!isCurrent()) throw new Error(error);
        return created;
      }, error);
    },
    forkSession(sessionId: string, messageId?: string) {
      return publishCreated(async () => {
        const forked = await forkRemoteSession(client, sessionId, messageId);
        if (!forked) throw new Error('OpenCode did not return the forked session.');
        return forked;
      }, 'The active project changed before the session was forked.');
    },
  };
}
