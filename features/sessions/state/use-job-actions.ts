import { useMutation, useMutationState, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';

import type { QueryIdentity } from '@/shared/server-data/keys';
import { connectionQueryKey } from '@/shared/server-data/keys';
import { backgroundJobsKey } from '@/shared/server-data/job-inventory';
import { jobInventoryRevision } from '@/shared/server-data/job-revision';
import { requestStatus } from '@/shared/contracts/http-status';
import type { BackgroundJob } from '@/shared/protocol/opencode/background-work';
import { withReadSignal, type ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import { cancelBackgroundJob, listBackgroundJobs } from '@/shared/protocol/services/background-work-service';

import type { BackgroundActionError } from '../model/background-work';

const CANCEL_TIMEOUT_MS = 10_000;

type JobCancelOutcome = 'settled' | 'unconfirmed' | 'unsupported' | 'auth';
type JobCancelResult = { outcome: JobCancelOutcome; status?: BackgroundJob['status'] };

// A confirmation read is authoritative only when it succeeded. It is merged
// conservatively so a job event that arrived during the read cannot be replaced
// by an older "running" row; absence from the read still settles the operation.
function mergeInventory(current: readonly BackgroundJob[], incoming: readonly BackgroundJob[]) {
  const jobs = new Map(current.map((job) => [job.id, job]));
  for (const job of incoming) {
    const previous = jobs.get(job.id);
    if (previous && previous.status !== 'running' && job.status === 'running') continue;
    jobs.set(job.id, job);
  }
  return [...jobs.values()];
}

// Chat and Mission Control share this mutation through TanStack's mutation
// cache, keyed by the connection partition and the authoritative job ID. No
// surface keeps its own cancellation state.
export function useJobActions(input: {
  client: ScopedOpencodeClient;
  identity: QueryIdentity;
  isCurrent: () => boolean;
  jobs: readonly BackgroundJob[];
}) {
  const { client, identity, isCurrent, jobs } = input;
  const cache = useQueryClient();
  const contract = client.__opencode.contract;
  const mutationKey = useMemo(() => [...connectionQueryKey(identity, contract), 'job-cancel'] as const, [contract, identity]);
  const jobsKey = backgroundJobsKey(identity, contract);
  const mutation = useMutation<JobCancelResult, Error, { job: BackgroundJob }>({
    mutationKey,
    mutationFn: async ({ job }) => {
      if (!isCurrent()) return { outcome: 'unconfirmed' };
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), CANCEL_TIMEOUT_MS);
      const revision = jobInventoryRevision(identity);
      const confirm = async (): Promise<{ ok: boolean; jobs?: BackgroundJob[] }> => {
        if (!isCurrent()) return { ok: false };
        try {
          const next = await listBackgroundJobs(withReadSignal(client, controller.signal), controller.signal);
          if (!isCurrent()) return { ok: false };
          if (jobInventoryRevision(identity) === revision) cache.setQueryData<BackgroundJob[]>(jobsKey, next);
          else cache.setQueryData<BackgroundJob[]>(jobsKey, (current = []) => mergeInventory(current, next));
          return { ok: true, jobs: next };
        } catch {
          return { ok: false };
        }
      };
      try {
        try {
          await cancelBackgroundJob(client, job.id, controller.signal);
        } catch (error) {
          const status = requestStatus(error);
          if (status === 401 || status === 403) return { outcome: 'auth' };
          if (status === 404 || status === 405) {
            const result = await confirm();
            if (!result.ok) return { outcome: 'unconfirmed' };
            const next = result.jobs?.find((item) => item.id === job.id);
            if (next?.status === 'running') return { outcome: 'unsupported' };
            return { outcome: 'settled', ...(next ? { status: next.status } : {}) };
          }
          return { outcome: 'unconfirmed' };
        }
        const result = await confirm();
        if (!result.ok) return { outcome: 'unconfirmed' };
        const next = result.jobs?.find((item) => item.id === job.id);
        return next && next.status === 'running'
          ? { outcome: 'unconfirmed' }
          : { outcome: 'settled', ...(next ? { status: next.status } : {}) };
      } finally {
        clearTimeout(timer);
      }
    },
  });

  const states = useMutationState({
    filters: { mutationKey },
    select: (entry) => ({
      status: entry.state.status,
      variables: entry.state.variables as { job: BackgroundJob } | undefined,
      data: entry.state.data as JobCancelResult | undefined,
      submittedAt: entry.state.submittedAt,
    }),
  });
  const running = new Set(jobs.filter((job) => job.status === 'running').map((job) => job.id));
  const cancelling = new Set(states
    .filter((entry) => entry.status === 'pending' && entry.variables)
    .map((entry) => entry.variables!.job.id));
  const active = states.filter((entry) => entry.variables && running.has(entry.variables.job.id));
  const unconfirmed = new Set(active
    .filter((entry) => entry.data?.outcome === 'unconfirmed')
    .map((entry) => entry.variables!.job.id));
  const unsupported = new Set(active
    .filter((entry) => entry.data?.outcome === 'unsupported')
    .map((entry) => entry.variables!.job.id));
  const latest = [...active].sort((left, right) => right.submittedAt - left.submittedAt)[0];
  const cancelError: BackgroundActionError | undefined = latest?.data?.outcome === 'auth' ? 'auth'
    : latest?.data?.outcome === 'unsupported' ? 'unsupported'
      : latest?.data?.outcome === 'unconfirmed' || states.some((entry) => entry.status === 'error' && entry.variables && running.has(entry.variables.job.id))
        ? 'unconfirmed'
        : undefined;

  const cancel = useCallback((job: BackgroundJob) => {
    if (!isCurrent() || job.status !== 'running') return;
    // The mutation cache is the synchronous duplicate guard shared by every
    // surface; a second tap in the same frame cannot start another request.
    const pending = cache.getMutationCache().findAll({ mutationKey }).some((entry) =>
      entry.state.status === 'pending' && (entry.state.variables as { job?: { id?: string } } | undefined)?.job?.id === job.id);
    if (pending) return;
    mutation.mutate({ job });
  }, [cache, isCurrent, mutation, mutationKey]);

  return { cancelling, unconfirmed, unsupported, cancelError, cancel };
}
