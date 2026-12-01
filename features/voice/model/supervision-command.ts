export type VoiceSupervisionCommand =
  | { type: 'list-active' }
  | { type: 'switch'; name: string }
  | { type: 'delegate'; name: string; instruction: string }
  | { type: 'read-latest'; name: string }
  | { type: 'status'; name: string }
  | { type: 'return-to-target' };

export type VoiceSupervisionTemplates = {
  listActive: string;
  whichWorking: string;
  switchSession: string;
  delegate: string;
  delegateSession: string;
  readLatest: string;
  status: string;
  returnToTarget: string;
};

export type VoiceSupervisionResult =
  | { kind: 'response'; text: string; switchTargetId?: string }
  | { kind: 'delegation'; targetSessionId: string; targetTitle: string }
  | { kind: 'unavailable'; text: string };

export type VoiceSupervisionTranslate = (key: string, options?: Record<string, unknown>) => string;

function templateMatch(text: string, template: string, fields: string[]) {
  const names = new Set(fields);
  const parts = template.split(/\{\{(session|instruction)\}\}/g);
  if (parts.some((part, index) => index % 2 === 1 && !names.has(part))) return;
  const captures: string[] = [];
  const pattern = parts.map((part, index) => {
    if (index % 2 === 0) return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    captures.push(part);
    return part === 'instruction' ? '(.+)' : '(.+?)';
  }).join('');
  const match = new RegExp(`^\\s*${pattern}[?.!！。？؟।]*\\s*$`, 'i').exec(text);
  if (!match) return;
  return Object.fromEntries(captures.map((field, index) => [field, match[index + 1]?.trim() ?? '']));
}

/** Parse only complete, localized command forms. A miss remains an ordinary prompt. */
export function parseVoiceSupervisionCommand(text: string, templates: VoiceSupervisionTemplates): VoiceSupervisionCommand | undefined {
  const normalized = text.trim();
  if (!normalized) return;
  if (templateMatch(normalized, templates.listActive, [])) return { type: 'list-active' };
  if (templateMatch(normalized, templates.whichWorking, [])) return { type: 'list-active' };
  const switched = templateMatch(normalized, templates.switchSession, ['session']);
  if (switched?.session) return { type: 'switch', name: switched.session };
  const delegated = templateMatch(normalized, templates.delegateSession, ['session', 'instruction'])
    ?? templateMatch(normalized, templates.delegate, ['session', 'instruction']);
  if (delegated?.session && delegated.instruction) {
    return { type: 'delegate', name: delegated.session, instruction: delegated.instruction };
  }
  const read = templateMatch(normalized, templates.readLatest, ['session']);
  if (read?.session) return { type: 'read-latest', name: read.session };
  const status = templateMatch(normalized, templates.status, ['session']);
  if (status?.session) return { type: 'status', name: status.session };
  if (templateMatch(normalized, templates.returnToTarget, [])) return { type: 'return-to-target' };
  return undefined;
}

export function normalizeVoiceSessionName(value: string, locale?: string) {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase(locale);
}

export function resolveVoiceSession<T extends { id: string; title?: string; directory?: string; time?: { archived?: number } }>(
  sessions: readonly T[],
  name: string,
  options: { locale?: string; projectPath?: string } = {},
): { kind: 'match'; session: T } | { kind: 'ambiguous'; sessions: T[] } | { kind: 'missing' } {
  const needle = normalizeVoiceSessionName(name, options.locale);
  const available = sessions.filter((session) => !session.time?.archived);
  const idMatches = available.filter((session) => session.id === name.trim());
  if (idMatches.length === 1) return { kind: 'match', session: idMatches[0] };
  if (idMatches.length > 1) return { kind: 'ambiguous', sessions: idMatches };
  const matches = available.filter((session) => session.title && normalizeVoiceSessionName(session.title, options.locale) === needle);
  if (options.projectPath) {
    const local = matches.filter((session) => !session.directory || session.directory === options.projectPath);
    if (local.length === 1) return { kind: 'match', session: local[0] };
    if (local.length > 1) return { kind: 'ambiguous', sessions: local };
  }
  if (matches.length === 1) return { kind: 'match', session: matches[0] };
  if (matches.length > 1) return { kind: 'ambiguous', sessions: matches };
  return { kind: 'missing' };
}

export function describeVoiceSessionStatus(input: {
  status?: { type: string };
  needsAttention?: boolean;
}) {
  if (input.needsAttention) return 'needs-attention';
  if (!input.status) return 'unknown';
  if (input.status.type === 'idle') return 'idle';
  if (input.status.type === 'retry') return 'retrying';
  return 'working';
}
