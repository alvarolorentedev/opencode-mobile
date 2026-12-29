import { useCallback, useLayoutEffect, useRef, type SetStateAction } from 'react';
import { reconcilePresentationStagedFiles, setPresentationValue, useRetainedState, useWorkspacePresentation } from '@/runtime/workspace';
import { composerDraftKey, composerFailedInputKey } from '@/shared/presentation/composer-draft';
import { pinStagedAttachments } from '@/shared/platform/staged-attachments';
import { mergeSharedDraft } from '@/features/sharing/index';
import type { PromptAttachment, PromptContextItem, PromptQuote } from '@/shared/protocol/opencode/prompt-inbox';

type Input = { draft: string; attachments: PromptAttachment[]; context: PromptContextItem[]; quotes: PromptQuote[] };
type FailedInput = Input & { owner: string; sessionId?: string };
export type ComposerOrigin = { owner: string; sessionId?: string };

const EMPTY_INPUT: Input = { draft: '', attachments: [], context: [], quotes: [] };

// One restore action belongs to a chat. A second cancelled prompt must not
// replace an unresolved recovery, so keep both; the user restores explicitly.
function mergeRetained(existing: FailedInput | undefined, next: FailedInput): FailedInput {
  if (!existing) return next;
  const context = existing.context ?? [];
  const quotes = existing.quotes ?? [];
  return {
    ...next,
    draft: existing.draft.trim() ? (next.draft.trim() ? `${existing.draft}\n\n${next.draft}` : existing.draft) : next.draft,
    attachments: [...existing.attachments, ...next.attachments.filter((item) => !existing.attachments.some((seen) => seen.uri === item.uri))],
    context: [...context, ...next.context.filter((item) => !context.some((seen) => JSON.stringify(seen) === JSON.stringify(item)))],
    quotes: [...quotes, ...next.quotes.filter((item) => !quotes.some((seen) => seen.id === item.id))],
  };
}

// Local composer edits belong to the user, including edits made during admission.
export function useChatDraft(owner: string, sessionId?: string) {
  const [input, setInput] = useRetainedState<Input>(composerDraftKey(owner, sessionId), { draft: '', attachments: [], context: [], quotes: [] });
  const [failed, setFailed] = useRetainedState<FailedInput | undefined>(composerFailedInputKey(owner, sessionId), undefined);
  const presentation = useWorkspacePresentation();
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
      // Move attachments to the adopted key before clearing the bootstrap key.
      setInput(next);
      setters.current.setInput({ draft: '', attachments: [], context: [], quotes: [] });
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
  // A picker or camera capture resolves long after it started. Its origin was
  // captured at request time, so a late result still lands in the composer that
  // asked for it instead of whichever chat is showing now. Keeping the origin
  // key in the retained map also means the user can navigate back to find it.
  const appendAttachments = useCallback((origin: ComposerOrigin, items: PromptAttachment[]) => {
    if (!items.length) return;
    const add = (input: Input): Input => {
      const merged = mergeSharedDraft(input.draft, input.attachments, { text: '', attachments: items, skipped: [] });
      return merged.attachments === input.attachments ? input : { ...input, attachments: merged.attachments };
    };
    const key = composerDraftKey(origin.owner, origin.sessionId);
    if (key === composerDraftKey(context.current.owner, context.current.sessionId)) {
      edit({ attachments: add(inputRef.current).attachments });
      return;
    }
    const held = (presentation.get(key) as Input | undefined) ?? EMPTY_INPUT;
    const next = add(held);
    if (next !== held) setPresentationValue(presentation, key, next);
  }, [edit, presentation]);
  // Replaces one attachment by its URI, never by its current array index: the
  // list may have been edited while an annotation was being rendered.
  const replaceAttachment = useCallback((origin: ComposerOrigin, previousUri: string, next: PromptAttachment) => {
    const replace = (input: Input): Input => {
      const index = input.attachments.findIndex((item) => item.uri === previousUri);
      if (index < 0) return input;
      const attachments = input.attachments.slice();
      attachments[index] = next;
      return { ...input, attachments };
    };
    const key = composerDraftKey(origin.owner, origin.sessionId);
    if (key === composerDraftKey(context.current.owner, context.current.sessionId)) {
      const replaced = replace(inputRef.current);
      if (replaced !== inputRef.current) edit({ attachments: replaced.attachments });
      return;
    }
    const held = (presentation.get(key) as Input | undefined) ?? EMPTY_INPUT;
    const replaced = replace(held);
    if (replaced !== held) setPresentationValue(presentation, key, replaced);
  }, [edit, presentation]);
  const capture = useCallback((draftOverride?: string) => {
    const snapshot = { ...inputRef.current, draft: draftOverride ?? inputRef.current.draft };
    let expectedRevision = revision.current;
    let releaseStaged: (() => void) | undefined;
    const origin = context.current;
    const belongsHere = (target?: string) => origin.owner === context.current.owner &&
      (origin.sessionId === context.current.sessionId || (!origin.sessionId && context.current.sessionId === target));
    const hold = () => {
      if (!releaseStaged) releaseStaged = pinStagedAttachments(snapshot.attachments);
    };
    const release = () => {
      const held = Boolean(releaseStaged);
      releaseStaged?.();
      releaseStaged = undefined;
      if (held) reconcilePresentationStagedFiles(presentation);
    };
    return {
      ...snapshot,
      hold,
      clear(target: string) {
        if (!belongsHere(target) || expectedRevision !== revision.current) return;
        hold();
        edit({ draft: '', attachments: [], context: [], quotes: [] });
        expectedRevision = revision.current;
      },
      restore(target?: string) {
        if (!belongsHere(target)) return false;
        if (expectedRevision === revision.current) edit(snapshot);
        else setters.current.setFailed({ ...snapshot, owner: origin.owner, sessionId: target ?? origin.sessionId });
        return true;
      },
      release,
      belongsHere,
    };
  }, [edit, presentation]);
  const retainFailedInput = useCallback((input: Input, target: { owner: string; sessionId?: string } = { owner, sessionId }) => {
    const key = composerFailedInputKey(target.owner, target.sessionId);
    const retained = mergeRetained(presentation.get(key) as FailedInput | undefined, { ...input, ...target });
    // Refresh the live composer only when its recovery key is still the target;
    // otherwise store under the original owner so another chat is untouched.
    if (composerFailedInputKey(context.current.owner, context.current.sessionId) === key) setters.current.setFailed(retained);
    else setPresentationValue(presentation, key, retained);
  }, [owner, presentation, sessionId]);
  const recoverFailedInput = useCallback(() => {
    if (!failed || composerFailedInputKey(failed.owner, failed.sessionId) !== composerFailedInputKey(owner, sessionId)) return;
    edit({
      ...mergeSharedDraft(inputRef.current.draft, inputRef.current.attachments, { text: failed.draft, attachments: failed.attachments, skipped: [] }),
      context: failed.context ?? [],
      quotes: failed.quotes ?? [],
    });
    setFailed(undefined);
  }, [edit, failed, owner, sessionId, setFailed]);
  return { ...input, inputRef, setDraft, setAttachments, setContext, setQuotes, appendAttachments, replaceAttachment, origin: { owner, sessionId }, capture, retainFailedInput, recoverFailedInput,
    dismissFailedInput: () => setFailed(undefined),
    hasFailedInput: !!failed && composerFailedInputKey(failed.owner, failed.sessionId) === composerFailedInputKey(owner, sessionId) };
}
