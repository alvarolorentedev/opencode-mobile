import { getMessageError, getToolBody, getToolCommand, getToolPresentation, getToolTitle } from '@/shared/presentation/format/tool';
import type { SessionMessageRecord, TranscriptDetail, TranscriptEntry } from '@/shared/presentation/format/types';
import type { ToolPart } from '@/shared/protocol/opencode/types';

const transcriptEntryCache = new WeakMap<SessionMessageRecord, TranscriptEntry>();

export function getTranscriptPartDetailId(messageId: string, partIndex: number) {
  return `${messageId}-${partIndex}`;
}

function partMetadata(part: ToolPart) {
  return {
    ...(part.metadata ?? {}),
    ...('metadata' in part.state && part.state.metadata ? part.state.metadata : {}),
  };
}

// A subagent call carries the child session in its metadata; completion notices
// reuse the same shape so both update one transcript chip.
function getSubagentDetail(part: ToolPart, id: string): Extract<TranscriptDetail, { kind: 'subagent' }> | undefined {
  const metadata = partMetadata(part);
  const rawSessionID = typeof metadata.sessionID === 'string' ? metadata.sessionID : metadata.sessionId;
  const sessionID = typeof rawSessionID === 'string' && rawSessionID.startsWith('ses') ? rawSessionID : undefined;
  if (!sessionID) return undefined;
  const input = part.state.input ?? {};
  const agent = typeof input.agent === 'string' ? input.agent : typeof metadata.agent === 'string' ? metadata.agent : undefined;
  const description = typeof input.description === 'string'
    ? input.description
    : typeof metadata.description === 'string'
      ? metadata.description
      : undefined;
  const raw = typeof metadata.status === 'string' ? metadata.status : undefined;
  const status: 'running' | 'completed' | 'failed' | 'cancelled' = raw === 'running'
    ? 'running'
    : raw === 'completed'
      ? 'completed'
      : raw === 'cancelled'
        ? 'cancelled'
        : raw === 'error' || raw === 'failed'
          ? 'failed'
          : part.state.status === 'error'
            ? 'failed'
            : part.state.status === 'running' || part.state.status === 'pending'
              ? 'running'
              : 'completed';
  return {
    id,
    kind: 'subagent',
    sessionID,
    status,
    ...(agent ? { agent } : {}),
    ...(description ? { description } : {}),
    ...(metadata.notice === true ? { notice: true } : {}),
  };
}

export function toTranscriptEntry(record: SessionMessageRecord): TranscriptEntry {
  const cached = transcriptEntryCache.get(record);
  if (cached) {
    return cached;
  }

  const textBlocks: string[] = [];
  const details: TranscriptDetail[] = [];

  record.parts.forEach((part, index) => {
    const id = getTranscriptPartDetailId(record.info.id, index);

    if (part.type === 'text') {
      const text = part.text.trim();
      if (text) {
        textBlocks.push(text);
      }
      return;
    }

    if (part.type === 'reasoning') {
      const text = part.text.trim();
      if (text) {
        const start = part.time?.start;
        const end = part.time?.end;
        details.push({
          id,
          kind: 'reasoning',
          label: 'Reasoning',
          body: text,
          ...(typeof start === 'number' && typeof end === 'number'
            ? { durationMs: Math.max(0, end - start) }
            : {}),
        });
      }
      return;
    }

    if (part.type === 'tool') {
      if (part.tool === 'subagent') {
        const subagent = getSubagentDetail(part, id);
        if (subagent) {
          details.push(subagent);
          return;
        }
      }
      const presentation = getToolPresentation(part);
      const metadata = partMetadata(part);
      const shellID = typeof metadata.shellID === 'string' ? metadata.shellID : undefined;
      details.push({
        id,
        kind: 'tool',
        tool: part.tool,
        command: getToolCommand(part),
        label: getToolTitle(part),
        body: getToolBody(part),
        status: part.state.status,
        ...presentation,
        ...(shellID ? { shellID } : {}),
        ...(metadata.notice === true ? { notice: true } : {}),
        ...(metadata.shellRecord === true ? { shellRecord: true } : {}),
      });
      if (part.state.status === 'completed') {
        part.state.attachments?.forEach((attachment, attachmentIndex) => {
          details.push({
            id: `${id}-attachment-${attachmentIndex}`,
            kind: 'file',
            label: attachment.filename || 'Tool attachment',
            body: attachment.mime || 'Attachment',
            uri: attachment.url,
            mime: attachment.mime,
            filename: attachment.filename,
            ...(attachment.bytes !== undefined ? { bytes: attachment.bytes } : {}),
            ...(attachment.width !== undefined ? { width: attachment.width } : {}),
            ...(attachment.height !== undefined ? { height: attachment.height } : {}),
          });
        });
      }
      return;
    }

    if (part.type === 'patch') {
      details.push({
        id,
        kind: 'patch',
        label: `Patch ${part.files.length} ${part.files.length === 1 ? 'file' : 'files'}`,
        body: part.files.join('\n'),
      });
      return;
    }

    if (part.type === 'file') {
      details.push({
        id,
        kind: 'file',
        label: part.filename || 'File attachment',
        body: part.mime || 'Attachment',
        uri: part.url,
        mime: part.mime,
        filename: part.filename,
        ...(part.bytes !== undefined ? { bytes: part.bytes } : {}),
        ...(part.width !== undefined ? { width: part.width } : {}),
        ...(part.height !== undefined ? { height: part.height } : {}),
      });
      return;
    }

    if (part.type === 'retry') {
      details.push({
        id,
        kind: 'retry',
        label: `Retry ${part.attempt}`,
        body: 'data' in part.error && part.error.data && 'message' in part.error.data ? String(part.error.data.message) : 'Request failed',
      });
      return;
    }

    if (part.type === 'compaction') {
      details.push({
        id,
        kind: 'compaction',
        status: part.status ?? 'completed',
        ...(part.inputTokens !== undefined ? { inputTokens: part.inputTokens } : {}),
        ...(part.outputTokens !== undefined ? { outputTokens: part.outputTokens } : {}),
      });
    }
  });

  const model = record.info.role === 'assistant' && record.info.providerID && record.info.modelID
    ? { providerID: record.info.providerID, modelID: record.info.modelID, ...(record.info.variant ? { variant: record.info.variant } : {}) }
    : undefined;
  const noticeKind = record.info.role === 'assistant' && record.info.synthetic
    ? record.info.noticeKind ?? 'server'
    : undefined;
  const entry: TranscriptEntry = {
    id: record.info.id,
    role: record.info.role,
    createdAt: record.info.time.created,
    text: textBlocks.join('\n\n').trim(),
    details,
    error: getMessageError(record),
    ...(record.quotes?.length ? { quotes: record.quotes } : {}),
    ...(noticeKind ? { notice: true, noticeKind } : {}),
    ...(model ? { model } : {}),
  };
  transcriptEntryCache.set(record, entry);
  return entry;
}
