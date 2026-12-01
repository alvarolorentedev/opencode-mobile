import type { QueryClient } from '@tanstack/react-query';

import type { PromptOutbox } from '@/runtime/core';
import type { PromptAdmissionOutcome } from '@/shared/contracts/prompt-actions';
import type { TranscriptReadOptions } from '@/shared/contracts/transcript-read';
import type { SessionMessageRecord } from '@/shared/presentation/format';
import { telemetry } from '@/shared/observability/client';
import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import { newMessageId } from '@/shared/protocol/opencode/ids';
import { EMPTY_PREPARATION, type PendingNotice, type PendingPrompt, type PromptDelivery, type PromptInput } from '@/shared/protocol/opencode/prompt-inbox';
import { getSessionInbox, getSessionNotices, submitLegacyPrompt } from '@/shared/protocol/services/session-service';
import type { QueryIdentity } from '@/shared/server-data/keys';
import { getErrorMessage } from '@/shared/utilities/error-message';

import { classifyAdmissionFailure, classifyPrepareFailure, keyOf, MAX_PREPARE_ATTEMPTS, mergePrompts, promptText, RETRY_DELAYS_MS, type PromptOutboxEntry } from './prompt-inbox-failure';
import { liveAttachment, promptAttachment } from '@/features/chat/model/prompt-attachment';
import { preserveInputMedia, serverPromptInput } from './prompt-media-recovery';
import { createPromptPromotion } from './prompt-inbox-promotion';
import { promptInboxKey } from './queries';
const EMPTY_PROMPTS: Record<string, PendingPrompt[]> = {};
const EMPTY_NOTICES: Record<string, PendingNotice[]> = {};

export type PromptSnapshot = { prompts: Record<string, PendingPrompt[]>; notices: Record<string, PendingNotice[]> };
export const EMPTY_SNAPSHOT: PromptSnapshot = { prompts: EMPTY_PROMPTS, notices: EMPTY_NOTICES };
export const EMPTY_OUTBOX: PromptOutbox = { sequence: 0, bySession: {} };

export function readPendingPromptSessionIds(cache: QueryClient, identity: QueryIdentity, client: ScopedOpencodeClient, outbox?: PromptOutbox) {
  const { prompts } = cache.getQueryData<PromptSnapshot>(promptInboxKey(identity, client)) ?? EMPTY_SNAPSHOT;
  return [...new Set([...Object.keys(prompts).filter((id) => prompts[id].length),
    ...Object.keys(outbox?.bySession ?? {}).filter((id) => outbox?.bySession[id].length)])];
}

export function mergePromptOutbox(prompts: PromptSnapshot['prompts'], outbox: PromptOutbox) {
  if (outbox === EMPTY_OUTBOX) return prompts;
  const next = { ...prompts };
  for (const [sessionId, local] of Object.entries(outbox.bySession)) {
    next[sessionId] = mergePrompts(prompts[sessionId] ?? [], local);
  }
  return next;
}

type ReadMessages = (sessionId: string, silent?: boolean, options?: TranscriptReadOptions) => Promise<SessionMessageRecord[]>;

export type PromptInboxBinding = {
  client: ScopedOpencodeClient;
  identity: QueryIdentity;
  scope: string;
  isCurrentClient: (candidate: object) => boolean;
  // Final workspace-ownership guard for queued admission after a remote move.
  assertWritable?: (sessionId: string) => void;
  readMessages: ReadMessages;
  // Resolves `media:` refs when a destructive inbox operation promises the
  // input back. Ordinary cancellation leaves it unset and reads nothing.
  readMedia?: (hash: string, signal?: AbortSignal) => Promise<Uint8Array>;
  appendUserMessage?: (sessionId: string, input: {
    id: string; createdAt: number; text: string;
    attachments: { url: string; mime?: string; filename?: string }[];
    quotes?: import('@/shared/protocol/opencode/prompt-inbox').PromptQuote[];
  }) => void;
};

