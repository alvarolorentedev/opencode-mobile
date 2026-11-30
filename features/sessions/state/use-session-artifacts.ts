import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { ArtifactContent, ArtifactInfo } from '@opencode/client';

import { useProjectScope } from '@/runtime/core';
import { sessionArtifactsOptions } from '@/features/sessions/services/artifacts';
import { ArtifactError, readArtifactContent, type ArtifactFailure } from '@/shared/protocol/services/artifact-service';

export type SessionArtifactsState = {
  artifacts: ArtifactInfo[];
  loading: boolean;
  failure?: ArtifactFailure;
};

// The list is read only while the sheet is open and shares the standard query
// cache for its project and session.
export function useSessionArtifacts(visible: boolean, sessionId: string | undefined): SessionArtifactsState {
  const { client, identity } = useProjectScope();
  const query = useQuery({
    ...sessionArtifactsOptions(identity, client, sessionId ?? ''),
    enabled: visible && Boolean(sessionId),
  });
  const failure = query.error instanceof ArtifactError ? query.error.reason : query.error ? 'failed' : undefined;
  return { artifacts: query.data ?? [], loading: query.isLoading, failure };
}

export type ArtifactContentState = {
  content?: ArtifactContent;
  loading: boolean;
  failed: boolean;
};

type ContentEntry = { key: string; content?: ArtifactContent; failed?: boolean };

// `get` decodes every file, so it runs only when a person opens one artifact.
export function useArtifactContent(artifact: ArtifactInfo | undefined): ArtifactContentState {
  const { client } = useProjectScope();
  const key = artifact?.id;
  const [entry, setEntry] = useState<ContentEntry>();
  useEffect(() => {
    if (!artifact) return;
    let cancelled = false;
    const controller = new AbortController();
    void readArtifactContent(client, artifact.id, controller.signal)
      .then((value) => { if (!cancelled) setEntry({ key: artifact.id, content: value }); })
      .catch(() => { if (!cancelled) setEntry({ key: artifact.id, failed: true }); });
    return () => { cancelled = true; controller.abort(); };
  }, [artifact, client]);
  const current = entry && entry.key === key ? entry : undefined;
  return { content: current?.content, failed: current?.failed === true, loading: Boolean(key) && !current };
}
