import type { PromptContextItem } from './prompt-inbox';
import { compareStrings } from '@/shared/utilities/compare-labels';

// Compatible with @opencode/util/session-mention's public behaviour. The
// upstream package is public, but its Node/Effect/npm dependency tree is
// disproportionate for three pure functions; see api-contract.md.
export type SessionMention = { id: `ses_${string}` };

const pattern = /(?<![\w/:@-])(?:@session:)?(ses_[A-Za-z0-9]{26})(?![\w/-])/g;

export function sessionMentions(text: string) {
  return Array.from(text.matchAll(pattern), (match) => ({
    id: match[1] as SessionMention['id'],
    text: match[0],
    start: match.index,
    end: match.index + match[0].length,
  }));
}

export function parseSessionMention(text: string): SessionMention | undefined {
  const match = sessionMentions(text)[0];
  return match?.text === text ? { id: match.id } : undefined;
}

export function serializeSessionMention(mention: SessionMention) {
  return `@session:${mention.id}`;
}

/**
 * Replaces composer session tokens (for example `@Authentication refactor`)
 * with the native wire token. Only actual context items participate; text in
 * quotes or typed without selecting a session is never interpreted.
 */
export function replaceSessionMentions(text: string, context: readonly PromptContextItem[] | undefined) {
  const items = (context ?? []).filter((item): item is Extract<PromptContextItem, { kind: 'session' }> => item.kind === 'session');
  if (items.length === 0) return text;
  // Longest first prevents a shorter title from consuming a longer prefix.
  const unique = [...new Map(items.map((item) => [item.token, item])).values()]
    .sort((left, right) => right.token.length - left.token.length || compareStrings(left.token, right.token));
  let result = text;
  for (const item of unique) {
    if (!item.token) continue;
    const escaped = item.token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Both boundaries must be real token edges: a title inside a word or URL
    // is not a selected session reference.
    result = result.replace(new RegExp(`(?<![\\w/:@.-])${escaped}(?![\\w./:-])`, 'g'), serializeSessionMention({ id: item.id as SessionMention['id'] }));
  }
  return result;
}
