import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client';

// `media:<hash>` refs carry no bytes. The server only emits them when its
// location enables experimental.media_blob, so enabling refs costs nothing on
// servers that store media inline.
export type SessionMediaFailure = 'auth' | 'expired' | 'unavailable' | 'cancelled' | 'failed';

export class SessionMediaError extends Error {
  constructor(readonly reason: SessionMediaFailure) {
    super(`Session media is ${reason}.`);
    this.name = 'SessionMediaError';
  }
}

function requestStatus(error: unknown) {
  return error && typeof error === 'object' && 'status' in error ? Number((error as { status?: number }).status) : undefined;
}

function classify(error: unknown, signal?: AbortSignal): SessionMediaFailure {
  if (signal?.aborted) return 'cancelled';
  if (/cancel/i.test(error instanceof Error ? error.message : String(error))) return 'cancelled';
  const status = requestStatus(error);
  if (status === 401 || status === 403) return 'auth';
  if (status === 404) return 'expired';
  if (status === 503) return 'unavailable';
  return 'failed';
}

// The SDK buffers the whole blob: there is no streaming or ranged read, so the
// caller's size policy is enforced after the response arrives.
export async function readSessionMedia(client: ScopedOpencodeClient, hash: string, signal?: AbortSignal): Promise<Uint8Array> {
  const media = client.api?.experimental.media;
  if (!media) throw new SessionMediaError('unavailable');
  try {
    return await media.get({ hash }, { signal });
  } catch (error) {
    throw new SessionMediaError(classify(error, signal));
  }
}
