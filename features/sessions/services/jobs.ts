import { queryOptions, type QueryClient } from '@tanstack/react-query';

import { withReadSignal, type ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import { listBackgroundJobs } from '@/shared/protocol/services/background-work-service';
import type { QueryIdentity } from '@/shared/server-data/keys';
import { backgroundJobsKey, beginJobInventoryRead } from '@/shared/server-data/job-inventory';

const JOBS_STALE_MS = 5_000;

export function backgroundJobsOptions(identity: QueryIdentity, client: ScopedOpencodeClient, cache: QueryClient) {
  const key = backgroundJobsKey(identity, client.__opencode.contract);
  return queryOptions({
    queryKey: key,
    staleTime: JOBS_STALE_MS,
    queryFn: async ({ signal }) => {
      const reconcile = beginJobInventoryRead(cache, identity, client.__opencode.contract);
      const jobs = await listBackgroundJobs(withReadSignal(client, signal));
      return reconcile(jobs);
    },
  });
}
