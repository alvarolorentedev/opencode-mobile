import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client';

export type UsageMeter = { percent: number; limited: boolean; resetsAt: number };
type UsageBudgetModel = { providerId: string; modelId: string; name: string; spent?: number };
export type UsageBudget = {
  id: string;
  limit: number;
  spent: number;
  scope: 'each' | 'combined';
  per: 'set' | 'model';
  coverage: 'all' | 'models';
  models: UsageBudgetModel[];
  vendors: string[];
  resetsAt: number;
  shared: boolean;
};
export type UsageLimits = {
  workspace: { id: string; name?: string };
  go?: { rolling: UsageMeter; weekly: UsageMeter; monthly: UsageMeter };
  budgets: UsageBudget[];
};

const meter = (value: unknown): UsageMeter | undefined => {
  const record = value as { percent?: unknown; limited?: unknown; resetsAt?: unknown } | undefined;
  if (!record || typeof record.percent !== 'number' || !Number.isFinite(record.percent)
    || record.percent < 0 || record.percent > 100 || typeof record.limited !== 'boolean'
    || typeof record.resetsAt !== 'number' || !Number.isFinite(record.resetsAt)) return undefined;
  return { percent: record.percent, limited: record.limited, resetsAt: record.resetsAt };
};

const money = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;

// The endpoint belongs to the Console workspace the location is signed into;
// null is a valid answer (not signed in), never zero usage.
export async function readUsageLimits(client: ScopedOpencodeClient, directory: string | undefined, signal?: AbortSignal): Promise<UsageLimits | null> {
  if (!client.api) throw new Error('Usage limits require OpenCode 2.');
  const response = await client.api.experimental.usage.limits(directory ? { location: { directory } } : undefined, { signal });
  const info = response?.data;
  if (info === null || info === undefined) return null;
  const workspace = info.workspace as { id?: unknown; name?: unknown } | undefined;
  if (typeof workspace?.id !== 'string' || !workspace.id) throw new Error('OpenCode usage limits are unavailable.');
  const rolling = info.go ? meter(info.go.rolling) : undefined;
  const weekly = info.go ? meter(info.go.weekly) : undefined;
  const monthly = info.go ? meter(info.go.monthly) : undefined;
  const go = rolling && weekly && monthly ? { rolling, weekly, monthly } : undefined;
  if (info.go && !go) throw new Error('OpenCode Go limits are unavailable.');
  const budgets: UsageBudget[] = [];
  for (const raw of info.budgets ?? []) {
    const limit = money(raw.limit);
    const spent = money(raw.spent);
    const resetsAt = typeof raw.resetsAt === 'number' ? raw.resetsAt : undefined;
    if (limit === undefined || spent === undefined || resetsAt === undefined || typeof raw.id !== 'string') {
      throw new Error('OpenCode Console budgets are unavailable.');
    }
    const models: UsageBudgetModel[] = [];
    for (const model of raw.models ?? []) {
      if (typeof model.providerID !== 'string' || typeof model.modelID !== 'string' || typeof model.name !== 'string') continue;
      const modelSpent = money(model.spent);
      models.push({ providerId: model.providerID, modelId: model.modelID, name: model.name, ...(modelSpent === undefined ? {} : { spent: modelSpent }) });
    }
    budgets.push({
      id: raw.id, limit, spent, resetsAt, models,
      scope: raw.scope, per: raw.per, coverage: raw.coverage,
      vendors: (raw.vendors ?? []).filter((vendor): vendor is string => typeof vendor === 'string'),
      shared: Boolean(raw.shared),
    });
  }
  return {
    workspace: { id: workspace.id, ...(typeof workspace.name === 'string' && workspace.name ? { name: workspace.name } : {}) },
    ...(go ? { go } : {}),
    budgets,
  };
}
