import type { Project, Session, SessionStatus } from '@/shared/protocol/opencode/types';
import type { BackgroundJob, ShellOutput } from '@/shared/protocol/opencode/background-work';
import type { SessionStatsSource } from '@/shared/server-data/session-stats';
import type { UsageLimits } from '@/shared/protocol/services/usage-limits-service';
import type { AutomationCreateInput, AutomationDetail, AutomationSummary } from '@/shared/protocol/services/automation-service';

export const MISSION_PATH = '/mission-control';
export const MISSION_LINK = 'opencodemobile://mission-control';
export const MISSION_FILTERS = ['attention', 'running', 'failed', 'completed'] as const;
export type MissionFilter = typeof MISSION_FILTERS[number];
export const MISSION_JOB_STATUSES = ['attention', 'running', 'failed'] as const;
export type MissionJobStatus = typeof MISSION_JOB_STATUSES[number];
export type MissionCounts = Record<MissionFilter, number>;

export type MissionBackgroundError = 'failed' | 'unsupported' | 'auth' | 'unconfirmed';
export type MissionBackground = {
  jobs: BackgroundJob[];
  loading: boolean;
  error: boolean;
  cancelling: ReadonlySet<string>;
  unconfirmed: ReadonlySet<string>;
  unsupported: ReadonlySet<string>;
  cancelError?: MissionBackgroundError;
  cancelSupported: boolean;
  cancel: (job: BackgroundJob) => void;
  readOutput: (job: BackgroundJob, directory: string | undefined, input?: { cursor?: number; limit?: number }, signal?: AbortSignal) => Promise<ShellOutput>;
  refresh: () => void;
};

export type MissionWidgetSnapshot = {
  counts: MissionCounts;
  checkedAt: number;
  checkedServers: number;
  totalServers: number;
  stale: boolean;
  language?: string;
};

export type MissionRequest = { id: string; sessionID: string };
export type MissionApprovals = { permissions?: MissionRequest[]; questions?: MissionRequest[] };
export type MissionExecution = { type: SessionStatus['type'] | 'succeeded' | 'failed' | 'interrupted'; at: number; observedAt?: number };
export type MissionConnectionActivity = {
  phase: 'checking' | 'ready' | 'partial' | 'offline' | 'unsupported';
  approvals: Record<string, MissionApprovals>;
  execution: Record<string, MissionExecution>;
  supplemental: Session[];
  removed: ReadonlySet<string>;
  archivedProjects?: ReadonlySet<string>;
  revision?: number;
  authorized: boolean;
  projects: Project[];
  catalogAt?: number;
  running?: { ids: ReadonlySet<string>; at: number };
  checkedAt?: number;
  stats?: SessionStatsSource;
  background?: MissionBackground;
  markViewed?: (sessionId: string, idle: number) => Promise<boolean>;
  usage?: { key: readonly unknown[]; read: (signal: AbortSignal) => Promise<UsageLimits | null> };
  automations?: {
    key: readonly unknown[];
    read: (signal: AbortSignal) => Promise<AutomationSummary[]>;
    setPaused: (id: string, paused: boolean) => Promise<AutomationSummary>;
    create?: (input: AutomationCreateInput) => Promise<AutomationDetail>;
    get?: (id: string, signal?: AbortSignal) => Promise<AutomationDetail>;
    remove?: (id: string) => Promise<void>;
  };
};
