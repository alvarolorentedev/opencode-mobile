import { queryOptions } from '@tanstack/react-query';

import { withReadSignal, type ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import { listBackgroundJobs } from '@/shared/protocol/services/background-work-service';
import type { QueryIdentity } from '@/shared/server-data/keys';
import { backgroundJobsKey } from '@/shared/server-data/job-inventory';

const JOBS_STALE_MS = 5_000;

export function backgroundJobsOptions(identity: QueryIdentity, client: ScopedOpencodeClient) {
  return queryOptions({
    queryKey: backgroundJobsKey(identity, client.__opencode.contract),
    staleTime: JOBS_STALE_MS,
    queryFn: ({ signal }) => listBackgroundJobs(withReadSignal(client, signal)),
  });
}
