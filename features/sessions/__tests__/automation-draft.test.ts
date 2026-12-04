import { describe, expect, it } from 'vitest';

import { automationDraftDefaults, automationDraftSchema, toAutomationCreateInput } from '@/features/sessions/model/automation-draft';

const defaults = automationDraftDefaults('Europe/Madrid', 'ses_owner');

describe('automation creation mapping', () => {
  it('maps one-time schedules with the selected timezone and native session target', () => {
    expect(toAutomationCreateInput({
      ...defaults, name: 'Release check', triggerType: 'at', atDate: '2026-12-03', atTime: '09:30',
      delivery: 'session', targetSessionId: 'ses_target', prompt: 'Check the release',
    }, '/repo')).toEqual({
      name: 'Release check', trigger: { type: 'at', at: '2026-12-03T09:30', tz: 'Europe/Madrid' },
      action: { type: 'prompt', prompt: 'Check the release', to: { session: 'ses_target' } }, directory: '/repo',
    });
  });

  it('maps intervals and each calendar preset to the native trigger shape', () => {
    expect(toAutomationCreateInput({ ...defaults, name: 'Interval', triggerType: 'every', intervalValue: '15', intervalUnit: 'minutes' }, '/repo').trigger)
      .toEqual({ type: 'every', every: '15 minutes' });
    expect(toAutomationCreateInput({ ...defaults, name: 'Daily', triggerType: 'cron', cronPreset: 'daily', atTime: '09:30' }, '/repo').trigger)
      .toEqual({ type: 'cron', cron: '30 9 * * *', tz: 'Europe/Madrid' });
    expect(toAutomationCreateInput({ ...defaults, name: 'Weekdays', triggerType: 'cron', cronPreset: 'weekdays', atTime: '09:30' }, '/repo').trigger)
      .toEqual({ type: 'cron', cron: '30 9 * * 1-5', tz: 'Europe/Madrid' });
    expect(toAutomationCreateInput({ ...defaults, name: 'Weekly', triggerType: 'cron', cronPreset: 'weekly', weekday: '0', atTime: '09:30' }, '/repo').trigger)
      .toEqual({ type: 'cron', cron: '30 9 * * 0', tz: 'Europe/Madrid' });
    expect(toAutomationCreateInput({ ...defaults, name: 'Custom', triggerType: 'cron', cronPreset: 'custom', cron: '15 8 * * 1-5' }, '/repo').trigger)
      .toEqual({ type: 'cron', cron: '15 8 * * 1-5', tz: 'Europe/Madrid' });
  });

  it('maps prompt, shell and Code Mode actions without creating local execution state', () => {
    expect(toAutomationCreateInput({ ...defaults, name: 'Prompt', prompt: 'Review changes' }, '/repo').action)
      .toEqual({ type: 'prompt', prompt: 'Review changes' });
    expect(toAutomationCreateInput({ ...defaults, name: 'Subagent', delivery: 'subagent', creatorSessionId: 'ses_owner', subagent: 'reviewer' }, '/repo').action)
      .toEqual({ type: 'prompt', prompt: '', to: { subagent: 'reviewer' } });
    expect(toAutomationCreateInput({ ...defaults, name: 'Shell', actionType: 'shell', command: 'git status' }, '/repo').action)
      .toEqual({ type: 'shell', command: 'git status' });
    expect(toAutomationCreateInput({ ...defaults, name: 'Code', actionType: 'code', code: 'return { ok: true }', args: '{"mode":"check"}' }, '/repo').action)
      .toEqual({ type: 'code', code: 'return { ok: true }', args: { mode: 'check' } });
  });

  it('requires valid user-entered fields before mapping a request', () => {
    expect(automationDraftSchema.safeParse({ ...defaults, name: '  ', prompt: 'x' }).success).toBe(false);
    expect(automationDraftSchema.safeParse({ ...defaults, name: 'Valid', prompt: 'x', triggerType: 'every', intervalValue: '0' }).success).toBe(false);
    expect(automationDraftSchema.safeParse({ ...defaults, name: 'Valid', actionType: 'code', code: 'return true', args: '{' }).success).toBe(false);
  });

  it('passes expiration as an optional native value', () => {
    expect(toAutomationCreateInput({ ...defaults, name: 'Expires', expiresEnabled: true, expireDate: '2026-12-04', expireTime: '18:00' }, '/repo'))
      .toMatchObject({ expires: '2026-12-04T18:00' });
    expect(toAutomationCreateInput({ ...defaults, name: 'No expiration' }, '/repo')).not.toHaveProperty('expires');
  });
});
