import { connectionQueryKey, type QueryIdentity } from '@/shared/server-data/keys';

// Server-wide: automation.list has no directory requirement, so one cache
// entry per connection and authentication partition is enough.
export function automationsKey(identity: QueryIdentity, contract: string) {
  return [...connectionQueryKey(identity, contract), 'server', 'automations'] as const;
}
