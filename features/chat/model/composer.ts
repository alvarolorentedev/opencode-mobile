

// Composer parsing is deliberately independent of the wire format: the same
// draft may be edited for a long time before it becomes a prompt payload.

export type ComposerTrigger = {
  kind: 'command' | 'context';
  start: number;
  end: number;
  query: string;
};

/** Keep the exact name and argument bytes after the first separator. */
export function parseSlashCommand(text: string): { name: string; args: string } | undefined {
  const match = text.trimStart().match(/^\/(\S+)(?:\s([\s\S]*))?$/);
  return match ? { name: match[1], args: match[2] ?? '' } : undefined;
}

export function findComposerTrigger(text: string, cursor: number): ComposerTrigger | undefined {
  const position = Math.max(0, Math.min(cursor, text.length));
  let start = position;
  while (start > 0 && !/\s/.test(text[start - 1])) start -= 1;
  const token = text.slice(start, position);
  if (!token) return undefined;

  if (token.startsWith('/') && start === 0 && !/\s/.test(text.slice(0, position))) {
    return { kind: 'command', start, end: position, query: token.slice(1) };
  }

  if (token.startsWith('@') && (start === 0 || /\s/.test(text[start - 1]))) {
    return { kind: 'context', start, end: position, query: token.slice(1) };
  }

  return undefined;
}

/**
 * Session mentions may contain spaces. The normal trigger ends at the first
 * whitespace, so the sessions group uses a wider span from the last `@` on the
 * line. The caller only shows it when the span matches an eligible title, which
 * keeps ordinary prose from opening the panel.
 */
export function findSessionMentionTrigger(text: string, cursor: number) {
  const position = Math.max(0, Math.min(cursor, text.length));
  const lineStart = text.lastIndexOf('\n', position - 1) + 1;
  const at = text.lastIndexOf('@', position - 1);
  if (at < lineStart || (at > 0 && !/\s/.test(text[at - 1]))) return undefined;
  const query = text.slice(at + 1, position);
  if (!query || query.length > 80 || /[\n\r]/.test(query)) return undefined;
  return { start: at, end: position, query };
}

export function matchesSessionTitle(title: string, query: string) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const titleWords = title.toLowerCase().split(/\s+/).filter(Boolean);
  return titleWords.some((_, start) => words.every((word, index) => {
    const candidate = titleWords[start + index];
    return candidate !== undefined && candidate.startsWith(word);
  }));
}

export function replaceComposerTrigger(
  text: string,
  trigger: ComposerTrigger,
  replacement: string,
): { text: string; cursor: number } {
  const next = `${text.slice(0, trigger.start)}${replacement}${text.slice(trigger.end)}`;
  return { text: next, cursor: trigger.start + replacement.length };
}

/** Returns the command after a leading `!`, or undefined for a normal prompt. */
export function parseShellCommand(text: string): string | undefined {
  const match = text.match(/^!\s*([\s\S]*)$/);
  if (!match) return undefined;
  const command = match[1].trim();
  return command || undefined;
}
