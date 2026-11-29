import type { BackgroundJob } from '@/shared/protocol/opencode/background-work';

import { connectionQueryKey, type QueryIdentity } from './keys';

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
