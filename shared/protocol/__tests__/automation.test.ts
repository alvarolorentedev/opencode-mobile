import { describe, expect, it } from 'vitest';

import { toAutomationSummary } from '@/shared/protocol/services/automation-service';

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
