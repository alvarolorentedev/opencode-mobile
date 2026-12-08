import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import type { AutomationInfo, ExperimentalAutomationCreateInput } from '@opencode/client';

export type AutomationCreateInput = ExperimentalAutomationCreateInput;
export type AutomationDetail = AutomationInfo;

export type AutomationTrigger =
  | { type: 'at'; at: string; tz?: string }
  | { type: 'every'; every: string; tz?: string }
  | { type: 'cron'; cron: string; tz?: string }
  | { type: 'event'; server: string; event: string };

export type AutomationStatus = 'active' | 'paused' | 'done';
export type AutomationOutcome = 'fired' | 'late' | 'skipped' | 'disabled' | 'failed' | 'expired';
export type AutomationSummary = {
  id: string;
  name: string;
  projectId: string;
  sessionId?: string;
  directory: string;
  trigger: AutomationTrigger;
  tz: string;
  action: 'prompt' | 'code' | 'shell';
  status: AutomationStatus;
  nextDueAt?: number;
  runCount: number;
  lastRunAt?: number;
  lastOutcome?: AutomationOutcome;
  time: { created: number; updated: number };
};

function trigger(value: unknown): AutomationTrigger | undefined {
  const record = value as { type?: unknown; at?: unknown; every?: unknown; cron?: unknown; tz?: unknown; server?: unknown; event?: unknown } | undefined;
  const tz = typeof record?.tz === 'string' && record.tz ? record.tz : undefined;
  if (record?.type === 'at' && typeof record.at === 'string') return { type: 'at', at: record.at, ...(tz ? { tz } : {}) };
  if (record?.type === 'every' && typeof record.every === 'string') return { type: 'every', every: record.every, ...(tz ? { tz } : {}) };
  if (record?.type === 'cron' && typeof record.cron === 'string') return { type: 'cron', cron: record.cron, ...(tz ? { tz } : {}) };
  if (record?.type === 'event' && typeof record.server === 'string' && typeof record.event === 'string') {
    return { type: 'event', server: record.server, event: record.event };
  }
  return undefined;
}

export function toAutomationSummary(raw: {
  id: string; name: string; projectID: string; sessionID?: string; directory: string;
  trigger: unknown; tz: string; action: { type: string }; status: AutomationStatus;
  nextDueAt?: number; runCount: number; lastRunAt?: number; lastOutcome?: AutomationOutcome;
  time: { created: number; updated: number };
}): AutomationSummary {
  const mapped = trigger(raw.trigger);
  if (!raw.id || !raw.name || !mapped || !['prompt', 'code', 'shell'].includes(raw.action?.type)) {
    throw new Error('OpenCode automations are unavailable.');
  }
  return {
    id: raw.id,
    name: raw.name,
    projectId: raw.projectID,
    directory: raw.directory,
    trigger: mapped,
    tz: raw.tz,
    action: raw.action.type as AutomationSummary['action'],
    status: raw.status,
    runCount: raw.runCount,
    time: raw.time,
    ...(raw.sessionID ? { sessionId: raw.sessionID } : {}),
    ...(raw.nextDueAt === undefined ? {} : { nextDueAt: raw.nextDueAt }),
    ...(raw.lastRunAt === undefined ? {} : { lastRunAt: raw.lastRunAt }),
    ...(raw.lastOutcome === undefined ? {} : { lastOutcome: raw.lastOutcome }),
  };
}

export async function listAutomations(client: ScopedOpencodeClient, signal?: AbortSignal): Promise<AutomationSummary[]> {
  if (!client.api) return [];
  const automations = await client.api.experimental.automation.list(undefined, { signal });
  return automations.map(toAutomationSummary);
}

export async function setAutomationPaused(client: ScopedOpencodeClient, automationID: string, paused: boolean): Promise<AutomationSummary> {
  if (!client.api) throw new Error('Automations require OpenCode 2.');
  const automation = paused
    ? await client.api.experimental.automation.pause({ automationID })
    : await client.api.experimental.automation.resume({ automationID });
  return toAutomationSummary(automation);
}

export async function createAutomation(client: ScopedOpencodeClient, input: AutomationCreateInput): Promise<AutomationDetail> {
  if (!client.api) throw new Error('Automations require OpenCode 2.');
  return client.api.experimental.automation.create(input);
}

export async function getAutomation(client: ScopedOpencodeClient, automationID: string, signal?: AbortSignal): Promise<AutomationDetail> {
  if (!client.api) throw new Error('Automations require OpenCode 2.');
  return client.api.experimental.automation.get({ automationID }, { signal });
}

export async function deleteAutomation(client: ScopedOpencodeClient, automationID: string): Promise<void> {
  if (!client.api) throw new Error('Automations require OpenCode 2.');
  await client.api.experimental.automation.delete({ automationID });
}
