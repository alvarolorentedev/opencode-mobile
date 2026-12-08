import { useCallback } from 'react';

import type { PromptQuote } from '@/shared/protocol/opencode/prompt-inbox';
import { MAX_PROMPT_QUOTES, MAX_PROMPT_QUOTE_LENGTH } from '@/shared/contracts/prompt-quotes';
import type { TranscriptEntry } from '@/shared/presentation/format';

export function useChatQuotes({
  quotes,
  setQuotes,
  setSendFeedback,
  t,
}: {
  quotes: PromptQuote[];
  setQuotes: (value: PromptQuote[] | ((current: PromptQuote[]) => PromptQuote[])) => void;
  setSendFeedback: (value: string | undefined) => void;
  t: (key: string) => string;
}) {
  const addQuote = useCallback((entry: TranscriptEntry) => {
    const text = entry.text.trim();
    if (!text) return;
    if (text.length > MAX_PROMPT_QUOTE_LENGTH) {
      setSendFeedback(t('chat:quotes.tooLong'));
      return;
    }
    if (quotes.some((quote) => quote.text === text)) return;
    if (quotes.length >= MAX_PROMPT_QUOTES) {
      setSendFeedback(t('chat:quotes.tooMany'));
      return;
    }
    setSendFeedback(undefined);
    setQuotes((current) => [...current, { id: `quote-${entry.id}`, text }]);
  }, [quotes, setQuotes, setSendFeedback, t]);

  const removeQuote = useCallback((id: string) => {
    setQuotes((current) => current.filter((quote) => quote.id !== id));
  }, [setQuotes]);

  return { addQuote, removeQuote };
}
