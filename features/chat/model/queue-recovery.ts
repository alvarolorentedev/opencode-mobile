import type { PromptAttachment, PromptContextItem, PromptInput, PromptQuote } from '@/shared/protocol/opencode/prompt-inbox';

export type RecoveredInput = { draft: string; attachments: PromptAttachment[]; context: PromptContextItem[]; quotes: PromptQuote[] };

export function composerIsEmpty(input: { draft: string; attachments: PromptAttachment[]; context?: PromptContextItem[]; quotes?: PromptQuote[] }) {
  return !input.draft.trim() && !input.attachments.length && !(input.context ?? []).length && !(input.quotes ?? []).length;
}

export function recoveredInput(input: PromptInput): RecoveredInput {
  return {
    draft: input.parts.filter((part) => part.type === 'text').map((part) => part.text).join('\n\n'),
    attachments: input.parts.filter((part) => part.type === 'file').map((part) => ({
      uri: part.url,
      mime: part.mime,
      filename: part.filename,
      ...(part.bytes !== undefined ? { bytes: part.bytes } : {}),
      ...(part.width !== undefined ? { width: part.width } : {}),
      ...(part.height !== undefined ? { height: part.height } : {}),
    })),
    context: input.context ?? [],
    quotes: input.quotes ?? [],
  };
}

export function hasRecoveredInput(input: RecoveredInput) {
  return Boolean(input.draft.trim() || input.attachments.length || input.context.length || input.quotes.length);
}
