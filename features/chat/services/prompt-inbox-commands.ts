import type { QueryClient } from '@tanstack/react-query';

import type { PromptOutbox } from '@/runtime/core';
import type { TranscriptReadOptions } from '@/shared/contracts/transcript-read';
import type { SessionMessageRecord } from '@/shared/presentation/format';
import { telemetry } from '@/shared/observability/client';
import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import { newMessageId } from '@/shared/protocol/opencode/ids';
import { EMPTY_PREPARATION, type PendingNotice, type PendingPrompt, type PromptDelivery, type PromptInput, type PromptPreparation } from '@/shared/protocol/opencode/prompt-inbox';
import { getSessionInbox, getSessionNotices, submitLegacyPrompt } from '@/shared/protocol/services/session-service';
import type { QueryIdentity } from '@/shared/server-data/keys';
import { getErrorMessage } from '@/shared/utilities/error-message';

import { promptInboxKey } from './queries';
type PromptOutboxEntry = PromptOutbox['bySession'][string][number];
const EMPTY_PROMPTS: Record<string, PendingPrompt[]> = {};
const EMPTY_NOTICES: Record<string, PendingNotice[]> = {};
const MAX_PREPARE_ATTEMPTS = 3;
const RETRY_DELAYS_MS = [3_000, 10_000, 30_000] as const;
const AMBIGUOUS_STATUS = new Set([408, 502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 527, 530]);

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

function mergePrompts(server: PendingPrompt[], local: PromptOutboxEntry[]) {
  const byId = new Map<string, PendingPrompt>();
  for (const entry of local) byId.set(entry.prompt.id, entry.prompt);
  // The server copy wins when the same prompt is both local and admitted.
  for (const prompt of server) byId.set(prompt.id, prompt);
  return [...byId.values()].sort((a, b) => a.createdAt - b.createdAt);
}

function promptText(input: PromptInput) {
  return (input.parts ?? []).filter((part) => part.type === 'text').map((part) => part.text).join('\n\n');
}

function statusOf(error: unknown) {
  const record = error as { status?: unknown; cause?: { status?: unknown } } | undefined;
  const status = record?.status ?? record?.cause?.status;
  return typeof status === 'number' ? status : undefined;
}

function isAbort(error: unknown) {
  return error instanceof Error && (error.name === 'AbortError' || /abort|cancel/i.test(error.message));
}

// Preparation never reached admission. A transport/5xx failure is safe to
// retry; a definite HTTP rejection is not.
function classifyPrepareFailure(error: unknown): 'retry' | 'reject' | 'cancel' {
  if (isAbort(error)) return 'cancel';
  const status = statusOf(error);
  if (status === undefined || AMBIGUOUS_STATUS.has(status)) return 'retry';
  return 'reject';
}

// Admission may have reached the server. Anything without a definite response
// is ambiguous and must never be replayed automatically. 409 is definite but
// means the ID conflicts with another record, so it is also not retryable with
// the same ID.
function classifyAdmissionFailure(error: unknown): 'ambiguous' | 'reject' | 'cancel' {
  if (isAbort(error)) return 'cancel';
  const status = statusOf(error);
  if (status === undefined || AMBIGUOUS_STATUS.has(status)) return 'ambiguous';
  return 'reject';
}

type ReadMessages = (sessionId: string, silent?: boolean, options?: TranscriptReadOptions) => Promise<SessionMessageRecord[]>;

export type PromptInboxBinding = {
  client: ScopedOpencodeClient;
  identity: QueryIdentity;
  scope: string;
  isCurrentClient: (candidate: object) => boolean;
  readMessages: ReadMessages;
  appendUserMessage?: (sessionId: string, input: {
    id: string; createdAt: number; text: string;
    attachments: { url: string; mime?: string; filename?: string }[];
  }) => void;
};

type PromptInboxInput = PromptInboxBinding & { connected: boolean; online: boolean };

