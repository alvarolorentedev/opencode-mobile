import type { Query, QueryClient } from '@tanstack/react-query';

import type { OpencodeEvent } from '@/shared/protocol/opencode/events';
import { toBackgroundJob, type BackgroundJob } from '@/shared/protocol/opencode/background-work';
import { isServerConnectedEvent, serverDataResources } from '@/shared/protocol/opencode/server-data-events';
import type { QueryIdentity } from '@/shared/server-data/keys';
import { bumpJobInventoryRevision } from '@/shared/server-data/job-inventory';

// The event carries the whole job. Update the connection's cached inventories
// in place; a full list refetch is reserved for reconnect, foreground return
// and explicit reconciliation.
function applyJobEvent(queryClient: QueryClient, identity: QueryIdentity, event: OpencodeEvent) {
  if (event.type !== 'experimental.job.updated') return false;
  const job = toBackgroundJob(event.data.info);
  if (!job) return true;
  const predicate = ({ queryKey }: { queryKey: readonly unknown[] }) => queryKey[0] === 'opencode' && queryKey[1] === identity.connectionId
    && queryKey[2] === identity.connectionScope && queryKey[3] === identity.authRevision
    && queryKey[5] === 'server' && queryKey[6] === 'jobs';
  bumpJobInventoryRevision(identity);
  queryClient.setQueriesData<BackgroundJob[]>({ predicate }, (current = []) => {
    const found = current.findIndex((item) => item.id === job.id);
    if (found < 0) return [...current, job];
    const next = current.slice();
    next[found] = job;
    return next;
  });
  return true;
}

type CapabilitiesRefresh = { invalidated: boolean; running: boolean };

export function createEventInvalidation(queryClient: QueryClient) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let initialEnvelope = false;
  const dirty = new Map<string, { identity: QueryIdentity; changes: Map<string, Set<string>> }>();
  const capabilityRefreshes = new Map<Query, CapabilitiesRefresh>();

  // Capabilities discovery is serialized per query like `packages/client/src/solid/data.ts:createSync`:
  // an invalidation received while a fetch is active leaves one trailing refresh to run after it settles.
  function refreshCapabilities(query: Query, entry: CapabilitiesRefresh) {
    if (entry.running) return;
    entry.running = true;
    const cached = () => queryClient.getQueryCache().get(query.queryHash) === query;
    const current = () => capabilityRefreshes.get(query) === entry;
    void (async () => {
      try {
        while (current() && entry.invalidated) {
          entry.invalidated = false;
          if (!cached()) return;
          if (query.state.fetchStatus !== 'idle') {
            await query.fetch(undefined, { cancelRefetch: false }).catch(() => undefined);
            if (!current()) return;
            entry.invalidated = true;
            continue;
          }
          if (!query.isActive() || query.isStatic()) {
            query.invalidate();
            return;
          }
          query.invalidate();
          if (!cached()) return;
          await query.fetch(undefined, { cancelRefetch: false }).catch(() => undefined);
        }
      } finally {
        if (current()) {
          entry.running = false;
          if (!entry.invalidated || !cached()) capabilityRefreshes.delete(query);
        }
      }
    })();
  }

  function flush(identity: QueryIdentity, changes: Map<string, Set<string>>) {
    const resource = (key: readonly unknown[]) => String(key[key[5] === 'server' ? 6 : 7]);
    const isCapabilities = (key: readonly unknown[]) => resource(key) === 'capabilities';
    const matches = (key: readonly unknown[]) => {
      if (key[0] !== 'opencode' || key[1] !== identity.connectionId || key[2] !== identity.connectionScope || key[3] !== identity.authRevision) return false;
      const name = resource(key);
      return key[5] === 'server' ? [...changes.values()].some((items) => items.has(name))
        : changes.get(String(key[6]))?.has(name) === true || changes.get('')?.has(name) === true;
    };
    void queryClient.invalidateQueries({ predicate: (query) => matches(query.queryKey) && !isCapabilities(query.queryKey) });
    const capabilityPredicate = (query: Query) => matches(query.queryKey) && isCapabilities(query.queryKey);
    const capabilityQueries = queryClient.getQueryCache().findAll({ predicate: capabilityPredicate });
    if (!capabilityQueries.length) return;
    void queryClient.invalidateQueries({ predicate: capabilityPredicate, refetchType: 'none' });
    for (const query of capabilityQueries) {
      if (query.isStatic()) continue;
      if (!query.isActive() && query.state.fetchStatus === 'idle') continue;
      const entry = capabilityRefreshes.get(query) ?? { invalidated: false, running: false };
      entry.invalidated = true;
      capabilityRefreshes.set(query, entry);
      refreshCapabilities(query, entry);
    }
  }

  return {
    receive(event: OpencodeEvent, identity: QueryIdentity) {
      if (isServerConnectedEvent(event) && !initialEnvelope) {
        initialEnvelope = true;
        return;
      }
      if (applyJobEvent(queryClient, identity, event)) return;
      const resources = serverDataResources(event);
      if (!resources.length) return;
      const identityKey = JSON.stringify([identity.connectionId, identity.connectionScope, identity.authRevision]);
      const pending = dirty.get(identityKey) ?? { identity, changes: new Map<string, Set<string>>() };
      const directory = event.location?.directory ?? '';
      const resourcesForDirectory = pending.changes.get(directory) ?? new Set<string>();
      resources.forEach((item) => resourcesForDirectory.add(item));
      pending.changes.set(directory, resourcesForDirectory);
      dirty.set(identityKey, pending);
      clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        const batches = [...dirty.values()];
        dirty.clear();
        for (const batch of batches) flush(batch.identity, batch.changes);
      }, 250);
    },
    reset() {
      clearTimeout(timer);
      timer = undefined;
      initialEnvelope = false;
      dirty.clear();
      capabilityRefreshes.clear();
    },
  };
}
