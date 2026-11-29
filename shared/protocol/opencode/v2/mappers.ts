import type { SessionMessageRecord } from '@/shared/presentation/format/types';
import type { Part, ToolPart } from '@/shared/protocol/opencode/types';
import type { PendingQuestionPrompt, PendingQuestionRequest } from '@/shared/protocol/opencode/client';
import { extractErrorMessage, numberField, stringField } from '@/shared/protocol/opencode/v2/fields';
import { metadataForDisplay, parseQuoteComments } from '@/shared/protocol/opencode/prompt-composition';
import type { V2Context, V2Form, V2Message, V2Permission } from '@/shared/protocol/opencode/v2/shared';

export function toFileDetail(file: unknown) {
  const record = (file ?? {}) as Record<string, unknown>;
  const source = (record.source ?? {}) as Record<string, unknown>;
  const mime = stringField(record.mime, 'application/octet-stream');
  return {
    type: 'file' as const,
    mime,
    filename: stringField(record.name, 'Attachment'),
    url: typeof record.data === 'string'
      ? `data:${mime};base64,${record.data}`
      : stringField(record.uri, stringField(source.uri)),
  };
}

function toolContentToText(content: unknown): string {
  if (!Array.isArray(content)) return '';
  return content
    .map((item) => {
      if (item && typeof item === 'object' && 'type' in item) {
        const record = item as Record<string, unknown>;
        if (record.type === 'text') return stringField(record.text);
        if (record.type === 'file') return `[file] ${stringField(record.uri)}`;
      }
      return '';
    })
    .filter(Boolean)
    .join('\n');
}

function toToolDetail(messageId: string, sessionID: string, index: number, tool: Record<string, unknown>): ToolPart {
  const state = (tool.state ?? {}) as Record<string, unknown>;
  const status = stringField(state.status, 'running');
  const input = state.input && typeof state.input === 'object' ? state.input as Record<string, unknown> : {};
  const base = {
    id: `${messageId}-tool-${stringField(tool.id, String(index))}`,
    sessionID,
    messageID: messageId,
    type: 'tool' as const,
    callID: stringField(tool.id, String(index)),
    tool: stringField(tool.name, 'tool'),
    metadata: state.metadata as Record<string, unknown> | undefined,
  };

  if (status === 'completed') {
    return {
      ...base,
      state: {
        status: 'completed',
        input,
        output: toolContentToText(state.content),
        attachments: Array.isArray(state.content) ? state.content.filter((item) => item?.type === 'file').map((file, fileIndex) => ({ ...toFileDetail(file), id: `${messageId}-tool-file-${fileIndex}`, sessionID, messageID: messageId })) : [],
        title: stringField(state.title, stringField(tool.name, 'tool')),
        metadata: state.metadata as Record<string, unknown> | undefined,
      },
    };
  }

  if (status === 'error') {
    return {
      ...base,
      state: {
        status: 'error',
        input,
        error: extractErrorMessage(state.error),
        metadata: state.metadata as Record<string, unknown> | undefined,
      },
    };
  }

  return {
    ...base,
    state: {
      status: 'running',
      input,
      title: stringField(state.title, stringField(tool.name, 'tool')),
      metadata: state.metadata as Record<string, unknown> | undefined,
    },
  };
}

// Harness prompt context is one tagged wrapper; its tag name is not a stable
// contract, the shape is. Instruction loads carry metadata instead.
// shortcut: prompt context sent as unwrapped plain text would still render;
// replace with a display flag when exposed.
const WRAPPER_ONLY = /^<([a-z][a-z0-9:_-]*)(?:\s[^>]*)?>[\s\S]*<\/\1>$/i;

export function isInternalSyntheticNotice(input: { metadata?: Record<string, unknown>; text?: string }) {
  const text = (input.text ?? '').trim();
  return Boolean(input.metadata?.instruction) || (text.startsWith('<') && WRAPPER_ONLY.test(text));
}

// A plugin may post a command report as a user message with its own metadata.
// OpenCode composer prompts carry `displayText`; plugin reports do not.
export function isServerNoticeMetadata(metadata?: Record<string, unknown>) {
  return Boolean(metadata && Object.keys(metadata).length > 0 && !('displayText' in metadata));
}