function keyOf(sessionId: string, id: string) {
  return `${sessionId}\0${id}`;
}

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
  const inFlight = new Set<string>();

  function actions(binding: PromptInboxBinding) {
    const { client, identity, scope, isCurrentClient, readMessages, appendUserMessage } = binding;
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
    async function cancelServerPrompt(sessionId: string, id: string) {
      if (!client.promptInbox) return;
      await client.promptInbox.cancel(sessionId, id).catch(() => undefined);
    }
    function removeFromPending(sessionId: string, id: string) {
      bumpRevision(sessionId);
      cache.setQueryData<PromptSnapshot>(key, (current = EMPTY_SNAPSHOT) => ({
        ...current,
        prompts: { ...current.prompts, [sessionId]: (current.prompts[sessionId] ?? []).filter((prompt) => prompt.id !== id) },
      }));
    }

    function recordAdmission(sessionId: string, localId: string, admitted: PendingPrompt) {
      if (isCancelled(sessionId, localId) || isCancelled(sessionId, admitted.id)) {
        tombstone(sessionId, admitted.id);
        removeEntry(sessionId, localId);
        void cancelServerPrompt(sessionId, admitted.id);
        return;
      }
      if (admitted.id !== localId) {
        // The server ignored the client ID. Adopt its record, but never replay
        // this submission automatically.
        telemetry.warn('prompt.id_anomaly');
      }
      if (isCurrent()) {
        bumpRevision(sessionId);
        cache.setQueryData<PromptSnapshot>(key, (current = EMPTY_SNAPSHOT) => ({
          ...current,
          prompts: {
            ...current.prompts,
            [sessionId]: [...(current.prompts[sessionId] ?? []).filter((item) => item.id !== localId && item.id !== admitted.id), admitted]
              .sort((a, b) => a.createdAt - b.createdAt),
          },
        }));
      }
      removeEntry(sessionId, localId);
    }

    async function admitEntry(sessionId: string, id: string): Promise<PendingPrompt | undefined> {
      const flightKey = keyOf(sessionId, id);
      if (inFlight.has(flightKey)) return undefined;
      inFlight.add(flightKey);
      try {
        let entry = findEntry(sessionId, id);
        if (!entry || isCancelled(sessionId, id)) {
          removeEntry(sessionId, id);
          return undefined;
        }
        setState(sessionId, id, 'sending');
        try {
          await client.promptInbox!.prepare(entry.input, entry.prepared);
        } catch (error) {
          const failure = classifyPrepareFailure(error);
          if (failure === 'cancel') {
            tombstone(sessionId, id);
            removeEntry(sessionId, id);
            return undefined;
          }
          entry = findEntry(sessionId, id);
          if (!entry) return undefined;
          if (failure === 'reject') {
            rejectEntry(sessionId, id, error);
            return undefined;
          }
          if (entry.attempts + 1 >= MAX_PREPARE_ATTEMPTS) {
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
        // Persist preparation progress even when the next step fails.
        updateEntry(sessionId, id, (current) => ({ ...current, prepared: { ...entry!.prepared } }));
        updateEntry(sessionId, id, (current) => ({ ...current, attempted: true }));
        try {
          const admitted = await client.promptInbox!.submit(entry.input, entry.prompt.delivery);
          recordAdmission(sessionId, id, admitted);
          return admitted;
        } catch (error) {
          const failure = classifyAdmissionFailure(error);
          if (failure === 'cancel') {
            tombstone(sessionId, id);
            removeEntry(sessionId, id);
            return undefined;
          }
          if (failure === 'reject') {
            rejectEntry(sessionId, id, error);
            return undefined;
          }
          markUncertain(sessionId, id, error);
          return undefined;
        }
      } finally {
        inFlight.delete(flightKey);
      }
    }

    function recoverStuckSending() {
      for (const [sessionId, entries] of Object.entries(readOutbox().bySession)) {
        for (const entry of entries) {
          if (entry.prompt.state !== 'sending' || inFlight.has(keyOf(sessionId, entry.prompt.id))) continue;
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
      // A targeted assistant reconcile does not change the pending stack. Skipping
      // the inbox read also avoids re-downloading a queued prompt's attachments.
      if ((options?.messageId || options?.messageIds?.length) && !options.delivered) return readMessages(sessionId, silent, options);
      const revision = bumpRevision(sessionId);
      // Read the inbox first: a delivery committed between reads will already be
      // in the following transcript snapshot. Failed inbox reads retain the stack.
      const [pending, notices] = await Promise.all([
        getSessionInbox(client, sessionId).catch(() => undefined),
        getSessionNotices(client, sessionId).catch(() => undefined),
      ]);
      // Inbox transitions only need the pending stack. Reading the transcript for
      // them would re-download the newly delivered prompt and its attachments.
      const records = options?.inboxOnly ? [] : await readMessages(sessionId, silent, options);
      if (!isCurrent()) return records;
      if (options?.delivered && pending && !pending.some((prompt) => prompt.id === options.inboxID)) {
        // A delivered prompt becomes a transcript record from its pending data;
        // the stored message (and its inline attachment bytes) is never fetched.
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
            attachments: deliveredPrompt.attachments.map((attachment) => ({ url: attachment.uri, mime: attachment.mime, filename: attachment.filename })),
          });
        }
      }
      if (revisions.get(sessionId) === revision && (pending || notices)) {
        const delivered = new Set(records.map((record) => record.info.id));
        // A local prompt that already exists on the server is adopted or removed
        // here, so a lost admission response never leaves a duplicate card.
        const pendingById = new Map((pending ?? []).map((prompt) => [prompt.id, prompt]));
        for (const entry of readOutbox().bySession[sessionId] ?? []) {
          if (entry.prompt.state !== 'uncertain' && entry.prompt.state !== 'sending') continue;
          const serverPrompt = pendingById.get(entry.prompt.id);
          if (serverPrompt) {
            recordAdmission(sessionId, entry.prompt.id, serverPrompt);
          } else if (delivered.has(entry.prompt.id)) {
            removeEntry(sessionId, entry.prompt.id);
          }
        }
        cache.setQueryData<PromptSnapshot>(key, (current = EMPTY_SNAPSHOT) => ({
          prompts: pending ? { ...current.prompts, [sessionId]: pending.filter((prompt) => !delivered.has(prompt.id)).sort((a, b) => a.createdAt - b.createdAt) } : current.prompts,
          notices: notices ? { ...current.notices, [sessionId]: notices.filter((notice) => !delivered.has(notice.id)) } : current.notices,
        }));
      }
      return records;
    }

    async function submitPrompt(input: PromptInput, delivery: PromptDelivery) {
      if (!isCurrent()) return;
      if (!client.promptInbox) {
        await submitLegacyPrompt(client, input);
        return;
      }
      const sessionId = input.sessionID;
      const id = input.id ?? newMessageId();
      const stableInput: PromptInput = { ...input, id };
      const sequence = readOutbox().sequence + 1;
      const offline = !current?.online;
      const prompt: PendingPrompt = {
        id, sessionId, createdAt: clock(), delivery, state: offline ? 'queued' : 'sending', text: promptText(stableInput),
        attachments: (stableInput.parts ?? []).filter((part) => part.type === 'file').map((part) => ({ uri: part.url, mime: part.mime, filename: part.filename })),
      };
      const entry: PromptOutboxEntry = {
        prompt,
        input: stableInput,
        sequence,
        prepared: { ...EMPTY_PREPARATION },
        attempted: false,
        attempts: 0,
      };
      changeOutbox((outbox) => ({
        sequence,
        bySession: { ...outbox.bySession, [sessionId]: [...(outbox.bySession[sessionId] ?? []), entry] },
      }));
      if (offline) return;
      const admitted = await admitEntry(sessionId, id);
      if (admitted) return admitted;
      const settled = findEntry(sessionId, id);
      if (settled?.prompt.state === 'rejected') {
        // The direct-send caller restores the composer draft from this error;
        // keeping a rejected card would duplicate the same input.
        removeEntry(sessionId, id);
        throw new Error(settled.prompt.error ?? 'OpenCode rejected that message.');
      }
      return undefined;
    }

    async function flushQueued() {
      if (flushing || !client.promptInbox || !current?.connected || !current.online || !isCurrent()) return;
      recoverStuckSending();
      const sessions = Object.keys(readOutbox().bySession);
      if (sessions.length === 0) return;
      flushing = true;
      try {
        for (const sessionId of sessions) {
          if (!current?.connected || !current?.online || !isCurrent()) return;
          const entries = [...(readOutbox().bySession[sessionId] ?? [])].sort((a, b) => a.sequence - b.sequence);
          for (const entry of entries) {
            if (!current?.connected || !current?.online || !isCurrent()) return;
            if (entry.prompt.state !== 'queued') break;
            if (entry.nextAttemptAt && clock() < entry.nextAttemptAt) break;
            if (entry.attempts >= MAX_PREPARE_ATTEMPTS) {
              rejectEntry(sessionId, entry.prompt.id, entry.error ?? new Error('OpenCode could not prepare that message.'));
              break;
            }
            const admitted = await admitEntry(sessionId, entry.prompt.id);
            if (!admitted) break;
          }
        }
      } finally {
        flushing = false;
      }
    }

    async function cancelPrompt(sessionId: string, promptId: string) {
      if (!isCurrent()) return;
      tombstone(sessionId, promptId);
      const local = findEntry(sessionId, promptId);
      if (local) removeEntry(sessionId, promptId);
      if (client.promptInbox) {
        // A queued entry may already have reached the server without a response.
        // Cancelling an unavailable item is a server-side no-op.
        await cancelServerPrompt(sessionId, promptId);
      }
      if (!isCurrent()) return;
      removeFromPending(sessionId, promptId);
    }

    function cancelLocalPrompt(sessionId: string, promptId: string) {
      if (!isCurrent()) return;
      tombstone(sessionId, promptId);
      removeEntry(sessionId, promptId);
      removeFromPending(sessionId, promptId);
    }

    return { refreshMessages, submitPrompt, cancelPrompt, cancelLocalPrompt, flushQueuedPrompts: flushQueued, recoverStuckSending };
  }

  function flush() {
    if (current) void actions(current).flushQueuedPrompts();
  }

  function updateQueueTimer() {
    const canFlush = current?.connected && current.online && current.client.promptInbox
      && Object.values(read(current.scope)?.bySession ?? {}).some((entries) => entries.some(({ prompt }) => prompt.state === 'queued'));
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
      inFlight.clear();
    },
  };
}
