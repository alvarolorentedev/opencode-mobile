import type { ArtifactContent, ArtifactInfo } from '@opencode/client';

import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client';

// Artifacts are an opt-in server surface. Upstream maps only its explicit
// Artifact.DisabledError to a 403 with this message; a gateway or permission 403
// is a different failure and must not be reported as "disabled".
export type ArtifactFailure = 'unavailable' | 'disabled' | 'unsupported' | 'auth' | 'forbidden' | 'missing' | 'failed';

export class ArtifactError extends Error {
  constructor(readonly reason: ArtifactFailure) {
    super(`Artifact request failed: ${reason}`);
    this.name = 'ArtifactError';
  }
}

function errorFacts(error: unknown) {
  let status: number | undefined;
  const messages: string[] = [];
  const tags = new Set<string>();
  const seen = new Set<unknown>();
  let current = error;
  while (current && !seen.has(current)) {
    seen.add(current);
    if (typeof current === 'string') { messages.push(current); break; }
    if (typeof current !== 'object') break;
    const record = current as { message?: unknown; _tag?: unknown; status?: unknown; cause?: unknown };
    if (status === undefined && typeof record.status === 'number') status = record.status;
    if (typeof record.message === 'string') messages.push(record.message);
    if (typeof record._tag === 'string') tags.add(record._tag);
    current = record.cause;
  }
  return { status, message: messages.join(' '), tags };
}

function classify(error: unknown, options: { resourceNotFound: boolean }): ArtifactFailure {
  const { status, message, tags } = errorFacts(error);
  if (/artifacts are disabled;\s*set experimental\.artifacts in config/i.test(message)) return 'disabled';
  if (status === 401) return 'auth';
  if (status === 403) return 'forbidden';
  if (status === 405 || status === 501) return 'unsupported';
  if (status === 404) {
    if (tags.has('SessionNotFoundError') || tags.has('ArtifactNotFoundError')) return 'missing';
    // A missing artifact is a resource answer. A missing list route with no
    // structured server error is how older servers expose an absent surface.
    return options.resourceNotFound ? 'missing' : 'unsupported';
  }
  return 'failed';
}

function artifacts(client: ScopedOpencodeClient) {
  const api = client.api?.experimental.artifacts;
  if (!api) throw new ArtifactError('unavailable');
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
