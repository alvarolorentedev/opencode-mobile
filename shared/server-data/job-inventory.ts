import { connectionQueryKey, type QueryIdentity } from './keys';

// The inventory is server-wide, not project-scoped, so one connection cache
// entry is shared by Mission Control and every open chat.
export function backgroundJobsKey(identity: QueryIdentity, contract: string) {
  return [...connectionQueryKey(identity, contract), 'server', 'jobs'] as const;
}
