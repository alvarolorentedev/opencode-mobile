import type { TFunction } from 'i18next';

type NamedAttachment = { filename?: string; mime?: string };

// Diagnostic text copied from the send-error card. Kept pure so the fallback
// naming and timestamp rules are testable without the chat controller.
export function formatSendErrorDetails(input: {
  message: string;
  occurredAt?: number;
  now: number;
  sessionId?: string;
  serverUrl: string;
  modelId?: string;
  attachments: readonly NamedAttachment[];
  t: TFunction;
}) {
  const { t } = input;
  return [
    t('chat:view.sendError.title'),
    t('chat:view.sendError.error', { message: input.message }),
    t('chat:view.sendError.time', { time: new Date(input.occurredAt || input.now).toISOString() }),
    t('chat:view.sendError.session', { session: input.sessionId || t('chat:view.sendError.unknown') }),
    t('chat:view.sendError.server', { server: input.serverUrl }),
    t('chat:view.sendError.model', { model: input.modelId || t('chat:view.sendError.unknown') }),
    t('chat:view.sendError.attachments', { attachments: input.attachments.map((attachment) => attachment.filename || attachment.mime || t('chat:view.sendError.unnamed')).join(', ') || t('chat:view.sendError.none') }),
  ].join('\n');
}
