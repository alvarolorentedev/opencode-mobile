import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import type { TranscriptEntry } from '@/shared/presentation/format';
import type { PendingPrompt, PromptAttachment, PromptContextItem, PromptInput, PromptQuote } from '@/shared/protocol/opencode/prompt-inbox';

import { composerIsEmpty, hasRecoveredInput, recoveredInput, type RecoveredInput } from '../model/queue-recovery';

type RevertPrefill = { sessionId: string; text: string; attachments: PromptAttachment[]; quotes: PromptQuote[] };

export type EditPendingPromptResult = 'restored' | 'retained' | 'blocked' | 'empty';

type ComposerNoticesInput = {
  cancelPrompt: (sessionId: string, promptId: string, options?: { preserveMedia?: boolean }) => Promise<PromptInput | undefined>;
  promotePrompt?: (sessionId: string, promptId: string) => Promise<void>;
  currentSessionId?: string;
  capture?: () => { belongsHere: (target?: string) => boolean };
  isCurrent?: () => boolean;
  retainRecovered?: (sessionId: string, input: RecoveredInput) => void;
  inputRef: { current: { draft: string; attachments: PromptAttachment[]; context: PromptContextItem[]; quotes?: PromptQuote[] } };
  // Copies lifetime-bound media before a queued prompt or revert releases it.
  preserveAttachments?: (attachments: PromptAttachment[]) => Promise<PromptAttachment[]>;
  revertSession: (sessionId: string, messageId: string) => Promise<void>;
  setAttachments: (value: PromptAttachment[]) => void;
  setContext: (value: PromptContextItem[]) => void;
  setDraft: (value: string) => void;
  setQuotes?: (value: PromptQuote[]) => void;
  transcript: TranscriptEntry[];
  unrevertSession: (sessionId: string) => Promise<void>;
};

