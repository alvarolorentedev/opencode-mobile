import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { ArtifactContent, ArtifactInfo } from '@opencode/client';

import { useAppStore, useProjectScope } from '@/runtime/core';
import { sessionArtifactsOptions } from '@/features/sessions/services/artifacts';
import { ArtifactError, readArtifactContent, type ArtifactFailure } from '@/shared/protocol/services/artifact-service';

export type SessionArtifactsState = {
  artifacts: ArtifactInfo[];
  loading: boolean;
  failure?: ArtifactFailure;
  connected: boolean;
  serverName?: string;
  retry: () => void;
};

// The list is read only while the sheet is open and shares the standard query
// cache for its project and session.
export function useSessionArtifacts(visible: boolean, sessionId: string | undefined): SessionArtifactsState {
  const { client, identity, connected } = useProjectScope();
  const serverName = useAppStore((state) => state.registry.connections.find((entry) => entry.id === identity.connectionId)?.name);
  const query = useQuery({
    ...sessionArtifactsOptions(identity, client, sessionId ?? ''),
    enabled: visible && connected && Boolean(sessionId),
  });
  const failure = query.error instanceof ArtifactError ? query.error.reason : query.error ? 'failed' : undefined;
  return { artifacts: query.data ?? [], loading: connected && query.isLoading, failure, connected, serverName, retry: () => { void query.refetch(); } };
}

export type ArtifactContentState = {
  content?: ArtifactContent;
  loading: boolean;
  failed: boolean;
  retry: () => void;
};

type ContentEntry = { key: string; content?: ArtifactContent; failed?: boolean };

// `get` decodes every file, so it runs only when a person opens one artifact.
export function useArtifactContent(artifact: ArtifactInfo | undefined): ArtifactContentState {
  const { client } = useProjectScope();
  const key = artifact?.id;
  const [entry, setEntry] = useState<ContentEntry>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!artifact) return;
    let cancelled = false;
    const controller = new AbortController();
    void readArtifactContent(client, artifact.id, controller.signal)
      .then((value) => { if (!cancelled) setEntry({ key: artifact.id, content: value }); })
      .catch(() => { if (!cancelled) setEntry({ key: artifact.id, failed: true }); });
    return () => { cancelled = true; controller.abort(); };
  }, [artifact, client, attempt]);
  const current = entry && entry.key === key ? entry : undefined;
  return { content: current?.content, failed: current?.failed === true, loading: Boolean(key) && !current, retry: () => { setEntry(undefined); setAttempt((value) => value + 1); } };
}