type NoticeSource = 'shell' | 'subagent';

// Background shell and subagent completions are model-facing notices. Their text
// is a server-owned wrapper around the content; the transcript uses the
// structured metadata instead of rendering the markup.
function syntheticNoticeSource(text: string, metadata?: Record<string, unknown>): NoticeSource | undefined {
  const source = stringField(metadata?.source);
  if (source === 'shell' || source === 'subagent') return source;
  const markup = text.trimStart();
  if (markup.startsWith('<shell')) return 'shell';
  if (markup.startsWith('<subagent')) return 'subagent';
  return undefined;
}

function noticeBody(text: string, tag: NoticeSource) {
  const open = text.indexOf(`<${tag}`);
  const close = text.lastIndexOf(`</${tag}>`);
  if (open === -1 || close <= open) return '';
  const end = text.indexOf('>', open);
  return end === -1 ? '' : text.slice(end + 1, close).trim();
}

function noticeAttribute(text: string, name: string) {
  return text.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];
}

function shellNoticePart(message: V2Message, sessionID: string, text: string, metadata: Record<string, unknown> | undefined, description: string): ToolPart {
  const rawState = stringField(metadata?.state, noticeAttribute(text, 'state') ?? 'completed');
  const command = description.trim() || noticeAttribute(text, 'command')?.trim() || 'Shell';
  const body = noticeBody(text, 'shell');
  const exit = typeof metadata?.exit === 'number' ? metadata.exit : undefined;
  const failed = (rawState !== 'completed' && rawState !== 'running')
    || metadata?.timeout === true
    || metadata?.killed === true
    || (exit !== undefined && exit !== 0);
  const stateMetadata = { ...(metadata ?? {}), notice: true };
  return {
    id: `${message.id}-shell-notice`,
    sessionID,
    messageID: message.id,
    type: 'tool',
    callID: message.id,
    tool: 'shell',
    state: rawState === 'running'
      ? { status: 'running', input: { command }, title: command, metadata: stateMetadata }
      : failed
        ? { status: 'error', input: { command }, error: body || 'Shell failed', metadata: stateMetadata }
        : { status: 'completed', input: { command }, output: body, title: command, metadata: stateMetadata },
  };
}

function subagentNoticePart(message: V2Message, sessionID: string, text: string, metadata: Record<string, unknown> | undefined, description: string): ToolPart {
  const rawState = stringField(metadata?.state, noticeAttribute(text, 'state') ?? 'completed');
  const childID = stringField(metadata?.childID, noticeAttribute(text, 'sessionID') ?? '');
  const agent = stringField(metadata?.agent);
  const task = description.trim() || noticeAttribute(text, 'description')?.trim() || '';
  const status = rawState === 'error'
    ? 'failed'
    : rawState === 'cancelled'
      ? 'cancelled'
      : rawState === 'running'
        ? 'running'
        : 'completed';
  return {
    id: `${message.id}-subagent-notice`,
    sessionID,
    messageID: message.id,
    type: 'tool',
    callID: message.id,
    tool: 'subagent',
    state: {
      status: 'completed',
      input: { ...(agent ? { agent } : {}), ...(task ? { description: task } : {}) },
      output: noticeBody(text, 'subagent'),
      title: task || agent || 'subagent',
      metadata: { ...(childID ? { sessionID: childID } : {}), status, ...(agent ? { agent } : {}), ...(task ? { description: task } : {}), notice: true },
    },
  };
}

