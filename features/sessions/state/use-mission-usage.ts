import { useQuery } from '@tanstack/react-query';

import type { MissionOverview } from '../model/mission-control';
import { requestStatus } from '@/shared/contracts/http-status';
import { useQueryForeground } from '@/shared/server-data/client';

export function useMissionUsage(servers: MissionOverview['servers'], visible: boolean) {
  const foreground = useQueryForeground();
  const server = servers.length === 1 ? servers[0] : undefined;
  const phase = server?.phase;
  const source = phase === 'ready' || phase === 'partial' ? server?.usage : undefined;
  const enabled = visible && foreground && Boolean(source);
  const query = useQuery({
    queryKey: source?.key ?? ['disabled', 'usage-limits'],
    queryFn: ({ signal }) => source ? source.read(signal) : Promise.resolve(null),
    enabled,
    staleTime: 60_000,
  });
  const status = requestStatus(query.error);
  const state = servers.length > 1 ? 'selectServer'
    : !server ? 'noServers'
      : phase === 'offline' || status === 503 ? 'unavailable'
        : status === 401 || status === 403 ? 'auth'
          : phase === 'checking' ? 'checking'
            : !source || status === 404 || status === 405 ? 'unsupported'
              : query.isError ? 'failed'
                : query.data === null ? 'signedOut'
                  : query.data ? 'ready' : 'checking';
  return {
    state,
    data: state === 'ready' ? query.data ?? undefined : undefined,
    canOpen: Boolean(source),
    canRefresh: enabled && !query.isFetching,
    refresh: () => { if (enabled) void query.refetch({ cancelRefetch: false }); },
  } as const;
}
