import type { SessionMessageRecord } from '@/shared/presentation/format';
import type { Part, ToolPart } from '@/shared/protocol/opencode/types';
import { stringField } from '@/shared/protocol/opencode/v2/fields';
import { toFileDetail } from '@/shared/protocol/opencode/v2/mappers';

import type { LiveTranscriptMessage } from './live-transcript';

type LiveTool = LiveTranscriptMessage['tools'][number];

function contentText(content: unknown[] | undefined) {
  return (content ?? []).map((item) => {
    if (!item || typeof item !== 'object') return '';
    const record = item as Record<string, unknown>;
    if (record.type === 'text') return stringField(record.text);
    if (record.type === 'file') return `[file] ${stringField(record.uri)}`;
    return '';
  }).filter(Boolean).join('\n');
}

function toolPart(message: LiveTranscriptMessage, entry: LiveTool): ToolPart {
  const base = {
    id: `${message.messageID}-tool-${entry.id}`,
    sessionID: message.sessionID,
    messageID: message.messageID,
    type: 'tool' as const,
    callID: entry.id,
    tool: entry.name,
    metadata: entry.metadata,
  };
  if (entry.status === 'completed') {
    return {
      ...base,
      state: {
        status: 'completed',
        input: entry.input,
        output: contentText(entry.content),
        title: entry.name,
        metadata: entry.metadata,
        attachments: (entry.content ?? []).filter((item) => item && typeof item === 'object' && (item as Record<string, unknown>).type === 'file')
          .map((file, index) => ({ ...toFileDetail(file), id: `${message.messageID}-tool-file-${index}`, sessionID: message.sessionID, messageID: message.messageID })),
      },
    };
  }
  if (entry.status === 'error') {
    return {
      ...base,
      state: { status: 'error', input: entry.input, error: entry.error || 'Tool failed', metadata: entry.metadata },
    };
  }
  return {
    ...base,
    state: { status: 'running', input: entry.input, title: entry.name, metadata: entry.metadata },
  };
}

export function liveTranscriptRecord(message: LiveTranscriptMessage): SessionMessageRecord {
  const parts: Part[] = message.order.map((item): Part => {
    if (item.kind === 'text') {
      const ordinal = Number(item.key);
      return {
        id: `${message.messageID}-text-${item.key}`,
        sessionID: message.sessionID,
        messageID: message.messageID,
        type: 'text',
        text: message.text.find((entry) => entry.ordinal === ordinal)?.text ?? '',
      };
    }
    if (item.kind === 'reasoning') {
      const ordinal = Number(item.key);
      return {
        id: `${message.messageID}-reasoning-${item.key}`,
        sessionID: message.sessionID,
        messageID: message.messageID,
        type: 'reasoning',
        text: message.reasoning.find((entry) => entry.ordinal === ordinal)?.text ?? '',
      };
    }
    return toolPart(message, message.tools.find((entry) => entry.id === item.key)!);
  });
  if (message.snapshotFiles.length) {
    parts.push({ id: `${message.messageID}-patch`, sessionID: message.sessionID, messageID: message.messageID, type: 'patch', files: message.snapshotFiles });
  }
  if (message.retry) {
    parts.push({
      id: `${message.messageID}-retry`,
      sessionID: message.sessionID,
      messageID: message.messageID,
      type: 'retry',
      attempt: message.retry.attempt,
      error: { name: 'SessionError', data: { message: message.retry.message } },
    });
  }
  if (message.tokens || message.cost > 0) {
    const tokens = message.tokens ?? { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } };
    parts.push({
      id: `${message.messageID}-step-finish`,
      sessionID: message.sessionID,
      messageID: message.messageID,
      type: 'step-finish',
      reason: message.finish ?? 'stop',
      ...(message.snapshotFiles.length ? { snapshot: message.snapshotFiles[message.snapshotFiles.length - 1] } : {}),
      cost: message.cost,
      tokens,
    });
  }
  return {
    info: {
      id: message.messageID,
      sessionID: message.sessionID,
      role: 'assistant',
      time: { created: message.created },
      providerID: message.model?.providerID ?? '',
      modelID: message.model?.id ?? '',
      ...(message.model?.variant ? { variant: message.model.variant } : {}),
      ...(message.error ? { error: message.error } : {}),
    },
    parts,
  };
}
