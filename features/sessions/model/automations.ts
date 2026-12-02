import type { TFunction } from 'i18next';

import type { AutomationSummary, AutomationTrigger } from '@/shared/protocol/services/automation-service';

export type AutomationTranslator = TFunction<'chat'>;

export function describeAutomationTrigger(trigger: AutomationTrigger, t: AutomationTranslator) {
  switch (trigger.type) {
    case 'at': return `${t('automations.triggerAt', { time: trigger.at })}${trigger.tz ? ` · ${t('automations.tz', { tz: trigger.tz })}` : ''}`;
    case 'every': return `${t('automations.triggerEvery', { every: trigger.every })}${trigger.tz ? ` · ${t('automations.tz', { tz: trigger.tz })}` : ''}`;
    case 'cron': return `${t('automations.triggerCron', { cron: trigger.cron })}${trigger.tz ? ` · ${t('automations.tz', { tz: trigger.tz })}` : ''}`;
    case 'event': return t('automations.triggerEvent', { server: trigger.server, event: trigger.event });
  }
}

export function automationCanToggle(automation: Pick<AutomationSummary, 'status'>) {
  return automation.status !== 'done';
}

export function scopeAutomations(rows: AutomationSummary[], project?: { projectId?: string; directory: string }) {
  return project ? rows.filter((row) => project.projectId
    ? row.projectId === project.projectId : row.directory === project.directory) : rows;
}

export function missionAutomationCount(groups: readonly { state: string; rows: readonly AutomationSummary[] }[]) {
  const count = groups.reduce((total, { rows }) => total + rows.filter(({ status }) => status === 'active').length, 0);
  const known = groups.some(({ state }) => state === 'ready')
    && groups.every(({ state }) => state === 'ready' || state === 'unsupported' || state === 'disabled');
  return count || known ? count : '—';
}
