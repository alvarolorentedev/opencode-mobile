import { describe, expect, it, vi } from 'vitest';

import { readUsageLimits } from '@/shared/protocol/services/usage-limits-service';
import { clampUsagePercent } from '@/shared/presentation/usage-limits';

const meter = { percent: 42.4, limited: false, resetsAt: 1_800_000_000_000 };
const budget = {
  id: 'b1', limit: 50, spent: 12.5, scope: 'each', per: 'set', coverage: 'all',
  models: [{ providerID: 'anthropic', modelID: 'sonnet', name: 'Sonnet', spent: 4 }],
  vendors: ['Anthropic'], picked: false, shared: false, resetsAt: 1_800_000_000_000,
};
const client = (data: unknown) => ({ api: { experimental: { usage: { limits: vi.fn(async () => ({ location: {}, data })) } } } }) as never;

describe('usage limits normalization', () => {
  it('keeps a signed-out null distinct from limits', async () => {
    await expect(readUsageLimits(client(null), undefined)).resolves.toBeNull();
  });

  it('maps Go meters and Console budgets without aggregating them', async () => {
    const result = await readUsageLimits(client({
      workspace: { id: 'w', name: 'Studio', usageURL: 'https://console' },
      go: { rolling: meter, weekly: { ...meter, percent: 10 }, monthly: { ...meter, percent: 5, limited: true } },
      budgets: [budget],
    }), '/repo');
    expect(result).toMatchObject({
      workspace: { id: 'w', name: 'Studio' },
      go: { rolling: { percent: 42.4 }, monthly: { limited: true } },
      budgets: [{ id: 'b1', limit: 50, spent: 12.5, scope: 'each', per: 'set', coverage: 'all', models: [{ name: 'Sonnet', spent: 4 }] }],
    });
  });

  it('omits an absent Go allowance and empty budgets', async () => {
    await expect(readUsageLimits(client({ workspace: { id: 'w' }, budgets: [] }), undefined)).resolves.toEqual({
      workspace: { id: 'w' }, budgets: [],
    });
  });

  it('rejects malformed responses instead of inventing values', async () => {
    await expect(readUsageLimits(client({ workspace: { id: 'w' }, budgets: [{ ...budget, limit: -1 }] }), undefined)).rejects.toThrow();
    await expect(readUsageLimits(client({ workspace: {}, budgets: [] }), undefined)).rejects.toThrow();
    await expect(readUsageLimits(client({ workspace: { id: 'w' }, go: { rolling: { ...meter, percent: 120 }, weekly: meter, monthly: meter }, budgets: [] }), undefined)).rejects.toThrow();
  });

  it('clamps display percentages to the server range', () => {
    expect(clampUsagePercent(0)).toBe(0);
    expect(clampUsagePercent(42.6)).toBe(43);
    expect(clampUsagePercent(140)).toBe(100);
  });
});
