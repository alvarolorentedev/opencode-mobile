import type { ArtifactContent, ArtifactInfo } from '@opencode/client';

import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client';

// Artifacts are an opt-in server surface. A 403 means the location config does
// not enable them; a 404 means this one artifact is gone. Collapsing both into
// "unsupported" would hide a real server capability and a real deleted item.
export type ArtifactFailure = 'unavailable' | 'disabled' | 'unsupported' | 'auth' | 'missing' | 'failed';

export class ArtifactError extends Error {
  constructor(readonly reason: ArtifactFailure) {
    super(`Artifact request failed: ${reason}`);
    this.name = 'ArtifactError';
  }
}

function statusOf(error: unknown) {
  return error && typeof error === 'object' && 'status' in error ? Number((error as { status?: number }).status) : undefined;
}

function classify(error: unknown, options: { resourceNotFound: boolean }): ArtifactFailure {
  const status = statusOf(error);
  const message = error instanceof Error ? error.message : '';
  if (status === 403 || /artifacts are disabled/i.test(message)) return 'disabled';
  if (status === 405 || status === 501) return 'unsupported';
  if (status === 401) return 'auth';
  // A missing artifact is a resource answer; a missing list route is the
  // server not having the surface at all.
  if (status === 404) return options.resourceNotFound ? 'missing' : 'unsupported';
  return 'failed';
}

function artifacts(client: ScopedOpencodeClient) {
  const api = client.api?.experimental.artifacts;
  if (!api) throw new ArtifactError('unsupported');
  return api;
}

export async function listSessionArtifacts(client: ScopedOpencodeClient, sessionID: string, signal?: AbortSignal): Promise<ArtifactInfo[]> {
  try {
    const result = await artifacts(client).list({ sessionID }, { signal });
    return result.data;
  } catch (error) {
    if (error instanceof ArtifactError) throw error;
    throw new ArtifactError(classify(error, { resourceNotFound: false }));
  }
}

// The SDK decodes every file in this response as UTF-8. It is only read on an
// explicit inspection tap, and the UI renders it as plain text, never markup.
export async function readArtifactContent(client: ScopedOpencodeClient, artifactID: string, signal?: AbortSignal): Promise<ArtifactContent> {
  try {
    const result = await artifacts(client).get({ artifactID }, { signal });
    return result.data;
  } catch (error) {
    if (error instanceof ArtifactError) throw error;
    throw new ArtifactError(classify(error, { resourceNotFound: true }));
  }
}
