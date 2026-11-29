import type { PromptAttachment, PromptContextItem, PromptInput, PromptQuote } from '@/shared/protocol/opencode/prompt-inbox';

export type RecoveredInput = { draft: string; attachments: PromptAttachment[]; context: PromptContextItem[]; quotes: PromptQuote[] };

export function composerIsEmpty(input: { draft: string; attachments: PromptAttachment[]; context?: PromptContextItem[]; quotes?: PromptQuote[] }) {
  return !input.draft.trim() && !input.attachments.length && !(input.context ?? []).length && !(input.quotes ?? []).length;
}

export function recoveredInput(input: PromptInput): RecoveredInput {
  return {
    draft: input.parts.filter((part) => part.type === 'text').map((part) => part.text).join('\n\n'),
    attachments: input.parts.filter((part) => part.type === 'file').map((part) => ({ uri: part.url, mime: part.mime, filename: part.filename })),
    context: input.context ?? [],
    quotes: input.quotes ?? [],
  };
}

export function mergeRecoveredInput(current: RecoveredInput, recovered: RecoveredInput): RecoveredInput {
  const draft = [current.draft.trim(), recovered.draft.trim()].filter(Boolean).join('\n\n');
  const attachments = [...current.attachments];
  for (const attachment of recovered.attachments) {
    if (!attachments.some((existing) => existing.uri === attachment.uri)) attachments.push(attachment);
  }
  const context = [...current.context];
  for (const item of recovered.context) if (!context.some((existing) => JSON.stringify(existing) === JSON.stringify(item))) context.push(item);
  const quotes = [...current.quotes];
  for (const quote of recovered.quotes) if (!quotes.some((existing) => existing.id === quote.id)) quotes.push(quote);
  return { draft, attachments, context, quotes };
}

export function hasRecoveredInput(input: RecoveredInput) {
  return Boolean(input.draft.trim() || input.attachments.length || input.context.length || input.quotes.length);
}
