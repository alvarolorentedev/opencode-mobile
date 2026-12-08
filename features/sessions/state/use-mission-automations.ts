import { queryOptions, useQueries, useQueryClient } from '@tanstack/react-query';

import type { MissionOverview } from '../model/mission-control';
import { missionAutomationCount, scopeAutomations } from '../model/automations';
import { requestStatus } from '@/shared/contracts/http-status';
import { toAutomationSummary, type AutomationCreateInput, type AutomationDetail, type AutomationSummary } from '@/shared/protocol/services/automation-service';
import { useQueryForeground } from '@/shared/server-data/client';
import { automationDetailKey } from '../services/automations';
import { useConnectedProjectScopes } from '@/runtime/core';
import { agentsOptions } from '@/features/ai/runtime';

const REFRESH_MS = 30_000;
type AutomationServer = Pick<MissionOverview['servers'][number], 'id' | 'name' | 'phase' | 'automations'>;

export function useMissionAutomations(
  servers: readonly AutomationServer[],
  project: { projectId?: string; directory: string } | undefined,
  visible: boolean,
) {
  const foreground = useQueryForeground();
  const cache = useQueryClient();
  const connected = useConnectedProjectScopes(visible);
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
    void cache.invalidateQueries({ queryKey: automationDetailKey(source.key, updated.id), exact: true });
  };
  const create = async (server: AutomationServer, input: AutomationCreateInput) => {
    const source = sources.find(({ id }) => id === server.id);
    if (!source?.create || server.automations?.key !== source.key) throw new Error('Automations are unavailable on this server.');
    const created = await source.create(input);
    const summary = toAutomationSummary(created);
    await cache.cancelQueries({ queryKey: source.key, exact: true });
    cache.setQueryData<AutomationSummary[]>(source.key, (list) => [summary, ...(list ?? []).filter(({ id }) => id !== summary.id)]);
    cache.setQueryData(automationDetailKey(source.key, created.id), created);
    void cache.invalidateQueries({ queryKey: source.key, exact: true });
    return { detail: created, summary };
  };
  const remove = async (server: AutomationServer, automation: AutomationSummary) => {
    const source = sources.find(({ id }) => id === server.id);
    if (!source?.remove || server.automations?.key !== source.key) throw new Error('Automations are unavailable on this server.');
    await source.remove(automation.id);
    await cache.cancelQueries({ queryKey: source.key, exact: true });
    cache.setQueryData<AutomationSummary[]>(source.key, (list) => list?.filter(({ id }) => id !== automation.id));
    cache.removeQueries({ queryKey: automationDetailKey(source.key, automation.id), exact: true });
    void cache.invalidateQueries({ queryKey: source.key, exact: true });
  };
  const getDetail = async (server: AutomationServer, automationId: string, force = false): Promise<AutomationDetail> => {
    const source = sources.find(({ id }) => id === server.id);
    if (!source?.get || server.automations?.key !== source.key) throw new Error('Automation details are unavailable.');
    return await cache.fetchQuery({
      queryKey: automationDetailKey(source.key, automationId),
      queryFn: ({ signal }) => source.get!(automationId, signal),
      staleTime: force ? 0 : REFRESH_MS,
      retry: false,
      meta: { retainOnCredentialRenewal: false },
    });
  };
  const loadAgents = async (serverId: string, directory: string) => {
    const projectScope = connected.servers.find(({ entry }) => entry.id === serverId)?.projects.find((item) => item.directory === directory);
    if (!projectScope || projectScope.client.__opencode.contract !== 'v2') return [];
    return cache.fetchQuery({ ...agentsOptions(projectScope.identity, projectScope.client), staleTime: 60_000,
      meta: { retainOnCredentialRenewal: false } });
  };
  return {
    groups,
    count: missionAutomationCount(groups),
    canRefresh: queries.length > 0 && !queries.some(({ isFetching }) => isFetching),
    refresh: () => { void Promise.all(queries.map((query) => query.refetch({ cancelRefetch: false }))); },
    toggle,
    create,
    remove,
    getDetail,
    loadAgents,
  };
}
