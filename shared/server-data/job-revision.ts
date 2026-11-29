import type { QueryIdentity } from './keys';

// A tiny race-detection counter, not a state store: an inventory request that
// started before a job event must not replace the newer cached row.
const revisions = new Map<string, number>();
const key = (identity: QueryIdentity) => `${identity.connectionId}\u0000${identity.connectionScope}\u0000${identity.authRevision}`;

export function jobInventoryRevision(identity: QueryIdentity) {
  return revisions.get(key(identity)) ?? 0;
}

export function bumpJobInventoryRevision(identity: QueryIdentity) {
  revisions.set(key(identity), jobInventoryRevision(identity) + 1);
}
