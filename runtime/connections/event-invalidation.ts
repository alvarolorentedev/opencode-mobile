import type { QueryClient } from '@tanstack/react-query';

import type { OpencodeEvent } from '@/shared/protocol/opencode/events';
import { toBackgroundJob, type BackgroundJob } from '@/shared/protocol/opencode/background-work';
import { isServerConnectedEvent, serverDataResources } from '@/shared/protocol/opencode/server-data-events';
import type { QueryIdentity } from '@/shared/server-data/keys';
import { bumpJobInventoryRevision } from '@/shared/server-data/job-revision';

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
  // A read that started before this event must not replace the newer row.
  void queryClient.cancelQueries({ predicate });
  return true;
}

export function createEventInvalidation(queryClient: QueryClient) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let initialEnvelope = false;
  const dirty = new Map<string, Set<string>>();

  return {
    receive(event: OpencodeEvent, identity: QueryIdentity) {
      if (isServerConnectedEvent(event) && !initialEnvelope) {
        initialEnvelope = true;
        return;
      }
      if (applyJobEvent(queryClient, identity, event)) return;
      const resources = serverDataResources(event);
      if (!resources.length) return;
      const directory = event.location?.directory ?? '';
      const pending = dirty.get(directory) ?? new Set<string>();
      resources.forEach((resource) => pending.add(resource));
      dirty.set(directory, pending);
      clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        const changes = new Map(dirty);
        dirty.clear();
        void queryClient.invalidateQueries({ predicate: ({ queryKey: key }) => {
          if (key[0] !== 'opencode' || key[1] !== identity.connectionId || key[2] !== identity.connectionScope || key[3] !== identity.authRevision) return false;
          const resource = String(key[key[5] === 'server' ? 6 : 7]);
          return key[5] === 'server' ? [...changes.values()].some((items) => items.has(resource))
            : changes.get(String(key[6]))?.has(resource) === true || changes.get('')?.has(resource) === true;
        } });
      }, 250);
    },
    reset() {
      clearTimeout(timer);
      timer = undefined;
      initialEnvelope = false;
      dirty.clear();
    },
  };
}
