import { queryOptions } from '@tanstack/react-query';

import { withReadSignal, type ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import { listSessionArtifacts } from '@/shared/protocol/services/artifact-service';
import { projectQueryKey, type QueryIdentity } from '@/shared/server-data/keys';

const ARTIFACTS_STALE_MS = 10_000;

// One project-scoped list per session, read only while the sheet is open. The
// `artifact.updated` event invalidates it through the shared event router.
export function sessionArtifactsOptions(identity: QueryIdentity, client: ScopedOpencodeClient, sessionID: string) {
  return queryOptions({
    queryKey: projectQueryKey(identity, client, 'artifacts', sessionID),
    staleTime: ARTIFACTS_STALE_MS,
    queryFn: ({ signal }) => listSessionArtifacts(withReadSignal(client, signal), sessionID, signal),
  });
}
