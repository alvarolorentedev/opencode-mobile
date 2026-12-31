import { afterEach, describe, expect, it, vi } from 'vitest';

import { QueryClient } from '@tanstack/react-query';

import type { Session } from '@/shared/protocol/opencode/types';

import { projectSessionsKey, sessionCatalogKey } from '../services/queries';
import { sessionCatalogAccess } from '../services/session-catalog-access';

const protocol = vi.hoisted(() => ({ viewSession: vi.fn() }));
vi.mock('@/shared/protocol/services/session-service', () => protocol);

// The access module only needs key construction; mocking the query module keeps
// this test on the pure catalog path instead of loading the transport barrel.
vi.mock('../services/queries', () => ({
  projectSessionsKey: (identity: { connectionId: string; connectionScope: string; authRevision: number }, client: { __opencode: { contract: string; directory?: string } }) =>
    ['opencode', identity.connectionId, identity.connectionScope, identity.authRevision, client.__opencode.contract, 'sessions', 'project', client.__opencode.directory ?? ''],
  projectSessionsCompleteKey: (identity: { connectionId: string; connectionScope: string; authRevision: number }, client: { __opencode: { contract: string; directory?: string } }) =>
    ['opencode', identity.connectionId, identity.connectionScope, identity.authRevision, client.__opencode.contract, 'sessions', 'project', client.__opencode.directory ?? '', 'complete'],
  sessionCatalogKey: (identity: { connectionId: string; connectionScope: string; authRevision: number }, contract: string) =>
    ['opencode', identity.connectionId, identity.connectionScope, identity.authRevision, contract, 'sessions', 'catalog'],
}));

const identity = { connectionId: 'c', connectionScope: 'scope', authRevision: 0 };
const client = { __opencode: { contract: 'v2', directory: '/repo' } } as never;
const session = (viewed?: number): Session => ({ id: 's', title: 'Chat', time: { created: 1, updated: 2, idle: 20, ...(viewed === undefined ? {} : { viewed }) } }) as Session;

describe('viewed receipt catalog update', () => {
  afterEach(() => protocol.viewSession.mockReset());

  it('writes one receipt, advances both catalog copies and never moves the watermark backwards', async () => {
    const cache = new QueryClient();
    cache.setQueryData(projectSessionsKey(identity, client), [session()]);
    cache.setQueryData(sessionCatalogKey(identity, 'v2'), { sessions: [session()], statuses: {} });
    const access = sessionCatalogAccess(cache, identity, client);
    protocol.viewSession.mockResolvedValue(undefined);
    await expect(access.reportSessionViewed('s', 20, () => true)).resolves.toBe(true);
    expect(protocol.viewSession).toHaveBeenCalledOnce();
    expect(protocol.viewSession).toHaveBeenCalledWith(client, 's', 20);
    expect((cache.getQueryData(projectSessionsKey(identity, client)) as Session[])[0].time.viewed).toBe(20);
    expect(cache.getQueryData<{ sessions: Session[] }>(sessionCatalogKey(identity, 'v2'))?.sessions[0].time.viewed).toBe(20);
    await access.reportSessionViewed('s', 10, () => true);
    expect((cache.getQueryData(projectSessionsKey(identity, client)) as Session[])[0].time.viewed).toBe(20);
  });

  it('does not patch either catalog after a stale or failed receipt', async () => {
    const cache = new QueryClient();
    const projectKey = projectSessionsKey(identity, client);
    const catalogKey = sessionCatalogKey(identity, 'v2');
    cache.setQueryData(projectKey, [session()]);
    cache.setQueryData(catalogKey, { sessions: [session()], statuses: {} });
    const access = sessionCatalogAccess(cache, identity, client);
    const pending = Promise.withResolvers<void>();
    protocol.viewSession.mockReturnValueOnce(pending.promise);
    const stale = access.reportSessionViewed('s', 20, () => false);
    pending.resolve();
    await expect(stale).resolves.toBe(false);
    protocol.viewSession.mockRejectedValueOnce(new Error('offline'));
    await expect(access.reportSessionViewed('s', 20, () => true)).resolves.toBe(false);
    expect((cache.getQueryData(projectKey) as Session[])[0].time.viewed).toBeUndefined();
    expect(cache.getQueryData<{ sessions: Session[] }>(catalogKey)?.sessions[0].time.viewed).toBeUndefined();
  });
});