export function toMessageRecord(message: V2Message, sessionID: string): SessionMessageRecord | undefined {
  const type = stringField(message.type);
  const time = message.time as Record<string, unknown> | undefined;
  const created = numberField(time?.created);
  const baseInfo = { id: message.id, sessionID, time: { created, ...(typeof time?.completed === 'number' ? { completed: time.completed } : {}) } };

  if (type === 'user') {
    const parts: Part[] = [];
    const metadata = (message as Record<string, unknown>).metadata as Record<string, unknown> | undefined;
    const quotes = parseQuoteComments(metadata);
    const text = quotes.length
      ? metadataForDisplay(metadata, stringField((message as Record<string, unknown>).text))
      : stringField((message as Record<string, unknown>).text);
    if (text) {
      parts.push({ id: `${message.id}-text-0`, sessionID, messageID: message.id, type: 'text', text });
    }
    const files = (message as Record<string, unknown>).files;
    if (Array.isArray(files)) {
      files.forEach((file, index) => {
        // Context mentions are serialized as user files by the prompt API. They
        // stay in the prompt text and must not render as uploaded attachments.
        if (file && typeof file === 'object' && 'mention' in file) return;
        parts.push({
          id: `${message.id}-file-${index}`,
          sessionID,
          messageID: message.id,
          ...toFileDetail(file),
        });
      });
    }
    if (isServerNoticeMetadata(metadata)) {
      return { info: { ...baseInfo, role: 'assistant', providerID: '', modelID: '', synthetic: true, noticeKind: 'plugin' }, parts };
    }
    return { info: { ...baseInfo, role: 'user' }, parts, ...(quotes.length ? { quotes } : {}) };
  }

  if (type === 'assistant') {
    const content = Array.isArray((message as Record<string, unknown>).content) ? (message as Record<string, unknown>).content as unknown[] : [];
    const parts: Part[] = content.map((raw, index) => {
      const part = (raw ?? {}) as Record<string, unknown>;
      const partType = stringField(part.type);
      if (partType === 'text') {
        return { id: `${message.id}-text-${index}`, sessionID, messageID: message.id, type: 'text', text: stringField(part.text) };
      }
      if (partType === 'reasoning') {
        return { id: `${message.id}-reasoning-${index}`, sessionID, messageID: message.id, type: 'reasoning', text: stringField(part.text) };
      }
      return toToolDetail(message.id, sessionID, index, part);
    });

    const snapshot = (message as Record<string, unknown>).snapshot as { files?: string[] } | undefined;
    if (snapshot?.files?.length) parts.push({ id: `${message.id}-patch`, sessionID, messageID: message.id, type: 'patch', files: snapshot.files });
    const model = (message as Record<string, unknown>).model as Record<string, unknown> | undefined;
    const modelVariant = stringField(model?.variant);
    const tokens = (message as Record<string, unknown>).tokens as Record<string, unknown> | undefined;
    const cost = numberField((message as Record<string, unknown>).cost);
    const finish = stringField((message as Record<string, unknown>).finish, 'stop');
    const error = (message as Record<string, unknown>).error as Record<string, unknown> | undefined;
    const retry = (message as Record<string, unknown>).retry as Record<string, unknown> | undefined;

    // V2 keeps the automatic-retry state on the assistant message rather than
    // as a part. Surface it as a `retry` part so the transcript shows the same
    // "Retry N" detail the TUI does while the server retries.
    if (retry) {
      parts.push({
        id: `${message.id}-retry`,
        sessionID,
        messageID: message.id,
        type: 'retry',
        attempt: numberField(retry.attempt),
        error: { name: 'SessionError', data: { message: extractErrorMessage(retry.error) } },
      });
    }

    if (tokens || typeof (message as Record<string, unknown>).cost === 'number') {
    parts.push({
      id: `${message.id}-step-finish`,
      sessionID,
      messageID: message.id,
      type: 'step-finish',
      reason: finish,
      cost,
      tokens: {
        input: numberField(tokens?.input),
        output: numberField(tokens?.output),
        reasoning: numberField(tokens?.reasoning),
        cache: {
          read: numberField((tokens?.cache as Record<string, unknown> | undefined)?.read),
          write: numberField((tokens?.cache as Record<string, unknown> | undefined)?.write),
        },
      },
    });
    }

    return {
      info: {
        ...baseInfo,
        role: 'assistant',
        providerID: stringField(model?.providerID),
        modelID: stringField(model?.id),
        ...(modelVariant ? { variant: modelVariant } : {}),
        error: error ? { name: stringField(error.name, 'SessionError'), data: { message: extractErrorMessage(error) } } : undefined,
      },
      parts,
    };
  }

  if (type === 'synthetic') {
    const record = message as Record<string, unknown>;
    const text = stringField(record.text);
    const metadata = record.metadata as Record<string, unknown> | undefined;
    const source = syntheticNoticeSource(text, metadata);
    if (source) {
      const description = stringField(record.description);
      return {
        info: { ...baseInfo, role: 'assistant', providerID: '', modelID: '', synthetic: true },
        parts: [source === 'shell'
          ? shellNoticePart(message, sessionID, text, metadata, description)
          : subagentNoticePart(message, sessionID, text, metadata, description)],
      };
    }
    if (isInternalSyntheticNotice({ metadata, text })) {
      // Keep the record in the paginated window so inbox notices still resolve
      // as delivered, but render nothing.
      return { info: { ...baseInfo, role: 'assistant', providerID: '', modelID: '' }, parts: [] };
    }
    return {
      info: { ...baseInfo, role: 'assistant', providerID: '', modelID: '', synthetic: true },
      parts: text ? [{ id: `${message.id}-text-0`, sessionID, messageID: message.id, type: 'text', text }] : [],
    };
  }

  if (type === 'shell') {
    const record = message as Record<string, unknown>;
    const status = stringField(record.status, 'running');
    const command = stringField(record.command);
    const shellID = stringField(record.shellID);
    const output = record.output && typeof record.output === 'object' ? record.output as Record<string, unknown> : {};
    const outputText = stringField(output.output);
    const exit = numberField(record.exit);
    const started = numberField((record.time as Record<string, unknown> | undefined)?.created, created);
    const completedAt = numberField((record.time as Record<string, unknown> | undefined)?.completed);
    const base = {
      id: `${message.id}-shell`,
      sessionID,
      messageID: message.id,
      type: 'tool' as const,
      callID: shellID || message.id,
      tool: 'shell',
      state: { input: { command }, title: 'Shell', metadata: { ...(shellID ? { shellID } : {}), shellRecord: true } },
    };
    const part: ToolPart = status === 'running'
      ? { ...base, state: { ...base.state, status: 'running', time: { start: started } } }
      : status === 'exited' && exit === 0
        ? { ...base, state: { ...base.state, status: 'completed', output: outputText, time: { start: started, end: completedAt || started } } }
        : { ...base, state: { ...base.state, status: 'error', error: outputText || `Shell exited with code ${exit}.`, time: { start: started, end: completedAt || started } } };
    return { info: { ...baseInfo, role: 'assistant', providerID: '', modelID: '' }, parts: [part] };
  }

  if (type.startsWith('compaction')) {
    const record = message as Record<string, unknown>;
    const tokens = record.tokens && typeof record.tokens === 'object' ? record.tokens as Record<string, unknown> : undefined;
    const status = record.status === 'running' || record.status === 'failed' ? record.status : 'completed';
    return {
      info: { ...baseInfo, role: 'assistant', providerID: '', modelID: '' },
      parts: [{
        id: `${message.id}-compaction`,
        sessionID,
        messageID: message.id,
        type: 'compaction',
        auto: stringField(record.reason) === 'auto',
        status,
        ...(tokens ? { inputTokens: numberField(tokens.input), outputTokens: numberField(tokens.output) } : {}),
      }],
    };
  }

  // Keep native timeline markers in the paginated window even when hidden by the UI.
  return { info: { ...baseInfo, role: 'assistant', providerID: '', modelID: '' }, parts: [] };
}