// Revert and pending-prompt close actions share the composer input. Keeping the
// ownership guards here prevents a slow cancel from leaking text into another
// session.
export function useChatComposerNotices({
  cancelPrompt,
  promotePrompt = async () => undefined,
  currentSessionId,
  capture = () => ({ belongsHere: (target?: string) => currentSessionId === target }),
  isCurrent = () => true,
  retainRecovered = () => undefined,
  inputRef,
  preserveAttachments = async (items) => items,
  revertSession,
  setAttachments,
  setContext,
  setDraft,
  setQuotes = () => undefined,
  transcript,
  unrevertSession,
}: ComposerNoticesInput) {
  const [cancelingPromptId, setCancelingPromptId] = useState<string | undefined>();
  const [editingPromptId, setEditingPromptId] = useState<string | undefined>();
  const [promotingPromptId, setPromotingPromptId] = useState<string | undefined>();
  const [isCancelingRevert, setIsCancelingRevert] = useState(false);
  const currentSessionIdRef = useRef(currentSessionId);
  const revertPrefillRef = useRef<RevertPrefill | undefined>(undefined);
  const revertingSessionIdsRef = useRef(new Set<string>());
  const revertEpochRef = useRef(0);

  useLayoutEffect(() => {
    currentSessionIdRef.current = currentSessionId;
  }, [currentSessionId]);

  const handleRevertMessage = useCallback(async (sessionId: string, messageId: string) => {
    if (revertingSessionIdsRef.current.has(sessionId)) {
      return;
    }
    const entry = transcript.find((item) => item.id === messageId);
    if (!entry || entry.role !== 'user') {
      return;
    }
    const epoch = revertEpochRef.current + 1;
    revertEpochRef.current = epoch;
    revertingSessionIdsRef.current.add(sessionId);
    try {
      await revertSession(sessionId, messageId);
      if (revertEpochRef.current !== epoch || currentSessionIdRef.current !== sessionId) {
        return;
      }
      const attachments = await preserveAttachments(entry.details.flatMap((detail) => detail.kind === 'file' && detail.uri
        ? [{
            uri: detail.uri,
            mime: detail.mime,
            filename: detail.filename,
            ...(detail.bytes !== undefined ? { bytes: detail.bytes } : {}),
            ...(detail.width !== undefined ? { width: detail.width } : {}),
            ...(detail.height !== undefined ? { height: detail.height } : {}),
          }]
        : []));
      if (revertEpochRef.current !== epoch || currentSessionIdRef.current !== sessionId) {
        return;
      }
      revertPrefillRef.current = { sessionId, text: entry.text, attachments, quotes: entry.quotes ?? [] };
      setDraft(entry.text);
      setAttachments(attachments);
      setQuotes(entry.quotes ?? []);
    } finally {
      revertingSessionIdsRef.current.delete(sessionId);
    }
  }, [preserveAttachments, revertSession, setAttachments, setDraft, setQuotes, transcript]);

  const handleCancelRevert = useCallback(async (sessionId: string) => {
    if (isCancelingRevert) {
      return;
    }
    // Invalidates a revert prefill still waiting on media preservation.
    revertEpochRef.current += 1;
    setIsCancelingRevert(true);
    try {
      const pending = revertPrefillRef.current;
      await unrevertSession(sessionId);
      if (pending?.sessionId === sessionId && revertPrefillRef.current === pending) {
        if (currentSessionIdRef.current === sessionId
          && inputRef.current.draft === pending.text
          && inputRef.current.attachments === pending.attachments) {
          setDraft('');
          setAttachments([]);
          setQuotes([]);
        }
        revertPrefillRef.current = undefined;
      }
    } finally {
      setIsCancelingRevert(false);
    }
  }, [inputRef, isCancelingRevert, setAttachments, setDraft, setQuotes, unrevertSession]);

  const handleCancelPendingPrompt = useCallback(async (prompt: PendingPrompt) => {
    if (cancelingPromptId) {
      return;
    }
    const guard = capture();
    setCancelingPromptId(prompt.id);
    try {
      const restored = await cancelPrompt(prompt.sessionId, prompt.id, {
        // Explicit Restore promises the input back; ordinary cancellation does
        // not fetch media for a recovery the user did not ask to keep.
        preserveMedia: prompt.state === 'rejected' || prompt.state === 'uncertain',
      });
      if (!restored) return;
      const recovered = recoveredInput(restored);
      if (!hasRecoveredInput(recovered)) return;
      const owned = isCurrent() && guard.belongsHere(prompt.sessionId);
      if (owned && composerIsEmpty(inputRef.current)) {
        setDraft(recovered.draft);
        setAttachments(recovered.attachments);
        setContext(recovered.context);
        setQuotes(recovered.quotes);
      } else if (prompt.state === 'rejected' || prompt.state === 'uncertain') {
        // The restore action promised the input back. Keep it recoverable
        // instead of discarding it when newer work owns the composer.
        retainRecovered(prompt.sessionId, recovered);
      }
    } finally {
      setCancelingPromptId(undefined);
    }
  }, [cancelPrompt, cancelingPromptId, capture, inputRef, isCurrent, retainRecovered, setAttachments, setContext, setDraft, setQuotes]);

  // Moving a server-admitted queued prompt back into the composer is a
  // cancellation followed by a guarded restore. The cancellation is confirmed
  // before any content is restored, and a composer or session change while it
  // runs retains the recovered input instead of overwriting newer work.
  const handleEditPendingPrompt = useCallback(async (prompt: PendingPrompt): Promise<EditPendingPromptResult> => {
    if (editingPromptId || cancelingPromptId) return 'blocked';
    const guard = capture();
    if (!guard.belongsHere(prompt.sessionId)) return 'blocked';
    if (!composerIsEmpty(inputRef.current)) return 'blocked';
    setEditingPromptId(prompt.id);
    try {
      const restored = await cancelPrompt(prompt.sessionId, prompt.id, { preserveMedia: true });
      if (!restored) return 'empty';
      const recovered = recoveredInput(restored);
      if (!hasRecoveredInput(recovered)) return 'empty';
      const sameSession = isCurrent() && guard.belongsHere(prompt.sessionId);
      if (sameSession && composerIsEmpty(inputRef.current)) {
        setDraft(recovered.draft);
        setAttachments(recovered.attachments);
        setContext(recovered.context);
        setQuotes(recovered.quotes);
        return 'restored';
      }
      // Never append to or overwrite newer work. The existing failed-input
      // recovery owns the prompt until the user explicitly restores it.
      retainRecovered(prompt.sessionId, recovered);
      return 'retained';
    } finally {
      setEditingPromptId(undefined);
    }
  }, [cancelPrompt, cancelingPromptId, capture, editingPromptId, inputRef, isCurrent, retainRecovered, setAttachments, setContext, setDraft, setQuotes]);

  const handlePromotePrompt = useCallback(async (prompt: PendingPrompt) => {
    if (promotingPromptId) return;
    setPromotingPromptId(prompt.id);
    try {
      await promotePrompt(prompt.sessionId, prompt.id);
    } finally {
      setPromotingPromptId(undefined);
    }
  }, [promotePrompt, promotingPromptId]);

  const clearRevertPrefill = useCallback((sessionId: string) => {
    if (revertPrefillRef.current?.sessionId === sessionId) {
      revertPrefillRef.current = undefined;
    }
  }, []);

  return {
    cancelingPromptId,
    editingPromptId,
    promotingPromptId,
    clearRevertPrefill,
    handleCancelPendingPrompt,
    handleEditPendingPrompt,
    handleCancelRevert,
    handlePromotePrompt,
    handleRevertMessage,
    isCancelingRevert,
  };
}
