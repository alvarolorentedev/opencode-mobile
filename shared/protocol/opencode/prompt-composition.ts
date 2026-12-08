import { resolvePromptContext, type ResolvedPromptContext } from './prompt-context';
import { replaceSessionMentions } from './session-mentions';
import type { PromptContextItem, PromptQuote } from './prompt-inbox';
import { validateQuotes } from '@/shared/contracts/prompt-quotes';

type QuoteComment = { type: 'quote'; text: string; comment?: string };
type PromptMetadata = { displayText: string; comments: QuoteComment[] };

export type PromptWire = {
  text: string;
  metadata?: PromptMetadata;
  context: ResolvedPromptContext;
};

function quoteBlock(quote: Pick<PromptQuote, 'text' | 'comment'>) {
  const lines = quote.text.split('\n').join('\n> ');
  const block = `The user quoted the following from earlier in the conversation:\n> ${lines}`;
  const comment = quote.comment?.trim();
  return comment ? `${block}\n\nThe user made the following comment regarding this quote: ${comment}` : block;
}

export function parseQuoteComments(metadata: Record<string, unknown> | undefined): PromptQuote[] {
  if (!metadata || !Array.isArray(metadata.comments)) return [];
  const quotes: PromptQuote[] = [];
  for (const [index, value] of metadata.comments.entries()) {
    if (!value || typeof value !== 'object') continue;
    const comment = value as Record<string, unknown>;
    if (comment.type !== 'quote' || typeof comment.text !== 'string' || !comment.text.trim()) continue;
    const note = typeof comment.comment === 'string' && comment.comment.trim() ? comment.comment.trim() : undefined;
    quotes.push({ id: `quote-${index}`, text: comment.text, ...(note ? { comment: note } : {}) });
  }
  return quotes;
}

export function metadataForDisplay(metadata: Record<string, unknown> | undefined, fallback: string) {
  return typeof metadata?.displayText === 'string' ? metadata.displayText : fallback;
}

/**
 * The only prompt serialization path. The editable text stays untouched in the
 * outbox; this runs once per transport attempt. Session tokens are replaced
 * first, file/agent/skill offsets are resolved against that transformed text,
 * and quote blocks are appended last so they can never create mentions.
 */
export function buildPromptWire(
  text: string,
  context: readonly PromptContextItem[] | undefined,
  quotes: readonly PromptQuote[] | undefined,
): PromptWire {
  const invalid = validateQuotes(quotes);
  if (invalid) throw new Error(invalid);
  const typed = replaceSessionMentions(text, context);
  const resolved = resolvePromptContext(typed, context);
  const blocks = (quotes ?? []).map(quoteBlock);
  const modelText = [typed, ...blocks].filter((part) => part.length > 0).join('\n');
  const metadata = quotes?.length
    ? {
        displayText: typed,
        comments: quotes.map((quote) => ({
          type: 'quote' as const,
          text: quote.text,
          ...(quote.comment?.trim() ? { comment: quote.comment.trim() } : {}),
        })),
      }
    : undefined;
  return {
    text: modelText,
    ...(metadata ? { metadata } : {}),
    context: resolved,
  };
}