export function mapPermission(permission: V2Permission, ctx?: V2Context): import('@/shared/protocol/opencode/client').PendingPermissionRequest {
  ctx?.permissionSession.set(permission.id, permission.sessionID);
  const source = permission.source as Record<string, unknown> | undefined;
  return {
    id: permission.id,
    sessionID: permission.sessionID,
    permission: permission.action,
    patterns: permission.resources,
    metadata: permission.metadata ?? {},
    always: permission.save ?? [],
    tool: source && source.type === 'tool' ? { messageID: stringField(source.messageID), callID: stringField(source.id, permission.id) } : undefined,
  };
}

export function mapSavedPermission(permission: {
  id: string;
  action: string;
  resource: string;
  time?: { created?: number };
}): { id: string; action: string; resource: string; createdAt?: number } {
  return {
    id: stringField(permission.id),
    action: stringField(permission.action),
    resource: stringField(permission.resource),
    ...(typeof permission.time?.created === 'number' ? { createdAt: permission.time.created } : {}),
  };
}

export function formToQuestion(form: V2Form, ctx?: V2Context): PendingQuestionRequest {
  ctx?.formSession.set(form.id, form);
  const fields = Array.isArray(form.fields) ? form.fields : [];
  return {
    id: form.id,
    sessionID: form.sessionID,
    title: stringField(form.title) || undefined,
    questions: fields.map((field) => {
      const record = field as Record<string, unknown>;
      const options = Array.isArray(record.options) ? record.options : [];
      const type = stringField(record.type) as PendingQuestionPrompt['type'];
      const when = Array.isArray(record.when)
        ? record.when.flatMap((entry) => {
            if (!entry || typeof entry !== 'object') {
              return [];
            }
            const condition = entry as Record<string, unknown>;
            const key = stringField(condition.key);
            if (!key) {
              return [];
            }
            const value = condition.value;
            return [{
              key,
              op: condition.op === 'neq' ? 'neq' as const : 'eq' as const,
              value: typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? value : '',
            }];
          })
        : undefined;
      const defaultValue = record.default;
      return {
        header: stringField(record.title, stringField(record.key)),
        question: stringField(record.description) || stringField(record.title) || stringField(record.key),
        key: stringField(record.key) || undefined,
        options: options.map((option) => {
          const item = (option ?? {}) as Record<string, unknown>;
          const label = stringField(item.label);
          return {
            label,
            description: stringField(item.description) || undefined,
            value: stringField(item.value) || label,
          };
        }),
        multiple: type === 'multiselect',
        custom: record.custom === true || options.length === 0,
        type,
        required: record.required === true,
        placeholder: stringField(record.placeholder) || undefined,
        defaultValue: typeof defaultValue === 'string' || typeof defaultValue === 'number' || typeof defaultValue === 'boolean'
          ? defaultValue
          : undefined,
        url: stringField(record.url) || undefined,
        when,
      };
    }),
  };
}

