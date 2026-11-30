import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';

import { formatSendErrorDetails } from '@/features/chat/model/send-error-details';

const t = ((key: string, options?: Record<string, unknown>) => options
  ? `${key}:${Object.values(options).join(',')}`
  : key) as unknown as TFunction;

describe('send error details', () => {
  it('includes the session, server, model, time and named attachments', () => {
    const details = formatSendErrorDetails({
      message: 'stream failed',
      occurredAt: 1_700_000_000_000,
      now: 1_800_000_000_000,
      sessionId: 'ses_1',
      serverUrl: 'https://code.example.com',
      modelId: 'gpt-4.1',
      attachments: [{ filename: 'shot.png' }, { mime: 'audio/wav' }, {}],
      t,
    });

    expect(details).toContain('chat:view.sendError.error:stream failed');
    expect(details).toContain('2023-11-14T22:13:20.000Z');
    expect(details).toContain('chat:view.sendError.session:ses_1');
    expect(details).toContain('chat:view.sendError.server:https://code.example.com');
    expect(details).toContain('chat:view.sendError.model:gpt-4.1');
    expect(details).toContain('shot.png, audio/wav, chat:view.sendError.unnamed');
  });

  it('falls back to the current time and explicit unknown values', () => {
    const details = formatSendErrorDetails({
      message: 'nope',
      now: 1_800_000_000_000,
      serverUrl: 'https://code.example.com',
      attachments: [],
      t,
    });

    expect(details).toContain('2027-01-15T08:00:00.000Z');
    expect(details).toContain('chat:view.sendError.session:chat:view.sendError.unknown');
    expect(details).toContain('chat:view.sendError.model:chat:view.sendError.unknown');
    expect(details).toContain('chat:view.sendError.attachments:chat:view.sendError.none');
  });
});
