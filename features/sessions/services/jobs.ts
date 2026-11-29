import { queryOptions } from '@tanstack/react-query';

import { withReadSignal, type ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import { listBackgroundJobs } from '@/shared/protocol/services/background-work-service';
import { connectionQueryKey, type QueryIdentity } from '@/shared/server-data/keys';

const JOBS_STALE_MS = 5_000;

// The inventory is server-wide, not project-scoped, so one connection cache
// entry is shared by Mission Control and every open chat.
function backgroundJobsKey(identity: QueryIdentity, contract: string) {
  return [...connectionQueryKey(identity, contract), 'server', 'jobs'] as const;
}

export function backgroundJobsOptions(identity: QueryIdentity, client: ScopedOpencodeClient) {
  return queryOptions({
    queryKey: backgroundJobsKey(identity, client.__opencode.contract),
    staleTime: JOBS_STALE_MS,
    queryFn: ({ signal }) => listBackgroundJobs(withReadSignal(client, signal)),
  });
}
