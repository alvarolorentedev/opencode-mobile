import type { AppCore } from '@/runtime/core';

import type { SessionMessageRecord } from '@/shared/presentation/format';
import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import type { OpencodeEvent } from '@/shared/protocol/opencode/events';
import { numberField, stringField } from '@/shared/protocol/opencode/v2/fields';
import { isV2Client } from '@/shared/protocol/opencode/contracts/contract';
import {
  getLiveTranscriptBuffer,
  liveTranscriptRecord,
  reduceLiveEvent,
  seedLiveMessage,
  userMessageRecord,
  type LiveTranscriptBuffer,
  type LiveTranscriptMessage,
  type SettledLiveMessage,
} from '@/features/chat/model/live-transcript';
import { overlayTranscriptSession } from '../model/live-transcript-view';

// One paint per frame budget keeps token deltas from triggering a React render
// per streamed chunk.
const PAINT_INTERVAL_MS = 50;
const LOCAL_SEND_WINDOW_MS = 15_000;
const SEEN_EVENT_LIMIT = 64;
const SETTLED_MESSAGE_LIMIT = 16;
const EMPTY_RECORDS: SessionMessageRecord[] = [];

export type LiveTranscriptInput = {
  scopeKey: string;
  partition?: string;
  client: ScopedOpencodeClient;
  isCurrentClient: (candidate: object) => boolean;
  readCanonicalSession: (sessionId: string) => SessionMessageRecord[];
  recordUsageAndTodos: (sessionId: string, records: SessionMessageRecord[]) => void;
};

function remember(ids: string[], id: string | undefined) {
  if (!id || ids.includes(id)) return ids;
  const next = [...ids, id];
  return next.length > SEEN_EVENT_LIMIT ? next.slice(next.length - SEEN_EVENT_LIMIT) : next;
}

function settleInto(buffer: LiveTranscriptBuffer, sessionId: string, messageId: string, live: LiveTranscriptMessage) {
  const settled = buffer.settled.get(sessionId) ?? new Map<string, SettledLiveMessage>();
  settled.set(messageId, { created: live.created, lastDurableSeq: live.lastDurableSeq, seenEventIds: live.seenEventIds });
  while (settled.size > SETTLED_MESSAGE_LIMIT) {
    const oldest = settled.keys().next().value;
    if (oldest === undefined) break;
    settled.delete(oldest);
  }
  buffer.settled.set(sessionId, settled);
}

