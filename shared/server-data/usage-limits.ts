import { connectionQueryKey, type QueryIdentity } from '@/shared/server-data/keys';

// Partitioned by connection, authentication revision and the location the
// endpoint resolves the Console workspace from. Credential/account events
// invalidate the resource.
export function usageLimitsKey(identity: QueryIdentity, contract: string, directory: string | undefined) {
  return [...connectionQueryKey(identity, contract), 'server', 'usage-limits', directory ?? ''] as const;
}
