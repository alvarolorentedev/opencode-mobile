import type { BackgroundJob } from '@/shared/protocol/opencode/background-work';
import type { SessionMessageRecord } from '@/shared/presentation/format';
import { getTranscriptPartDetailId } from '@/shared/presentation/format/transcript';
import { isShellToolName } from '@/shared/presentation/format/tool';

import { collectDescendantSessionIds } from './session-utils';
import { compareStrings } from '@/shared/utilities/compare-labels';

export type ForegroundShell = {
  key: string;
  detailId: string;
  shellId?: string;
  command?: string;
  startedAt?: number;
};

export type BackgroundActionError = 'failed' | 'unsupported' | 'auth' | 'unconfirmed';

// Mission Control combines jobs and sessions from several servers. A bare ID
// can collide, so every cross-server identity includes its connection.
export function backgroundJobKey(serverId: string, jobId: string) {
  return `${serverId}\u0000${jobId}`;
}

export function backgroundSessionKey(serverId: string, sessionId: string) {
  return `${serverId}\u0000${sessionId}`;
}

// Jobs owned by this session or any known descendant. A subagent job carries
// its parent as sessionId, so it belongs to the parent and is never counted a
// second time through childSessionId.
export function selectFamilyJobs(jobs: readonly BackgroundJob[], sessionId: string | undefined, sessions: readonly { id: string; parentID?: string }[]) {
  if (!sessionId) return [];
  const family = collectDescendantSessionIds(sessions, [sessionId]);
  return jobs.filter((job) => family.has(job.sessionId));
}

export function sortBackgroundJobs(jobs: readonly BackgroundJob[]) {
  return [...jobs].sort((left, right) => Number(right.status === 'running') - Number(left.status === 'running')
    || right.startedAt - left.startedAt || compareStrings(left.id, right.id));
}

export function summarizeBackgroundJobs(jobs: readonly BackgroundJob[]) {
  const running = jobs.filter((job) => job.status === 'running');
  return { running: running.length, sessions: new Set(running.map((job) => job.sessionId)).size };
}

// The only foreground operation the native session-wide background operation
// can free: a shell tool the model is still waiting on. Native user shell
// records (shellRecord) are not jobs and never qualify.
export function findForegroundShell(messages: readonly SessionMessageRecord[]): ForegroundShell | undefined {
  for (let messageIndex = messages.length - 1; messageIndex >= 0; messageIndex -= 1) {
    const record = messages[messageIndex];
    for (let partIndex = record.parts.length - 1; partIndex >= 0; partIndex -= 1) {
      const part = record.parts[partIndex];
      if (part.type !== 'tool' || part.state.status !== 'running' || !isShellToolName(part.tool)) continue;
      const metadata = { ...(part.metadata ?? {}), ...(part.state.metadata ?? {}) };
      if (metadata.shellRecord === true) continue;
      const shellId = typeof metadata.shellID === 'string' && metadata.shellID ? metadata.shellID : undefined;
      const command = typeof part.state.input?.command === 'string' ? part.state.input.command.trim() : undefined;
      return {
        key: `${record.info.id}:${part.id}`,
        detailId: getTranscriptPartDetailId(record.info.id, partIndex),
        ...(shellId ? { shellId } : {}),
        ...(command ? { command } : {}),
        ...(part.state.time?.start === undefined ? {} : { startedAt: part.state.time.start }),
      };
    }
  }
  return undefined;
}