type PromptInboxInput = PromptInboxBinding & { connected: boolean; online: boolean };

export function createPromptInboxCommands({ cache, clock, readOutbox: read, writeOutbox, subscribe }: {
  cache: QueryClient;
  clock: () => number;
  readOutbox: (scope: string) => PromptOutbox | undefined;
  writeOutbox: (scope: string, change: (current: PromptOutbox) => PromptOutbox) => void;
  subscribe: (scope: string, listener: () => void) => () => void;
}) {
  let current: PromptInboxInput | undefined;
  let stopListening: (() => void) | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let flushing = false;
  const revisions = new Map<string, number>();
  const cancelled = new Set<string>();
  const draining = new Map<string, Promise<void>>();
  const waiting = new Set<string>();
  const admitted = new Map<string, PendingPrompt>();
  const failedCancels = new Set<string>();

  function actions(binding: PromptInboxBinding) {
    const { client, identity, scope, isCurrentClient, assertWritable = () => undefined, readMessages, readMedia, appendUserMessage } = binding;
    const key = promptInboxKey(identity, client);
    const isCurrent = () => current?.client === client && current.scope === scope
      && current.identity.connectionId === identity.connectionId && current.identity.authRevision === identity.authRevision
      && current.identity.connectionScope === identity.connectionScope
      && isCurrentClient(client);
    const readOutbox = () => read(scope) ?? EMPTY_OUTBOX;
    const changeOutbox = (change: (prev: PromptOutbox) => PromptOutbox) => writeOutbox(scope, change);
    function findEntry(sessionId: string, id: string) {
      return readOutbox().bySession[sessionId]?.find((entry) => entry.prompt.id === id);
    }
    function updateEntry(sessionId: string, id: string, change: (entry: PromptOutboxEntry) => PromptOutboxEntry) {
      if (!findEntry(sessionId, id)) return;
      changeOutbox((outbox) => ({
        ...outbox,
        bySession: {
          ...outbox.bySession,
          [sessionId]: outbox.bySession[sessionId].map((entry) => entry.prompt.id === id ? change(entry) : entry),
        },
      }));
    }
    function removeEntry(sessionId: string, id: string) {
      if (!findEntry(sessionId, id)) return;
      changeOutbox((outbox) => {
        const entries = outbox.bySession[sessionId].filter((entry) => entry.prompt.id !== id);
        const bySession = { ...outbox.bySession };
        if (entries.length) bySession[sessionId] = entries;
        else delete bySession[sessionId];
        return { ...outbox, bySession };
      });
    }
    function tombstone(sessionId: string, id: string) {
      cancelled.add(keyOf(sessionId, id));
    }
    function isCancelled(sessionId: string, id: string) {
      return cancelled.has(keyOf(sessionId, id));
    }
    function bumpRevision(sessionId: string) {
      const revision = (revisions.get(sessionId) ?? 0) + 1;
      revisions.set(sessionId, revision);
      return revision;
    }
    function setState(sessionId: string, id: string, state: PendingPrompt['state'], error?: string) {
      updateEntry(sessionId, id, (entry) => ({
        ...entry,
        prompt: { ...entry.prompt, state, ...(error ? { error } : { error: undefined }) },
        ...(error ? { error } : { error: undefined }),
      }));
    }
    function rejectEntry(sessionId: string, id: string, error: unknown) {
      const message = getErrorMessage(error).trim() || 'OpenCode rejected that message.';
      setState(sessionId, id, 'rejected', message);
    }
    function markUncertain(sessionId: string, id: string, error: unknown) {
      const message = getErrorMessage(error).trim();
      updateEntry(sessionId, id, (entry) => ({
        ...entry,
        prompt: { ...entry.prompt, state: 'uncertain', ...(message ? { error: message } : {}) },
        ...(message ? { error: message } : {}),
      }));
    }
    function markQueued(sessionId: string, id: string, error: unknown) {
      const message = getErrorMessage(error).trim();
      updateEntry(sessionId, id, (entry) => {
        const attempts = entry.attempts + 1;
        return {
          ...entry,
          attempts,
          nextAttemptAt: clock() + RETRY_DELAYS_MS[Math.min(attempts - 1, RETRY_DELAYS_MS.length - 1)],
          prompt: { ...entry.prompt, state: 'queued', ...(message ? { error: message } : { error: undefined }) },
          ...(message ? { error: message } : { error: undefined }),
        };
      });
    }
    function addPending(sessionId: string, prompt: PendingPrompt) {
      if (!isCurrent()) return;
      bumpRevision(sessionId);
      cache.setQueryData<PromptSnapshot>(key, (current = EMPTY_SNAPSHOT) => ({
        ...current,
        prompts: {
          ...current.prompts,
          [sessionId]: [...(current.prompts[sessionId] ?? []).filter((item) => item.id !== prompt.id), prompt]
            .sort((a, b) => a.createdAt - b.createdAt),
        },
      }));
    }
    function removeFromPending(sessionId: string, id: string) {
      bumpRevision(sessionId);
      cache.setQueryData<PromptSnapshot>(key, (current = EMPTY_SNAPSHOT) => ({
        ...current,
        prompts: { ...current.prompts, [sessionId]: (current.prompts[sessionId] ?? []).filter((prompt) => prompt.id !== id) },
      }));
    }
    async function recordAdmission(sessionId: string, localId: string, accepted: PendingPrompt) {
      const failedCancel = failedCancels.delete(keyOf(sessionId, localId)) || failedCancels.delete(keyOf(sessionId, accepted.id));
      if (failedCancel && !isCancelled(sessionId, localId) && !isCancelled(sessionId, accepted.id)) {
        accepted = { ...accepted, error: 'Cancellation failed; the message was admitted.' };
      }
      if (isCancelled(sessionId, localId) || isCancelled(sessionId, accepted.id)) {
        tombstone(sessionId, accepted.id);
        removeEntry(sessionId, localId);
        try {
          await client.promptInbox!.cancel(sessionId, accepted.id);
        } catch {
          telemetry.warn('prompt.cancel_failed');
          addPending(sessionId, { ...accepted, error: 'Cancellation failed; the message was admitted.' });
        }
        return;
      }
      if (accepted.id !== localId) {
        // The server ignored the client ID. Adopt its record, but never replay
        // this submission automatically.
        telemetry.warn('prompt.id_anomaly');
      }
      addPending(sessionId, accepted);
      removeEntry(sessionId, localId);
    }

    async function admitEntry(sessionId: string, id: string): Promise<PendingPrompt | undefined> {
      let entry = findEntry(sessionId, id);
      if (!entry || isCancelled(sessionId, id)) {
        removeEntry(sessionId, id);
        return undefined;
      }
      // A remotely moved chat must not admit a queued prompt into its old
      // project. Leave the entry queued without spending an attempt.
      try { assertWritable(sessionId); } catch { return undefined; }
      setState(sessionId, id, 'sending');
      try {
        await client.promptInbox!.prepare(entry.input, entry.prepared, { verify: entry.attempts > 0 });
      } catch (error) {
        entry = findEntry(sessionId, id);
        if (!entry) return undefined;
        if (!isCurrent()) {
          setState(sessionId, id, 'queued');
          return undefined;
        }
        if (classifyPrepareFailure(error) === 'reject' || entry.attempts + 1 >= MAX_PREPARE_ATTEMPTS) {
          rejectEntry(sessionId, id, error);
          return undefined;
        }
        markQueued(sessionId, id, error);
        return undefined;
      }
      entry = findEntry(sessionId, id);
      if (!entry || isCancelled(sessionId, id)) {
        removeEntry(sessionId, id);
        return undefined;
      }
      if (!isCurrent()) {
        setState(sessionId, id, 'queued');
        return undefined;
      }
      updateEntry(sessionId, id, (current) => ({ ...current, prepared: { ...entry!.prepared }, attempted: true }));
      try { assertWritable(sessionId); } catch { setState(sessionId, id, 'queued'); return undefined; }
      try {
        const result = await client.promptInbox!.submit(entry.input, entry.prompt.delivery);
        if (waiting.has(id)) admitted.set(id, result);
        await recordAdmission(sessionId, id, result);
        return result;
      } catch (error) {
        if (!isCurrent()) return undefined;
        if (classifyAdmissionFailure(error) === 'reject') {
          rejectEntry(sessionId, id, error);
          return undefined;
        }
        markUncertain(sessionId, id, error);
        return undefined;
      }
    }

    function drainSession(sessionId: string): Promise<void> {
      const active = draining.get(sessionId);
      if (active) return active;
      const task = (async () => {
        while (isCurrent()) {
          const ordered = [...(readOutbox().bySession[sessionId] ?? [])].sort((a, b) => a.sequence - b.sequence);
          const head = ordered[0];
          if (!head || head.prompt.state !== 'queued') return;
          if (head.nextAttemptAt && clock() < head.nextAttemptAt) return;
          if (head.attempts >= MAX_PREPARE_ATTEMPTS) {
            rejectEntry(sessionId, head.prompt.id, head.error ?? new Error('OpenCode could not prepare that message.'));
            return;
          }
          if (!await admitEntry(sessionId, head.prompt.id)) return;
        }
      })().catch(() => undefined);
      draining.set(sessionId, task);
      void task.finally(() => {
        if (draining.get(sessionId) === task) draining.delete(sessionId);
        // A connection switch during preparation leaves the entry queued for
        // the new client; start its drain once the stale one settles.
        if (!isCurrent()) flush();
      });
      return task;
    }

    function recoverStuckSending() {
      for (const [sessionId, entries] of Object.entries(readOutbox().bySession)) {
        if (draining.has(sessionId)) continue;
        for (const entry of entries) {
          if (entry.prompt.state !== 'sending') continue;
          updateEntry(sessionId, entry.prompt.id, (current) => ({
            ...current,
            prompt: { ...current.prompt, state: current.attempted ? 'uncertain' : 'queued' },
          }));
        }
      }
    }

    async function refreshMessages(sessionId: string, silent = false, options?: TranscriptReadOptions) {
      if (!isCurrent()) return [];
      if (!client.promptInbox) return readMessages(sessionId, silent, options);
      if ((options?.messageId || options?.messageIds?.length) && !options.delivered) return readMessages(sessionId, silent, options);
      const revision = bumpRevision(sessionId);
      const [pending, notices] = await Promise.all([
        getSessionInbox(client, sessionId).catch(() => undefined),
        getSessionNotices(client, sessionId).catch(() => undefined),
      ]);
      const records = options?.inboxOnly ? [] : await readMessages(sessionId, silent, options);
      if (!isCurrent()) return records;
      if (options?.delivered && pending && !pending.some((prompt) => prompt.id === options.inboxID)) {
        const pendingIds = new Set(pending.map((prompt) => prompt.id));
        const server = cache.getQueryData<PromptSnapshot>(key)?.prompts[sessionId] ?? [];
        const previous = mergePrompts(server, readOutbox().bySession[sessionId] ?? []);
        const candidates = previous.filter((prompt) => (prompt.state === 'sending' || prompt.state === 'waiting') && !pendingIds.has(prompt.id));
        const deliveredPrompt = options.inboxID
          ? previous.find((prompt) => prompt.id === options.inboxID) ?? candidates[0]
          : candidates[0];
        if (deliveredPrompt) {
          appendUserMessage?.(sessionId, {
            id: options.inboxID ?? deliveredPrompt.id,
            createdAt: deliveredPrompt.createdAt,
            text: deliveredPrompt.text,
            attachments: deliveredPrompt.attachments.map(liveAttachment),
            ...(deliveredPrompt.quotes?.length ? { quotes: deliveredPrompt.quotes } : {}),
          });
        }
      }
      if (revisions.get(sessionId) === revision && (pending || notices)) {
        const delivered = new Set(records.map((record) => record.info.id));
        const pendingById = new Map((pending ?? []).map((prompt) => [prompt.id, prompt]));
        for (const entry of readOutbox().bySession[sessionId] ?? []) {
          if (entry.prompt.state !== 'uncertain' && entry.prompt.state !== 'sending') continue;
          const serverPrompt = pendingById.get(entry.prompt.id);
          if (serverPrompt) await recordAdmission(sessionId, entry.prompt.id, serverPrompt);
          else if (delivered.has(entry.prompt.id)) removeEntry(sessionId, entry.prompt.id);
        }
        cache.setQueryData<PromptSnapshot>(key, (current = EMPTY_SNAPSHOT) => ({
          prompts: pending ? { ...current.prompts, [sessionId]: pending.filter((prompt) => !delivered.has(prompt.id)).sort((a, b) => a.createdAt - b.createdAt) } : current.prompts,
          notices: notices ? { ...current.notices, [sessionId]: notices.filter((notice) => !delivered.has(notice.id)) } : current.notices,
        }));
      }
      return records;
    }

    async function submitPrompt(input: PromptInput, delivery: PromptDelivery): Promise<PromptAdmissionOutcome> {
      if (!isCurrent()) return 'not-submitted';
      if (!client.promptInbox) {
        await submitLegacyPrompt(client, input);
        return 'accepted';
      }
      const sessionId = input.sessionID;
      const id = input.id ?? newMessageId();
      const stableInput: PromptInput = { ...input, id };
      const sequence = readOutbox().sequence + 1;
      const prompt: PendingPrompt = {
        id, sessionId, createdAt: clock(), delivery, state: 'queued', text: promptText(stableInput),
        attachments: (stableInput.parts ?? []).filter((part) => part.type === 'file').map(promptAttachment),
        ...(stableInput.quotes?.length ? { quotes: stableInput.quotes } : {}),
      };
      const entry: PromptOutboxEntry = {
        prompt, input: stableInput, sequence, prepared: { ...EMPTY_PREPARATION }, attempted: false, attempts: 0,
      };
      changeOutbox((outbox) => ({
        sequence,
        bySession: { ...outbox.bySession, [sessionId]: [...(outbox.bySession[sessionId] ?? []), entry] },
      }));
      if (!current?.online) return 'queued';
      waiting.add(id);
      try {
        await drainSession(sessionId);
        if (findEntry(sessionId, id)?.prompt.state === 'queued') await drainSession(sessionId);
        const result = admitted.get(id);
        if (result) return 'accepted';
        const settled = findEntry(sessionId, id);
        if (settled?.prompt.state === 'rejected') {
          // The direct-send caller restores the composer from this error.
          removeEntry(sessionId, id);
          throw new Error(settled.prompt.error ?? 'OpenCode rejected that message.');
        }
        if (settled?.prompt.state === 'uncertain') return 'uncertain';
        if (settled?.prompt.state === 'queued' || settled?.prompt.state === 'sending') return 'queued';
        return 'not-submitted';
      } finally {
        waiting.delete(id);
        admitted.delete(id);
      }
    }

    async function flushQueued() {
      if (flushing || !client.promptInbox || !current?.connected || !current.online || !isCurrent()) return;
      recoverStuckSending();
      const outbox = readOutbox();
      const sessions = Object.entries(outbox.bySession)
        .filter(([, entries]) => entries.some((entry) => entry.prompt.state === 'queued'))
        .map(([sessionId]) => sessionId);
      if (sessions.length === 0) return;
      flushing = true;
      try {
        await Promise.all(sessions.map((sessionId) => drainSession(sessionId)));
      } finally {
        flushing = false;
      }
    }

    async function cancelPrompt(sessionId: string, promptId: string, options?: { preserveMedia?: boolean }): Promise<PromptInput | undefined> {
      if (!isCurrent()) return undefined;
      const entry = findEntry(sessionId, promptId);
      const serverPrompt = cache.getQueryData<PromptSnapshot>(key)?.prompts[sessionId]?.find((prompt) => prompt.id === promptId);
      const restored = entry ? entry.input : serverPromptInput(sessionId, serverPrompt);
      let result = restored;
      const needsServer = Boolean(serverPrompt) || Boolean(entry && entry.prompt.state !== 'rejected'
        && (entry.attempted || entry.prompt.state === 'sending' || entry.prompt.state === 'uncertain'));
      if (needsServer) {
        if (!client.promptInbox) throw new Error('Prompt cancellation is unavailable.');
        // Materialize before cancellation. If it fails, the inbox row and its
        // blobs are untouched and the caller keeps the original prompt.
        if (options?.preserveMedia && restored) {
          if (!readMedia) throw new Error('Attachment content is unavailable.');
          result = await preserveInputMedia(restored, readMedia);
          if (!isCurrent()) return undefined;
        }
        try {
          await client.promptInbox.cancel(sessionId, promptId);
        } catch (error) {
          failedCancels.add(keyOf(sessionId, promptId));
          throw error;
        }
        failedCancels.delete(keyOf(sessionId, promptId));
        if (!isCurrent()) return result;
      }
      tombstone(sessionId, promptId);
      removeEntry(sessionId, promptId);
      removeFromPending(sessionId, promptId);
      void drainSession(sessionId);
      return result;
    }

    function cancelLocalPrompt(sessionId: string, promptId: string) {
      if (!isCurrent()) return;
      tombstone(sessionId, promptId);
      removeEntry(sessionId, promptId);
      removeFromPending(sessionId, promptId);
      void drainSession(sessionId);
    }

    const promotePrompt = createPromptPromotion({ client, identity, cache, isCurrent, refreshMessages });

    return { refreshMessages, submitPrompt, cancelPrompt, cancelLocalPrompt, promotePrompt, flushQueuedPrompts: flushQueued, recoverStuckSending };
  }

  function hasDrainableOutbox(outbox: PromptOutbox) {
    return Object.entries(outbox.bySession).some(([sessionId, entries]) => {
      const head = [...entries].sort((a, b) => a.sequence - b.sequence)[0];
      return head?.prompt.state === 'queued' || (head?.prompt.state === 'sending' && !draining.has(sessionId));
    });
  }

  function flush() {
    if (current) void actions(current).flushQueuedPrompts();
  }

  function updateQueueTimer() {
    const outbox = current ? read(current.scope) : undefined;
    const canFlush = current?.connected && current.online && current.client.promptInbox
      && Boolean(outbox && hasDrainableOutbox(outbox));
    if (!canFlush) {
      if (timer !== undefined) clearInterval(timer);
      timer = undefined;
      return;
    }
    if (timer !== undefined) return;
    // Reachability changes trigger a flush immediately. The timer covers a
    // native radio whose reported state lags the actual transport.
    timer = setInterval(flush, 3000);
    flush();
  }

  return {
    actions,
    configure(input: PromptInboxInput) {
      const previous = current;
      current = input;
      if (!stopListening || previous?.scope !== input.scope) {
        stopListening?.();
        stopListening = subscribe(input.scope, updateQueueTimer);
      }
      if (!previous || previous.scope !== input.scope) cancelled.clear();
      actions(input).recoverStuckSending();
      updateQueueTimer();
      if (previous && previous.client !== input.client && timer !== undefined) flush();
    },
    dispose() {
      current = undefined;
      updateQueueTimer();
      stopListening?.();
      stopListening = undefined;
      revisions.clear();
      cancelled.clear();
      draining.clear();
      waiting.clear();
      admitted.clear();
      failedCancels.clear();
    },
  };
}
