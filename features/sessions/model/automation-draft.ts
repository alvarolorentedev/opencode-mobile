import { z } from 'zod';

import type { AutomationCreateInput } from '@/shared/protocol/services/automation-service';

export const automationDraftSchema = z.object({
  name: z.string().trim().min(1),
  actionType: z.enum(['prompt', 'shell', 'code']),
  delivery: z.enum(['creator', 'session', 'subagent']),
  creatorSessionId: z.string(),
  targetSessionId: z.string(),
  subagent: z.string(),
  prompt: z.string(),
  command: z.string(),
  code: z.string(),
  args: z.string(),
  triggerType: z.enum(['at', 'every', 'cron']),
  atDate: z.string(),
  atTime: z.string(),
  intervalValue: z.string(),
  intervalUnit: z.enum(['seconds', 'minutes', 'hours', 'days']),
  cronPreset: z.enum(['daily', 'weekdays', 'weekly', 'custom']),
  weekday: z.string(),
  cron: z.string(),
  timezone: z.string(),
  expiresEnabled: z.boolean(),
  expireDate: z.string(),
  expireTime: z.string(),
}).superRefine((draft, context) => {
  const required = (key: keyof typeof draft, value: string) => {
    if (!value.trim()) context.addIssue({ code: 'custom', path: [key], message: 'required' });
  };
  required('name', draft.name);
  required('timezone', draft.timezone);
  if (draft.triggerType === 'at') {
    required('atDate', draft.atDate);
    required('atTime', draft.atTime);
  }
  if (draft.triggerType === 'every') {
    const interval = Number(draft.intervalValue);
    if (!Number.isInteger(interval) || interval <= 0) context.addIssue({ code: 'custom', path: ['intervalValue'], message: 'positiveInteger' });
  }
  if (draft.triggerType === 'cron' && draft.cronPreset === 'custom') required('cron', draft.cron);
  if (draft.actionType === 'prompt') {
    required('prompt', draft.prompt);
    if (draft.delivery !== 'session') required('creatorSessionId', draft.creatorSessionId);
    if (draft.delivery === 'session') required('targetSessionId', draft.targetSessionId);
    if (draft.delivery === 'subagent') required('subagent', draft.subagent);
  }
  if (draft.actionType === 'shell') {
    required('creatorSessionId', draft.creatorSessionId);
    required('command', draft.command);
  }
  if (draft.actionType === 'code') {
    required('creatorSessionId', draft.creatorSessionId);
    required('code', draft.code);
    if (draft.args.trim()) {
      try { JSON.parse(draft.args); }
      catch { context.addIssue({ code: 'custom', path: ['args'], message: 'invalidJson' }); }
    }
  }
  if (draft.expiresEnabled) {
    required('expireDate', draft.expireDate);
    required('expireTime', draft.expireTime);
  }
});

export type AutomationDraft = z.infer<typeof automationDraftSchema>;

export function automationCron(draft: AutomationDraft) {
  if (draft.cronPreset === 'custom') return draft.cron.trim();
  const [hour, minute] = draft.atTime.split(':').map(Number);
  const time = `${minute || 0} ${hour || 0}`;
  if (draft.cronPreset === 'daily') return `${time} * * *`;
  if (draft.cronPreset === 'weekdays') return `${time} * * 1-5`;
  return `${time} * * ${draft.weekday || '1'}`;
}

export function toAutomationCreateInput(draft: AutomationDraft, directory: string): AutomationCreateInput {
  const trigger = draft.triggerType === 'at'
    ? { type: 'at' as const, at: `${draft.atDate}T${draft.atTime}`, tz: draft.timezone }
    : draft.triggerType === 'every'
      ? { type: 'every' as const, every: `${Number(draft.intervalValue)} ${draft.intervalUnit}`, ...(draft.expiresEnabled ? { tz: draft.timezone } : {}) }
      : { type: 'cron' as const, cron: automationCron(draft), tz: draft.timezone };
  const action = draft.actionType === 'prompt'
    ? { type: 'prompt' as const, prompt: draft.prompt.trim(),
      ...(draft.delivery === 'session' ? { to: { session: draft.targetSessionId } }
        : draft.delivery === 'subagent' ? { to: { subagent: draft.subagent } } : {}) }
    : draft.actionType === 'shell'
      ? { type: 'shell' as const, command: draft.command.trim() }
      : { type: 'code' as const, code: draft.code.trim(), ...(draft.args.trim() ? { args: JSON.parse(draft.args) as unknown } : {}) };
  const creatorRequired = draft.actionType !== 'prompt' || draft.delivery !== 'session';
  return {
    name: draft.name.trim(), trigger, action,
    ...(creatorRequired ? { sessionID: draft.creatorSessionId } : { directory }),
    ...(draft.expiresEnabled ? { expires: `${draft.expireDate}T${draft.expireTime}` } : {}),
  } as AutomationCreateInput;
}

export function automationDraftDefaults(timezone: string, initialSessionId = ''): AutomationDraft {
  const now = new Date(Date.now() + 60 * 60_000);
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  return {
    name: '', actionType: 'prompt', delivery: 'creator', creatorSessionId: initialSessionId,
    targetSessionId: '', subagent: '', prompt: '', command: '', code: '', args: '', triggerType: 'at',
    atDate: date, atTime: time, intervalValue: '1', intervalUnit: 'hours', cronPreset: 'daily',
    weekday: '1', cron: '', timezone, expiresEnabled: false, expireDate: date, expireTime: time,
  };
}
