import { useCallback, useEffect, useRef, useState } from 'react';

import type { TranscriptEntry } from '@/shared/presentation/format';
import type { PendingPrompt, PromptAttachment, PromptContextItem, PromptInput, PromptQuote } from '@/shared/protocol/opencode/prompt-inbox';

type RevertPrefill = { sessionId: string; text: string; attachments: PromptAttachment[]; quotes: PromptQuote[] };

type ComposerNoticesInput = {
  cancelPrompt: (sessionId: string, promptId: string) => Promise<PromptInput | undefined>;
  promotePrompt?: (sessionId: string, promptId: string) => Promise<void>;
  currentSessionId?: string;
  inputRef: { current: { draft: string; attachments: PromptAttachment[]; context: PromptContextItem[] } };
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
  inputRef,
  revertSession,
  setAttachments,
  setContext,
  setDraft,
  setQuotes = () => undefined,
  transcript,
  unrevertSession,
}: ComposerNoticesInput) {
  const [cancelingPromptId, setCancelingPromptId] = useState<string | undefined>();
  const [promotingPromptId, setPromotingPromptId] = useState<string | undefined>();
  const [isCancelingRevert, setIsCancelingRevert] = useState(false);
  const currentSessionIdRef = useRef(currentSessionId);
  const revertPrefillRef = useRef<RevertPrefill | undefined>(undefined);
  const revertingSessionIdsRef = useRef(new Set<string>());

  useEffect(() => {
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
    revertingSessionIdsRef.current.add(sessionId);
    try {
      await revertSession(sessionId, messageId);
      if (currentSessionIdRef.current !== sessionId) {
        return;
      }
      const attachments = entry.details.flatMap((detail) => detail.kind === 'file' && detail.uri
        ? [{ uri: detail.uri, mime: detail.mime, filename: detail.filename }]
        : []);
      revertPrefillRef.current = { sessionId, text: entry.text, attachments, quotes: entry.quotes ?? [] };
      setDraft(entry.text);
      setAttachments(attachments);
      setQuotes(entry.quotes ?? []);
    } finally {
      revertingSessionIdsRef.current.delete(sessionId);
    }
  }, [revertSession, setAttachments, setDraft, setQuotes, transcript]);

  const handleCancelRevert = useCallback(async (sessionId: string) => {
    if (isCancelingRevert) {
      return;
    }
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
    setCancelingPromptId(prompt.id);
    try {
      const restored = await cancelPrompt(prompt.sessionId, prompt.id);
      const composer = inputRef.current;
      if (currentSessionIdRef.current === prompt.sessionId && restored
        && !composer.draft.trim() && !composer.attachments.length && !(composer.context ?? []).length) {
        setDraft(restored.parts.filter((part) => part.type === 'text').map((part) => part.text).join('\n\n'));
        setAttachments(restored.parts.filter((part) => part.type === 'file').map((part) => ({
          uri: part.url, mime: part.mime, filename: part.filename,
        })));
        setContext(restored.context ?? []);
      }
    } finally {
      setCancelingPromptId(undefined);
    }
  }, [cancelPrompt, cancelingPromptId, inputRef, setAttachments, setContext, setDraft]);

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
    promotingPromptId,
    clearRevertPrefill,
    handleCancelPendingPrompt,
    handleCancelRevert,
    handlePromotePrompt,
    handleRevertMessage,
    isCancelingRevert,
  };
}
