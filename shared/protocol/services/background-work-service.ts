import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import { toBackgroundJob, type BackgroundJob, type ShellOutput } from '@/shared/protocol/opencode/background-work';

/** V2 only: the server-wide background-job inventory. */
export async function listBackgroundJobs(client: ScopedOpencodeClient, signal?: AbortSignal): Promise<BackgroundJob[]> {
  if (!client.api) return [];
  const jobs = await client.api.experimental.job.list(undefined, { signal });
  if (!Array.isArray(jobs)) throw new Error('OpenCode background jobs are unavailable.');
  return jobs.flatMap((job) => {
    const mapped = toBackgroundJob(job);
    return mapped ? [mapped] : [];
  });
}

/** V2 only: cancel one job by its authoritative ID. */
export async function cancelBackgroundJob(client: ScopedOpencodeClient, id: string, signal?: AbortSignal) {
  if (!client.api) throw new Error('Background work requires OpenCode 2.');
  await client.api.experimental.job.cancel({ id }, { signal });
}

/** V2 only: move this session's blocking backgroundable work to the background. */
export async function backgroundSession(client: ScopedOpencodeClient, sessionID: string) {
  if (!client.api) throw new Error('Background work requires OpenCode 2.');
  await client.api.session.background({ sessionID });
}

/** V2 only: bounded shell output. The location is the shell's own directory. */
export async function readShellOutput(
  client: ScopedOpencodeClient,
  id: string,
  directory: string | undefined,
  input?: { cursor?: number; limit?: number },
  signal?: AbortSignal,
): Promise<ShellOutput> {
  if (!client.api) throw new Error('Shell output requires OpenCode 2.');
  const response = await client.api.shell.output({
    id,
    ...(directory ? { location: { directory } } : {}),
    ...(input?.cursor === undefined ? {} : { cursor: input.cursor }),
    ...(input?.limit === undefined ? {} : { limit: input.limit }),
  }, { signal });
  const { output, cursor, size, truncated } = response.data;
  return { output, cursor, size, truncated };
}
