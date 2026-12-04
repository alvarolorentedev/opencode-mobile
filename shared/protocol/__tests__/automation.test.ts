import { describe, expect, it, vi } from 'vitest';

import { createAutomation, deleteAutomation, getAutomation, toAutomationSummary, type AutomationCreateInput, type AutomationDetail } from '@/shared/protocol/services/automation-service';
import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client';

const base = {
  id: 'aut_1', name: 'Nightly', projectID: 'p', directory: '/repo', tz: 'UTC',
  action: { type: 'prompt' }, status: 'active' as const, runCount: 2,
  time: { created: 1, updated: 2 },
};

describe('automation projection', () => {
  it('keeps every trigger shape and optional run fields', () => {
    expect(toAutomationSummary({ ...base, trigger: { type: 'every', every: '1 hour', tz: 'Europe/Madrid' }, nextDueAt: 10, lastRunAt: 9, lastOutcome: 'late', sessionID: 'ses_1' }))
      .toMatchObject({ id: 'aut_1', trigger: { type: 'every', every: '1 hour', tz: 'Europe/Madrid' }, nextDueAt: 10, lastRunAt: 9, lastOutcome: 'late', sessionId: 'ses_1' });
    expect(toAutomationSummary({ ...base, trigger: { type: 'cron', cron: '0 9 * * 1-5' } }).trigger).toEqual({ type: 'cron', cron: '0 9 * * 1-5' });
    expect(toAutomationSummary({ ...base, trigger: { type: 'at', at: '2026-12-01T09:00' } }).trigger).toEqual({ type: 'at', at: '2026-12-01T09:00' });
    expect(toAutomationSummary({ ...base, trigger: { type: 'event', server: 'mcp', event: 'ready', args: { ignored: true } } }).trigger).toEqual({ type: 'event', server: 'mcp', event: 'ready' });
  });

  it('rejects an unknown trigger or action instead of inventing a schedule', () => {
    expect(() => toAutomationSummary({ ...base, trigger: { type: 'later' } })).toThrow();
    expect(() => toAutomationSummary({ ...base, trigger: { type: 'every', every: '1 hour' }, action: { type: 'tool' } })).toThrow();
  });
});

describe('native automation SDK calls', () => {
  it('passes creation, detail and deletion through the typed V2 SDK methods', async () => {
    const detail: AutomationDetail = {
      id: 'aut_1', name: 'Nightly', projectID: 'p', directory: '/repo',
      trigger: { type: 'at', at: '2026-12-03T09:00', tz: 'UTC' }, tz: 'UTC',
      action: { type: 'prompt', prompt: 'Check the build', to: { session: 'ses_1' } },
      status: 'active', runCount: 0, time: { created: 1, updated: 1 },
    };
    const create = vi.fn(async (_input: AutomationCreateInput) => detail);
    const get = vi.fn(async () => detail);
    const remove = vi.fn(async () => undefined);
    const client = { api: { experimental: { automation: { create, get, delete: remove } } } } as unknown as ScopedOpencodeClient;
    const input: AutomationCreateInput = {
      name: 'Nightly', trigger: { type: 'at', at: '2026-12-03T09:00', tz: 'UTC' },
      action: { type: 'prompt', prompt: 'Check the build', to: { session: 'ses_1' } }, directory: '/repo',
    };

    await expect(createAutomation(client, input)).resolves.toBe(detail);
    expect(create).toHaveBeenCalledWith(input);
    await expect(getAutomation(client, 'aut_1')).resolves.toBe(detail);
    expect(get).toHaveBeenCalledWith({ automationID: 'aut_1' }, { signal: undefined });
    await expect(deleteAutomation(client, 'aut_1')).resolves.toBeUndefined();
    expect(remove).toHaveBeenCalledWith({ automationID: 'aut_1' });
  });
});
