import { queryOptions, useQueries, useQueryClient } from '@tanstack/react-query';

import type { MissionOverview } from '../model/mission-control';
import { missionAutomationCount, scopeAutomations } from '../model/automations';
import { requestStatus } from '@/shared/contracts/http-status';
import type { AutomationSummary } from '@/shared/protocol/services/automation-service';
import { useQueryForeground } from '@/shared/server-data/client';

const REFRESH_MS = 30_000;
type AutomationServer = Pick<MissionOverview['servers'][number], 'id' | 'name' | 'phase' | 'automations'>;

export function useMissionAutomations(
  servers: readonly AutomationServer[],
  project: { projectId?: string; directory: string } | undefined,
  visible: boolean,
) {
  const foreground = useQueryForeground();
  const cache = useQueryClient();
  const sources = visible && foreground ? servers.flatMap((server) =>
    server.automations && (server.phase === 'ready' || server.phase === 'partial')
      ? [{ id: server.id, ...server.automations }] : []) : [];
  const queries = useQueries({ queries: sources.map((source) => queryOptions({
    queryKey: source.key,
    queryFn: ({ signal }) => source.read(signal),
    staleTime: REFRESH_MS,
    refetchInterval: (query) => [401, 403, 404, 405].includes(requestStatus(query.state.error) ?? 0) ? false : REFRESH_MS,
  })) });
  const byServer = new Map(sources.map(({ id }, index) => [id, queries[index]]));
  const groups = servers.map((server) => {
    const query = byServer.get(server.id);
    const status = requestStatus(query?.error);
    const state = status === 401 ? 'auth' : status === 403 ? 'disabled'
      : status === 404 || status === 405 || server.phase === 'unsupported' ? 'unsupported'
        : status === 503 || server.phase === 'offline' ? 'unavailable'
          : query?.isError ? 'failed' : query?.data ? 'ready'
            : server.phase === 'checking' || query?.isPending ? 'checking' : 'unsupported';
    return { server, state, rows: state === 'ready' ? scopeAutomations(query?.data ?? [], project) : [] } as const;
  });
  const toggle = async (server: AutomationServer, automation: AutomationSummary) => {
    const source = sources.find(({ id }) => id === server.id);
    if (!source || server.automations?.key !== source.key) return;
    const updated = await source.setPaused(automation.id, automation.status === 'active');
    await cache.cancelQueries({ queryKey: source.key, exact: true });
    cache.setQueryData<AutomationSummary[]>(source.key, (list) =>
      list?.map((row) => row.id === updated.id ? updated : row));
  };
  return {
    groups,
    count: missionAutomationCount(groups),
    canRefresh: queries.length > 0 && !queries.some(({ isFetching }) => isFetching),
    refresh: () => { void Promise.all(queries.map((query) => query.refetch({ cancelRefetch: false }))); },
    toggle,
  };
}
