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
