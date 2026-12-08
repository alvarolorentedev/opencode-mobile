export type PromptQuote = { id: string; text: string; comment?: string };

export const MAX_PROMPT_QUOTES = 5;
export const MAX_PROMPT_QUOTE_LENGTH = 8_000;

export function validateQuotes(quotes: readonly PromptQuote[] | undefined): string | undefined {
  if (!quotes?.length) return undefined;
  if (quotes.length > MAX_PROMPT_QUOTES) return `You can quote up to ${MAX_PROMPT_QUOTES} messages.`;
  for (const quote of quotes) {
    if (!quote.text.trim()) return 'The quoted message is empty.';
    if (quote.text.length > MAX_PROMPT_QUOTE_LENGTH) return 'That message is too long to quote.';
  }
  return undefined;
}