function resolveOptionValue(record: Record<string, unknown>, raw: string): string {
  const options = Array.isArray(record.options) ? record.options : [];
  const match = options.find((option) => {
    const item = (option ?? {}) as Record<string, unknown>;
    return stringField(item.label) === raw || stringField(item.value) === raw;
  });
  if (!match) {
    return raw;
  }
  const item = match as Record<string, unknown>;
  return stringField(item.value) || stringField(item.label) || raw;
}

export function toAnswer(form: V2Form, answers: unknown): Record<string, string | number | boolean | string[]> {
  const fields = Array.isArray(form.fields) ? form.fields : [];
  const list = Array.isArray(answers) ? answers : [];
  const answer: Record<string, string | number | boolean | string[]> = {};
  fields.forEach((field, index) => {
    const record = field as Record<string, unknown>;
    const key = stringField(record.key, String(index));
    const value = list[index];
    const type = stringField(record.type);

    if (type === 'multiselect') {
      const selected = Array.isArray(value) ? value.map((item) => String(item)) : value === undefined || value === null ? [] : [String(value)];
      answer[key] = selected.map((item) => resolveOptionValue(record, item));
      return;
    }

    const raw = Array.isArray(value)
      ? value.length > 0 ? String(value[0]) : ''
      : value === undefined || value === null ? '' : String(value);
    const resolved = resolveOptionValue(record, raw);
    if (type === 'number' || type === 'integer') {
      const numeric = Number(resolved);
      answer[key] = resolved !== '' && Number.isFinite(numeric) ? numeric : resolved;
      return;
    }

    if (type === 'boolean') {
      answer[key] = resolved === 'true' || resolved === '1' || resolved === 'yes' || resolved === 'on';
      return;
    }

    answer[key] = resolved;
  });
  return answer;
}
