import { useCallback, useEffect, useRef, useState } from 'react';

import type { BackgroundJob } from '@/shared/protocol/opencode/background-work';
import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import { requestStatus as getRequestStatus } from '@/shared/contracts/http-status';
import { cancelBackgroundJob } from '@/shared/protocol/services/background-work-service';

import type { BackgroundActionError } from '../model/background-work';

const CANCEL_SETTLE_MS = 10_000;

// Shared by the chat and Mission Control. Pending state ends only on an
// authoritative status (completed, failed, cancelled or absent); a timeout is
// shown as unconfirmed, never as a completed cancellation.
export function useJobActions(input: {
  client: ScopedOpencodeClient;
  isCurrent: () => boolean;
  jobs: readonly BackgroundJob[];
  refetch: () => Promise<{ data?: BackgroundJob[] } | undefined>;
}) {
  const { client, isCurrent, jobs, refetch } = input;
  const [cancelling, setCancelling] = useState<ReadonlySet<string>>(() => new Set());
  const [unconfirmed, setUnconfirmed] = useState<ReadonlySet<string>>(() => new Set());
  const [cancelError, setCancelError] = useState<BackgroundActionError>();
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const stopTimer = useCallback((id: string) => {
    const timer = timers.current.get(id);
    if (timer) clearTimeout(timer);
    timers.current.delete(id);
  }, []);

  const settle = useCallback((id: string) => {
    stopTimer(id);
    setCancelling((current) => {
      if (!current.has(id)) return current;
      const next = new Set(current);
      next.delete(id);
      return next;
    });
    setUnconfirmed((current) => {
      if (!current.has(id)) return current;
      const next = new Set(current);
      next.delete(id);
      return next;
    });
  }, [stopTimer]);

  useEffect(() => {
    if (!cancelling.size) return;
    const running = new Set(jobs.filter((job) => job.status === 'running').map((job) => job.id));
    const settled = [...cancelling].filter((id) => !running.has(id));
    if (settled.length) settled.forEach(settle);
  }, [cancelling, jobs, settle]);

  useEffect(() => () => {
    timers.current.forEach((timer) => clearTimeout(timer));
    timers.current.clear();
  }, []);

  const cancel = useCallback(async (job: BackgroundJob) => {
    if (cancelling.has(job.id) || job.status !== 'running') return;
    setCancelError(undefined);
    setUnconfirmed((current) => {
      if (!current.has(job.id)) return current;
      const next = new Set(current);
      next.delete(job.id);
      return next;
    });
    setCancelling((current) => new Set(current).add(job.id));
    timers.current.set(job.id, setTimeout(() => {
      timers.current.delete(job.id);
      setCancelling((current) => {
        const next = new Set(current);
        next.delete(job.id);
        return next;
      });
      setUnconfirmed((current) => new Set(current).add(job.id));
      setCancelError('unconfirmed');
    }, CANCEL_SETTLE_MS));
    try {
      await cancelBackgroundJob(client, job.id);
      if (!isCurrent()) return;
      const result = await refetch();
      if (!isCurrent()) return;
      const next = result?.data?.find((item) => item.id === job.id);
      settle(job.id);
      if (!next || next.status !== 'running') return;
      // Accepted but still authoritative-running: not a confirmed cancellation.
      setUnconfirmed((current) => new Set(current).add(job.id));
      setCancelError('unconfirmed');
    } catch (error) {
      if (!isCurrent()) return;
      settle(job.id);
      const status = getRequestStatus(error);
      if (status === 401 || status === 403) setCancelError('auth');
      else if (status === 404 || status === 405) {
        const result = await refetch().catch(() => undefined);
        if (!isCurrent()) return;
        const next = result?.data?.find((item) => item.id === job.id);
        // A missing route and a missing job both answer 404. If the job is
        // still authoritatively running, the operation itself is unsupported;
        // only a gone or settled job may count as success.
        if (next?.status === 'running') setCancelError('unsupported');
        else if (result?.data) settle(job.id);
        else setCancelError('unconfirmed');
      } else setCancelError('unconfirmed');
    }
  }, [cancelling, client, isCurrent, refetch, settle]);

  return { cancelling, unconfirmed, cancelError, cancel, settle };
}
