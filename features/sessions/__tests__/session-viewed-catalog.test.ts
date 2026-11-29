import { describe, expect, it, vi } from 'vitest';

import { QueryClient } from '@tanstack/react-query';

import type { Session } from '@/shared/protocol/opencode/types';

import { projectSessionsKey, sessionCatalogKey } from '../services/queries';
import { sessionCatalogAccess } from '../services/session-catalog-access';

// The access module only needs key construction; mocking the query module keeps
// this test on the pure catalog path instead of loading the transport barrel.
vi.mock('../services/queries', () => ({
  projectSessionsKey: (identity: { connectionId: string; connectionScope: string; authRevision: number }, client: { __opencode: { contract: string; directory?: string } }) =>
    ['opencode', identity.connectionId, identity.connectionScope, identity.authRevision, client.__opencode.contract, 'sessions', 'project', client.__opencode.directory ?? ''],
  sessionCatalogKey: (identity: { connectionId: string; connectionScope: string; authRevision: number }, contract: string) =>
    ['opencode', identity.connectionId, identity.connectionScope, identity.authRevision, contract, 'sessions', 'catalog'],
}));

const identity = { connectionId: 'c', connectionScope: 'scope', authRevision: 0 };
const client = { __opencode: { contract: 'v2', directory: '/repo' } } as never;
const session = (viewed?: number): Session => ({ id: 's', title: 'Chat', time: { created: 1, updated: 2, idle: 20, ...(viewed === undefined ? {} : { viewed }) } }) as Session;

describe('viewed receipt catalog update', () => {
  it('advances the viewed watermark in both catalog copies and never moves it backwards', () => {
    const cache = new QueryClient();
    cache.setQueryData(projectSessionsKey(identity, client), [session()]);
    cache.setQueryData(sessionCatalogKey(identity, 'v2'), { sessions: [session()], statuses: {} });
    const access = sessionCatalogAccess(cache, identity, client);
    access.markSessionViewed('s', 20);
    expect((cache.getQueryData(projectSessionsKey(identity, client)) as Session[])[0].time.viewed).toBe(20);
    expect(cache.getQueryData<{ sessions: Session[] }>(sessionCatalogKey(identity, 'v2'))?.sessions[0].time.viewed).toBe(20);
    access.markSessionViewed('s', 10);
    expect((cache.getQueryData(projectSessionsKey(identity, client)) as Session[])[0].time.viewed).toBe(20);
  });
});
