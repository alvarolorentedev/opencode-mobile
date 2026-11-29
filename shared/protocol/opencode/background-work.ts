import type { JobInfo } from '@opencode/client';

// App-owned projection of a native background job. The SDK schema stays the
// source of truth; this shape only drops transport-specific fields and maps
// the status vocabulary to what the UI renders.
type BackgroundJobStatus = 'running' | 'completed' | 'failed' | 'cancelled';
type BackgroundJobKind = 'shell' | 'subagent' | 'image' | 'video' | 'codemode';
export type BackgroundJob = {
  id: string;
  sessionId: string;
  kind: BackgroundJobKind;
  status: BackgroundJobStatus;
  title?: string;
  startedAt: number;
  completedAt?: number;
  shellId?: string;
  command?: string;
  childSessionId?: string;
  agent?: string;
  description?: string;
  path?: string;
  model?: string;
};

export type ShellOutput = { output: string; cursor: number; size: number; truncated: boolean };

const STATUS: Record<JobInfo['status'], BackgroundJobStatus> = {
  running: 'running',
  completed: 'completed',
  error: 'failed',
  cancelled: 'cancelled',
};

export function toBackgroundJob(job: JobInfo): BackgroundJob | undefined {
  const base = {
    id: job.id,
    sessionId: job.sessionID,
    status: STATUS[job.status],
    startedAt: job.time.started,
    ...(job.time.completed === undefined ? {} : { completedAt: job.time.completed }),
    ...(job.title ? { title: job.title } : {}),
  };
  switch (job.kind) {
    case 'shell':
      return { ...base, kind: 'shell', shellId: job.shellID, command: job.command };
    case 'subagent':
      return { ...base, kind: 'subagent', childSessionId: job.childSessionID, agent: job.agent, description: job.description };
    case 'image':
      return { ...base, kind: 'image', path: job.path, model: job.model };
    case 'video':
      return { ...base, kind: 'video', path: job.path };
    case 'codemode':
      return { ...base, kind: 'codemode' };
    default:
      // A newer server may add a kind this release cannot render.
      return undefined;
  }
}

