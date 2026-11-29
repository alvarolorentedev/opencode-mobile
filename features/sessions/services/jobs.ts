import { queryOptions, type QueryClient } from '@tanstack/react-query';

import { withReadSignal, type ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import type { BackgroundJob } from '@/shared/protocol/opencode/background-work';
import { listBackgroundJobs } from '@/shared/protocol/services/background-work-service';
import type { QueryIdentity } from '@/shared/server-data/keys';
import { backgroundJobsKey, mergeJobInventories } from '@/shared/server-data/job-inventory';
import { jobInventoryRevision } from '@/shared/server-data/job-revision';

const JOBS_STALE_MS = 5_000;

export function backgroundJobsOptions(identity: QueryIdentity, client: ScopedOpencodeClient, cache: QueryClient) {
  const key = backgroundJobsKey(identity, client.__opencode.contract);
  return queryOptions({
    queryKey: key,
    staleTime: JOBS_STALE_MS,
    queryFn: async ({ signal }) => {
      const revision = jobInventoryRevision(identity);
      const jobs = await listBackgroundJobs(withReadSignal(client, signal));
      if (jobInventoryRevision(identity) === revision) return jobs;
      // An event arrived during this read. Merge its newer rows instead of
      // letting the older response erase them; the read still completes.
      return mergeJobInventories(cache.getQueryData<BackgroundJob[]>(key) ?? [], jobs);
    },
  });
}
