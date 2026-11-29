import { useCallback, useLayoutEffect, useRef, type SetStateAction } from 'react';
import { useRetainedState } from '@/runtime/workspace';
import { composerDraftKey, composerFailedInputKey } from '@/shared/presentation/composer-draft';
import { mergeSharedDraft } from '@/features/sharing/index';
import type { PromptAttachment, PromptContextItem, PromptQuote } from '@/shared/protocol/opencode/prompt-inbox';

type Input = { draft: string; attachments: PromptAttachment[]; context: PromptContextItem[]; quotes: PromptQuote[] };
type FailedInput = Input & { owner: string; sessionId?: string };

// Local composer edits belong to the user, including edits made during admission.
export function useChatDraft(owner: string, sessionId?: string) {
  const [input, setInput] = useRetainedState<Input>(composerDraftKey(owner, sessionId), { draft: '', attachments: [], context: [], quotes: [] });
  const [failed, setFailed] = useRetainedState<FailedInput | undefined>(composerFailedInputKey(owner, sessionId), undefined);
  const inputRef = useRef(input);
  const setters = useRef({ setInput, setFailed });
  const revision = useRef(0);
  const context = useRef({ owner, sessionId });
  useLayoutEffect(() => {
    const previous = context.current;
    const held = inputRef.current;
    let next = input;
    const heldContext = held.context ?? [];
    if (previous.owner === owner && !previous.sessionId && sessionId && (held.draft || held.attachments.length || heldContext.length)) {
      next = input.draft || input.attachments.length
        ? { ...mergeSharedDraft(input.draft, input.attachments, { text: held.draft, attachments: held.attachments, skipped: [] }), context: heldContext, quotes: held.quotes ?? [] }
        : held;
      setters.current.setInput({ draft: '', attachments: [], context: [], quotes: [] });
      setInput(next);
    }
    context.current = { owner, sessionId }; inputRef.current = next; setters.current = { setInput, setFailed };
  }, [owner, sessionId, input, setInput, setFailed]);
  const edit = useCallback((patch: Partial<Input>) => {
    revision.current++;
    inputRef.current = { ...inputRef.current, ...patch };
    setters.current.setInput(inputRef.current);
  }, []);
  const setDraft = useCallback((value: SetStateAction<string>) => edit({ draft: typeof value === 'function' ? value(inputRef.current.draft) : value }), [edit]);
  const setAttachments = useCallback((value: SetStateAction<PromptAttachment[]>) => edit({ attachments: typeof value === 'function' ? value(inputRef.current.attachments) : value }), [edit]);
  const setContext = useCallback((value: SetStateAction<PromptContextItem[]>) => edit({ context: typeof value === 'function' ? value(inputRef.current.context ?? []) : value }), [edit]);
  const setQuotes = useCallback((value: SetStateAction<PromptQuote[]>) => edit({ quotes: typeof value === 'function' ? value(inputRef.current.quotes ?? []) : value }), [edit]);
  const capture = useCallback((draftOverride?: string) => {
    const snapshot = { ...inputRef.current, draft: draftOverride ?? inputRef.current.draft };
    let expectedRevision = revision.current;
    const origin = context.current;
    const belongsHere = (target?: string) => origin.owner === context.current.owner &&
      (origin.sessionId === context.current.sessionId || (!origin.sessionId && context.current.sessionId === target));
    return {
      ...snapshot,
      clear(target: string) {
        if (!belongsHere(target) || expectedRevision !== revision.current) return;
        edit({ draft: '', attachments: [], context: [], quotes: [] });
        expectedRevision = revision.current;
      },
      restore(target?: string) {
        if (!belongsHere(target)) return false;
        if (expectedRevision === revision.current) edit(snapshot);
        else setters.current.setFailed({ ...snapshot, owner: origin.owner, sessionId: target ?? origin.sessionId });
        return true;
      },
      belongsHere,
    };
  }, [edit]);
  const retainFailedInput = useCallback((input: Input) => {
    setters.current.setFailed({ ...input, owner, sessionId });
  }, [owner, sessionId]);
  const recoverFailedInput = useCallback(() => {
    if (!failed || failed.owner !== owner || failed.sessionId !== sessionId) return;
    edit({
      ...mergeSharedDraft(inputRef.current.draft, inputRef.current.attachments, { text: failed.draft, attachments: failed.attachments, skipped: [] }),
      context: failed.context ?? [],
      quotes: failed.quotes ?? [],
    });
    setFailed(undefined);
  }, [edit, failed, owner, sessionId, setFailed]);
  return { ...input, inputRef, setDraft, setAttachments, setContext, setQuotes, capture, retainFailedInput, recoverFailedInput,
    dismissFailedInput: () => setFailed(undefined),
    hasFailedInput: !!failed && failed.owner === owner && failed.sessionId === sessionId };
}
