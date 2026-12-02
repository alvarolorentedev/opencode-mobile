import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { useConnection } from '@/features/connections/context';
import { useProjectScope } from '@/runtime/core';
import { serverVersionSupport } from '@/shared/contracts/server-version';
import type { Session } from '@/shared/protocol/opencode/types';
import type { BackgroundJob, ShellOutput } from '@/shared/protocol/opencode/background-work';
import { requestStatus as getRequestStatus } from '@/shared/contracts/http-status';
import { backgroundSession, readShellOutput } from '@/shared/protocol/services/background-work-service';
import type { SessionMessageRecord } from '@/shared/presentation/format';
import { useQueryForeground } from '@/shared/server-data/client';

import { findForegroundShell, selectFamilyJobs, summarizeBackgroundJobs, type BackgroundActionError } from '../model/background-work';
import { backgroundJobsOptions } from '../services/jobs';
import { useJobActions } from './use-job-actions';

const EMPTY: BackgroundJob[] = [];

// One connection-owned inventory, shared with Mission Control through the same
// Query key. Job events update it in place; reconcile on focus, foreground and
// reconnect.
export function useBackgroundWork(input: {
  visible: boolean;
  running: boolean;
  sessionId?: string;
  messages: readonly SessionMessageRecord[];
  sessions: readonly Session[];
  directory?: string;
}) {
  const { visible, running, sessionId, messages, sessions, directory } = input;
  const { client, identity, isCurrentClient } = useProjectScope();
  const { connection } = useConnection();
  const foreground = useQueryForeground();
  const cache = useQueryClient();
  const contract = client.__opencode.contract;
  const connected = connection.status === 'connected' && contract === 'v2';
  const query = useQuery({ ...backgroundJobsOptions(identity, client, cache), enabled: connected && foreground && visible });
  const jobs = query.data ?? EMPTY;
  const familyJobs = useMemo(() => selectFamilyJobs(jobs, sessionId, sessions), [jobs, sessionId, sessions]);
  const summary = useMemo(() => summarizeBackgroundJobs(familyJobs), [familyJobs]);
  const foregroundShell = useMemo(() => {
    const shell = findForegroundShell(messages);
    if (!shell) return undefined;
    return shell.shellId && jobs.some((job) => job.shellId === shell.shellId) ? undefined : shell;
  }, [jobs, messages]);

  const actions = useJobActions({
    client,
    identity,
    isCurrent: () => isCurrentClient(client),
    jobs,
  });

  const [moving, setMoving] = useState(false);
  const [moveFailure, setMoveFailure] = useState<{ shellKey: string; error: BackgroundActionError }>();

  const moveToBackground = useCallback(async () => {
    if (!sessionId || moving || !foregroundShell) return;
    setMoving(true);
    setMoveFailure(undefined);
    try {
      await backgroundSession(client, sessionId);
      if (!isCurrentClient(client)) return;
      await query.refetch();
    } catch (error) {
      if (!isCurrentClient(client)) return;
      const status = getRequestStatus(error);
      setMoveFailure({ shellKey: foregroundShell.key, error: status === 401 || status === 403 ? 'auth' : status === 404 || status === 405 ? 'unsupported' : 'failed' });
    } finally {
      if (isCurrentClient(client)) setMoving(false);
    }
  }, [client, foregroundShell, isCurrentClient, moving, query, sessionId]);

  const readOutput = useCallback((job: BackgroundJob, input?: { cursor?: number; limit?: number }, signal?: AbortSignal): Promise<ShellOutput> => {
    const owner = sessions.find((session) => session.id === job.sessionId);
    return readShellOutput(client, job.shellId ?? job.id, owner?.directory ?? directory, input, signal);
  }, [client, directory, sessions]);

  const refresh = useCallback(async () => {
    await cache.invalidateQueries({ queryKey: backgroundJobsOptions(identity, client, cache).queryKey });
  }, [cache, client, identity]);

  const refetch = query.refetch;
  useEffect(() => {
    if (connected && foreground && visible) void refetch({ cancelRefetch: false });
  }, [connected, foreground, visible, refetch]);

  return {
    connectionId: identity.connectionId,
    jobs,
    familyJobs,
    summary,
    foregroundShell,
    canCancel: connected && !query.isError && serverVersionSupport(connection.version, '2.4.0') !== 'no',
    canMove: connected && running && Boolean(foregroundShell),
    ...actions,
    moving,
    moveError: moveFailure && moveFailure.shellKey === foregroundShell?.key ? moveFailure.error : undefined,
    moveToBackground,
    readOutput,
    refresh,
    loading: query.isFetching && !query.data,
    error: query.isError,
  };
}