export function createLiveTranscript({ store, clock, scopeKey, partition, client, isCurrentClient, readCanonicalSession, recordUsageAndTodos }:
  LiveTranscriptInput & Pick<AppCore, 'store' | 'clock'>) {
  const scopes = store.getState().transcriptLive;
  const readBuffer = () => {
    const buffer = scopes.get(scopeKey);
    return !buffer?.partition || buffer.partition === partition ? buffer : undefined;
  };
  // Stream events write synchronously to the store's buffer. Only a paint
  // revision notifies React, so token deltas do not wake every subscriber.
  const ensureBuffer = () => {
    const previous = scopes.get(scopeKey);
    if (previous?.partition && previous.partition !== partition) scopes.delete(scopeKey);
    const buffer = getLiveTranscriptBuffer(scopes, scopeKey);
    buffer.partition = partition;
    return buffer;
  };
  const paint = () => store.getState().setTranscriptUi(scopeKey, (current) => ({ paintRevision: current.paintRevision + 1 }));
  const timers: Record<string, ReturnType<typeof setTimeout>> = {};
  const ledger = new Set<string>();

  const flush = (sessionId: string) => {
    delete timers[sessionId];
    const session = readBuffer()?.messages.get(sessionId);
    if (!session) return;
    paint();
    if (ledger.delete(sessionId)) {
      recordUsageAndTodos(sessionId, [...session.values()].map(liveTranscriptRecord));
    }
  };

  const scheduleFlush = (sessionId: string) => {
    if (timers[sessionId]) return;
    timers[sessionId] = setTimeout(() => flush(sessionId), PAINT_INTERVAL_MS);
  };

  const clearTimer = (sessionId: string) => {
    const timer = timers[sessionId];
    if (timer) clearTimeout(timer);
    delete timers[sessionId];
  };

  const applyEvent = (event: OpencodeEvent) => {
    if (!isV2Client(client) || !isCurrentClient(client)) return false;
    if (event.type === 'compatibility' || !('data' in event)) return false;
    const data = event.data as Record<string, unknown>;
    const sessionId = stringField(data.sessionID);
    if (!sessionId) return false;
    const buffer = readBuffer();
    const session = buffer?.messages.get(sessionId);
    if (event.type === 'session.usage.updated') return true;
    const messageId = stringField(data.assistantMessageID);
    if (!messageId) return false;
    const eventId = typeof event.id === 'string' ? event.id : undefined;
    const durableSeq = typeof event.durable?.seq === 'number' ? event.durable.seq : undefined;
    const settled = buffer?.settled.get(sessionId)?.get(messageId);
    const live = session?.get(messageId);
    const records = readCanonicalSession(sessionId);
    if (!live && !settled && !records?.length && !buffer?.localUsers.get(sessionId)?.length) return false;

    if (!live && settled) {
      if ((eventId && settled.seenEventIds.includes(eventId))
        || (durableSeq !== undefined && durableSeq <= settled.lastDurableSeq)) return true;
      if (event.type !== 'session.step.started' && event.type !== 'session.retry.scheduled') return true;
      if (event.type === 'session.step.started' && durableSeq === undefined
        && numberField(data.started) <= settled.created) return true;
      buffer?.settled.get(sessionId)?.delete(messageId);
    } else if (live) {
      // Durable session events are published under the bus aggregate lock in
      // sequence order. Ephemeral deltas have no sequence and are deduped by ID.
      if ((eventId && live.seenEventIds.includes(eventId))
        || (durableSeq !== undefined && durableSeq <= live.lastDurableSeq)) return true;
      if (event.type === 'session.step.started' && durableSeq === undefined
        && numberField(data.started) <= live.created) return true;
    }

    const held = records?.find((record) => record.info.id === messageId);
    const heldCompleted = held?.info.role === 'assistant' && held.info.time.completed !== undefined;
    // Tombstones are bounded. A completed canonical record remains a fallback
    // guard: only a start/retry may reopen it, and a start from the same or an
    // older attempt is stale.
    if (!live && !settled && heldCompleted
      && event.type !== 'session.step.started' && event.type !== 'session.retry.scheduled') return true;
    if (event.type === 'session.step.started' && !live && !settled && held
      && numberField(data.started) <= held.info.time.created) return true;
    let previous = live;
    if (!previous && held) previous = seedLiveMessage(held);
    const result = reduceLiveEvent(previous, event);
    if (result.kind === 'consumed') return true;
    if (result.kind !== 'update') return false;
    const message = result.message;
    message.seenEventIds = remember(message.seenEventIds, eventId);
    message.lastDurableSeq = Math.max(message.lastDurableSeq, durableSeq ?? 0, settled?.lastDurableSeq ?? 0);
    message.revision += 1;
    if (settled) {
      for (const id of settled.seenEventIds) message.seenEventIds = remember(message.seenEventIds, id);
    }
    const target = session ?? new Map<string, LiveTranscriptMessage>();
    target.set(messageId, message);
    const owner = buffer?.partition === partition && buffer ? buffer : ensureBuffer();
    owner.messages.set(sessionId, target);
    if (result.ledger) ledger.add(sessionId);
    scheduleFlush(sessionId);
    return true;
  };

  const liveMessageIds = (sessionId: string) => {
    const session = readBuffer()?.messages.get(sessionId);
    if (!session) return [];
    return [...session.values()].sort((left, right) => left.created - right.created).map((message) => message.messageID);
  };

  const snapshot = (sessionId: string, messageId: string) => {
    const message = readBuffer()?.messages.get(sessionId)?.get(messageId);
    return message ? { created: message.created, revision: message.revision } : undefined;
  };

  const snapshotSession = (sessionId: string) => {
    const snapshots = new Map<string, { created: number; revision: number }>();
    for (const message of readBuffer()?.messages.get(sessionId)?.values() ?? []) {
      snapshots.set(message.messageID, { created: message.created, revision: message.revision });
    }
    return snapshots;
  };

  const settle = (sessionId: string, messageId: string) => {
    const buffer = readBuffer();
    const messages = buffer?.messages;
    const session = messages?.get(sessionId);
    const live = session?.get(messageId);
    if (!buffer || !session || !live) return;
    if (ledger.has(sessionId)) flush(sessionId);
    settleInto(buffer, sessionId, messageId, live);
    session.delete(messageId);
    if (session.size === 0) {
      messages?.delete(sessionId);
      clearTimer(sessionId);
      ledger.delete(sessionId);
    }
    paint();
  };

  const clearSession = (sessionId: string) => {
    const buffer = readBuffer();
    const messagesRemoved = buffer?.messages.delete(sessionId);
    const settledRemoved = buffer?.settled.delete(sessionId);
    const localRemoved = buffer?.localUsers.delete(sessionId);
    ledger.delete(sessionId);
    clearTimer(sessionId);
    if (messagesRemoved || settledRemoved || localRemoved) paint();
  };

  const overlay = (sessionId: string, records: SessionMessageRecord[]) => {
    return overlayTranscriptSession(readBuffer(), sessionId, records);
  };

  // Local user messages are superseded by their persisted copy independently of
  // assistant live messages, which settle only through a confirmed server read.
  const adopt = (sessionId: string, _page: SessionMessageRecord[] = EMPTY_RECORDS) => {
    const buffer = readBuffer();
    const users = buffer?.localUsers;
    const localUsers = users?.get(sessionId);
    if (!localUsers?.length) return;
    const records = readCanonicalSession(sessionId) ?? EMPTY_RECORDS;
    const known = new Set(records.map((record) => record.info.id));
    const remaining = localUsers.filter((record) => !known.has(record.info.id));
    if (remaining.length === localUsers.length) return;
    if (remaining.length === 0) users?.delete(sessionId);
    else users?.set(sessionId, remaining);
    paint();
  };

  const appendUserMessage = (sessionId: string, input: {
    id: string;
    createdAt: number;
    text: string;
    attachments: { url: string; mime?: string; filename?: string }[];
    quotes?: import('@/shared/protocol/opencode/prompt-inbox').PromptQuote[];
  }) => {
    if (readCanonicalSession(sessionId)?.some((item) => item.info.id === input.id)) return;
    const users = ensureBuffer().localUsers;
    const local = users.get(sessionId) ?? EMPTY_RECORDS;
    users.set(sessionId, [...local.filter((item) => item.info.id !== input.id), userMessageRecord({ sessionID: sessionId, ...input })]);
    paint();
  };

  const hasLocalUsers = (sessionId: string) => Boolean(readBuffer()?.localUsers.get(sessionId)?.length);

  const isLocalSendRecent = (sessionId: string) => {
    const timestamps = readBuffer()?.localSends;
    const sentAt = timestamps?.get(sessionId);
    if (sentAt === undefined) return false;
    if (clock() - sentAt > LOCAL_SEND_WINDOW_MS) {
      timestamps?.delete(sessionId);
      return false;
    }
    return true;
  };

  const reset = () => {
    const hadBuffer = Boolean(readBuffer()) && scopes.delete(scopeKey);
    ledger.clear();
    for (const timer of Object.values(timers)) clearTimeout(timer);
    for (const id of Object.keys(timers)) delete timers[id];
    if (hadBuffer) paint();
  };

  const prune = (keepIds: Set<string>) => {
    const buffer = readBuffer();
    if (!buffer) return;
    for (const sessionId of new Set([
      ...buffer.messages.keys(),
      ...buffer.settled.keys(),
      ...buffer.localUsers.keys(),
    ])) {
      if (!keepIds.has(sessionId)) clearSession(sessionId);
    }
  };

  function dispose() { reset(); }
  return {
    applyEvent, liveMessageIds, snapshot, snapshotSession, settle, clearSession,
    overlay, adopt, appendUserMessage, hasLocalUsers, isLocalSendRecent, reset, prune, dispose,
  };
}
