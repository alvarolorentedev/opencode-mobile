import type { QueryClient } from '@tanstack/react-query';
import type { BackgroundJob } from '@/shared/protocol/opencode/background-work';

import { connectionQueryKey, type QueryIdentity } from './keys';

// An inventory request can overlap a native job event. This revision is only a
// race detector; the connection-owned Query cache remains the source of truth.
const revisions = new Map<string, number>();
const revisionKey = (identity: QueryIdentity) => `${identity.connectionId}\u0000${identity.connectionScope}\u0000${identity.authRevision}`;

export function bumpJobInventoryRevision(identity: QueryIdentity) {
  const key = revisionKey(identity);
  revisions.set(key, (revisions.get(key) ?? 0) + 1);
}

// The inventory is server-wide, not project-scoped, so one connection cache
// entry is shared by Mission Control and every open chat.
export function backgroundJobsKey(identity: QueryIdentity, contract: string) {
  return [...connectionQueryKey(identity, contract), 'server', 'jobs'] as const;
}

// A read can overlap a native job event. Keep rows the event added and never
// regress a terminal row to running; the next read without concurrent events
// replaces the cache with the server's exact list.
export function mergeJobInventories(current: readonly BackgroundJob[], incoming: readonly BackgroundJob[]): BackgroundJob[] {
  if (!current.length) return [...incoming];
  const jobs = new Map(current.map((job) => [job.id, job]));
  for (const job of incoming) {
    const previous = jobs.get(job.id);
    if (previous && previous.status !== 'running' && job.status === 'running') continue;
    jobs.set(job.id, job);
  }
  return [...jobs.values()];
}

/** Capture one event boundary and reconcile its read against the exact Query entry. */
export function beginJobInventoryRead(cache: QueryClient, identity: QueryIdentity, contract: string) {
  const identityKey = revisionKey(identity);
  const revision = revisions.get(identityKey) ?? 0;
  const key = backgroundJobsKey(identity, contract);
  return (snapshot: BackgroundJob[]) => (revisions.get(identityKey) ?? 0) === revision
    ? snapshot
    : mergeJobInventories(cache.getQueryData<BackgroundJob[]>(key) ?? [], snapshot);
}
