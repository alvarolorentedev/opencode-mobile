import type { AppCore } from '@/runtime/core';
import { isOlderMessageRecord, mergeSessionMessageWindow, type SessionMessageRecord } from '@/shared/presentation/format';
import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import type { TranscriptReadOptions, TranscriptRefreshMode } from '@/shared/contracts/transcript-read';
import { pruneByKeepIds } from '@/shared/utilities/prune';
import { hydrateTranscriptCache } from '@/features/chat/services/transcript-cache';
import { coalesceRead } from '@/shared/protocol/opencode/in-flight';
import { isV2Client } from '@/shared/protocol/opencode/contracts/contract';
import { toMessageRecord } from '@/shared/protocol/opencode/v2/mappers';
import { getSessionMessage as svcGetSessionMessage, getSessionMessages as svcGetSessionMessages, MAX_MESSAGE_PAGE_LIMIT, TRANSCRIPT_PAGE_LIMIT } from '@/shared/protocol/services/session-service';
import type { createLiveTranscript } from './live-transcript-controller';
import type { transcriptAccess } from './transcript-queries';
import type { createTranscriptMetadata } from './transcript-metadata';

// One newest-window read when a session opens (or history is rewritten).
// Older history is fetched in full batches of the same size, one per explicit
// scroll-to-top, so reaching the first message never triggers a page loop.
// The native message endpoint rejects pages larger than 200.
const INITIAL_TRANSCRIPT_LIMIT = MAX_MESSAGE_PAGE_LIMIT;
const OLDER_TRANSCRIPT_LIMIT = MAX_MESSAGE_PAGE_LIMIT;
const MAX_LIVE_TARGET_READS = 20;
const RECOVERY_PAGE_LIMIT = MAX_MESSAGE_PAGE_LIMIT;

type TranscriptFlags = Record<string, boolean>;
const EMPTY_FLAGS: TranscriptFlags = {};

type TargetRead = 'settled' | 'kept' | 'unsupported' | 'failed';
type LiveReadResponse = {
  message: Awaited<ReturnType<typeof svcGetSessionMessage>>;
  snapshot?: { created: number; revision: number };
  generation: number;
};

function mergeTargetRecord(previous: SessionMessageRecord[], record: SessionMessageRecord, protectCompleted: boolean) {
  const index = previous.findIndex((item) => item.info.id === record.info.id);
  if (index >= 0) {
    if (protectCompleted && isOlderMessageRecord(previous[index], record)) return { records: previous, accepted: false, outOfWindow: false };
    const next = previous.slice();
    next[index] = record;
    return { records: next, accepted: true, outOfWindow: false };
  }
  const tail = previous[previous.length - 1];
  if (!tail || record.info.time.created >= tail.info.time.created) {
    return { records: [...previous, record], accepted: true, outOfWindow: false };
  }
  return { records: previous, accepted: false, outOfWindow: true };
}

type LifecycleInput = {
  store: AppCore['store'];
  access: ReturnType<typeof transcriptAccess>;
  live: Omit<ReturnType<typeof createLiveTranscript>, 'dispose'>;
  metadata: Omit<ReturnType<typeof createTranscriptMetadata>, 'key'>;
  scopeKey: string;
  client: ScopedOpencodeClient;
  connectionScope: string;
  activeProjectPath?: string;
  isCurrentClient: (candidate: object) => boolean;
  setIsRefreshingMessages: (value: boolean) => void;
  recordUsageAndTodos: (sessionId: string, records: SessionMessageRecord[]) => void;
  readDisplayedSession: (sessionId: string) => SessionMessageRecord[];
};

export function createTranscriptLifecycle({
  store, access, live, metadata, scopeKey, client, connectionScope, activeProjectPath, isCurrentClient,
  setIsRefreshingMessages, recordUsageAndTodos, readDisplayedSession,
}: LifecycleInput) {
  const { read: readCanonicalSession, window: readMessageWindow } = access;
  const { setUsageStepsBySession, setTodoRecordsBySession } = metadata;
  let hydrationRequests: Record<string, symbol> = {};
  let olderRequests: Record<string, symbol> = {};
  let targetCursors: Record<string, number> = {};
  // Survives per-session read-state resets so an in-flight recovery cannot
  // modify a transcript after revert, compaction, reset or window rewrite.
  let operationGeneration = 0;
  // Transcript reads can overlap: a cold window, a prompt-send refresh, a
  // history page, and event-driven tails may all be in flight together. A
  // window rewrite starts a new generation so older responses cannot replace
  // it, while tail request ids let a late page fill gaps without adopting an
  // older window over a newer one.
  let reads: Record<string, { generation: number; tailRequest: number; tailApplied: number }> = {};

  const readStateFor = (sessionId: string) => {
    let state = reads[sessionId];
    if (!state) {
      state = { generation: 0, tailRequest: 0, tailApplied: 0 };
      reads[sessionId] = state;
    }
    return state;
  };

  function dispose() {
    operationGeneration += 1;
    olderRequests = {};
    hydrationRequests = {};
    reads = {};
    targetCursors = {};
    const view = store.getState().transcriptUi[scopeKey];
    if (view) store.getState().setTranscriptUi(scopeKey, { loadingOlderBySession: EMPTY_FLAGS, hydratingSessionIds: EMPTY_FLAGS });
  }

  function hydrate(currentSessionId: string | undefined, isSelected: () => boolean) {
    if (!currentSessionId || !activeProjectPath) return;
    const held = readCanonicalSession(currentSessionId);
    if (held.length > 0) {
      // A disk-restored tail has records but no server paging cursor.
      if (!readMessageWindow(currentSessionId)) recordUsageAndTodos(currentSessionId, held);
      return;
    }
    const requestedSession = currentSessionId;
    void hydrateTranscriptCache(connectionScope, activeProjectPath, requestedSession, (records) => {
      // A live refresh may have painted first; never let the cache overwrite a
      // fresher window or a session the user has already left.
      if (readCanonicalSession(requestedSession).length > 0) return;
      access.restore(requestedSession, records);
      recordUsageAndTodos(requestedSession, records);
    }, () => isSelected() && isCurrentClient(client));
  }

  const beginHydration = (sessionId: string) => {
    const request = Symbol();
    hydrationRequests[sessionId] = request;
    store.getState().setTranscriptUi(scopeKey, (current) => ({
      hydratingSessionIds: { ...current.hydratingSessionIds, [sessionId]: true },
    }));
    return () => {
      if (hydrationRequests[sessionId] !== request) {
        return;
      }
      delete hydrationRequests[sessionId];
      store.getState().setTranscriptUi(scopeKey, (current) => ({
        hydratingSessionIds: { ...current.hydratingSessionIds, [sessionId]: false },
      }));
    };
  };

  // A completed record is only authoritative for the attempt the live
  // accumulator is on. `revision` changes on every applied event, including
  // ephemeral deltas, so a read that races the stream cannot settle it.
  const settleRead = (sessionId: string, messageIds: string[], snapshots: Map<string, { created: number; revision: number }>) => {
    const canonical = new Map(readCanonicalSession(sessionId).map((record) => [record.info.id, record]));
    for (const messageId of messageIds) {
      const record = canonical.get(messageId);
      if (!record || record.info.role !== 'assistant' || record.info.time.completed === undefined) continue;
      const snapshot = snapshots.get(messageId);
      if (!snapshot) continue;
      const current = live.snapshot(sessionId, messageId);
      if (!current || current.revision !== snapshot.revision) continue;
      if (record.info.time.created < snapshot.created) continue;
      live.settle(sessionId, messageId);
    }
  };

  const readLiveMessage = async (sessionId: string, messageId: string, generation: number): Promise<TargetRead> => {
    if (operationGeneration !== generation) return 'kept';
    let response: LiveReadResponse;
    try {
      response = await coalesceRead(client, `message:${sessionId}:${messageId}:${generation}`, () => {
        // Capture inside the request callback: a caller joining this request
        // must use the revision at the actual network start, not its own.
        const snapshot = live.snapshot(sessionId, messageId);
        const requestGeneration = operationGeneration;
        return svcGetSessionMessage(client, sessionId, messageId).then((message) => ({
          message, snapshot, generation: requestGeneration,
        }));
      });
    } catch (error) {
      const status = (error as { status?: number; cause?: { status?: number } } | undefined)?.status
        ?? (error as { cause?: { status?: number } } | undefined)?.cause?.status;
      return status === 404 || status === 405 ? 'unsupported' : 'failed';
    }
    if (!isCurrentClient(client) || response.generation !== operationGeneration || generation !== operationGeneration) return 'kept';
    const record = toMessageRecord(response.message, sessionId);
    if (!record) return 'kept';
    const previous = readCanonicalSession(sessionId);
    const merged = mergeTargetRecord(previous, record, isV2Client(client));
    if (merged.accepted) access.update(sessionId, () => merged.records);
    const current = live.snapshot(sessionId, messageId);
    const settled = Boolean((merged.accepted || merged.outOfWindow)
      && response.snapshot && current && current.revision === response.snapshot.revision
      && record.info.time.created >= response.snapshot.created
      && record.info.role === 'assistant'
      && record.info.time.completed !== undefined);
    if (settled) live.settle(sessionId, messageId);
    if (merged.accepted || (merged.outOfWindow && record.info.role === 'assistant' && record.info.time.completed !== undefined)) {
      recordUsageAndTodos(sessionId, [record]);
    }
    return settled ? 'settled' : 'kept';
  };

  const recoveryPage = async (sessionId: string, generation: number) => {
    const snapshots = live.snapshotSession(sessionId);
    const previous = readCanonicalSession(sessionId);
    const known = new Set(previous.map((record) => record.info.id));
    const page = await svcGetSessionMessages(client, sessionId, { limit: RECOVERY_PAGE_LIMIT });
    if (!isCurrentClient(client) || operationGeneration !== generation) return;
    // Never replace the held window from a disjoint recovery page. A gap is
    // handled by the normal open/foreground read, not by this bounded fallback.
    if (previous.length > 0 && !page.records.some((record) => known.has(record.info.id))) return;
    if (previous.length === 0) access.replace(sessionId, page);
    else access.update(sessionId, (current) => mergeSessionMessageWindow(current, page.records, {
      adoptUnknownWindow: false,
      protectCompleted: isV2Client(client),
    }));
    live.adopt(sessionId);
    settleRead(sessionId, page.records.map((record) => record.info.id), snapshots);
    recordUsageAndTodos(sessionId, page.records);
  };

  const reconcileLiveMessages = async (sessionId: string, preferred?: string[]) => {
    const generation = operationGeneration;
    if (!isCurrentClient(client)) return;
    let ids = preferred?.length ? [...new Set(preferred)] : live.liveMessageIds(sessionId);
    if (ids.length === 0) {
      targetCursors[sessionId] = 0;
      return;
    }
    let recoveryDone = false;
    if (ids.length > MAX_LIVE_TARGET_READS) {
      await recoveryPage(sessionId, generation).catch(() => undefined);
      recoveryDone = true;
      if (operationGeneration !== generation) return;
      ids = live.liveMessageIds(sessionId);
    }
    if (ids.length === 0) {
      targetCursors[sessionId] = 0;
      return;
    }
    const start = (targetCursors[sessionId] ?? 0) % ids.length;
    const picked: string[] = [];
    for (let index = 0; index < ids.length && picked.length < MAX_LIVE_TARGET_READS; index += 1) {
      picked.push(ids[(start + index) % ids.length]);
    }
    targetCursors[sessionId] = (start + picked.length) % ids.length;
    for (const id of picked) {
      if (operationGeneration !== generation) break;
      const result = await readLiveMessage(sessionId, id, generation);
      if (operationGeneration !== generation) break;
      if (result === 'unsupported') {
        if (!recoveryDone) await recoveryPage(sessionId, generation).catch(() => undefined);
        break;
      }
    }
    if (live.liveMessageIds(sessionId).length === 0) targetCursors[sessionId] = 0;
  };

  const refreshMessages = async (sessionId: string, silent = false, options?: TranscriptReadOptions) => {
      const held = readCanonicalSession(sessionId);
      const hasHeld = held.length > 0 || live.hasLocalUsers(sessionId);
      const messageIds = options?.messageIds?.length
        ? options.messageIds
        : options?.messageId ? [options.messageId] : undefined;
      // A live V2 turn reconciles its assistant messages directly. Reading the
      // newest page here would re-download the sent prompt and its attachments.
      if (messageIds?.length && isV2Client(client)) {
        await reconcileLiveMessages(sessionId, messageIds);
        return live.overlay(sessionId, readCanonicalSession(sessionId));
      }
      // Records can already be held without a paging cursor when the transcript
      // cache hydrates before the first network read, or when a refresh is the
      // first pass after a window reset. A tail refresh records that window
      // below, keeping held records when the newest page overlaps them.
      const windowMissing = readMessageWindow(sessionId) === undefined;
      // Hydration owns the chat skeleton. Silent event/poll refreshes must never
      // raise it, or an empty session flashes the skeleton on every background
      // read. Explicit opens and the first bootstrap read are non-silent.
      const shouldHydrate = !silent;
      const finishHydration = shouldHydrate ? beginHydration(sessionId) : undefined;
      if (!silent) {
        setIsRefreshingMessages(true);
      }
      try {
        // Default to a cold load when nothing is held, otherwise merge the
        // newest page into what we have. A requested mode overrides the default.
        const mode: TranscriptRefreshMode = options?.mode ?? (hasHeld ? 'tail' : 'initial');

        // A window rewrite (cold open, repair, compaction, revert) starts a new
        // generation. Responses that started before it can no longer replace
        // the rebuilt window, even when they resolve later.
        const readState = readStateFor(sessionId);
        const rewrite = mode !== 'tail' || !hasHeld;
        if (rewrite) {
          readState.generation += 1;
          readState.tailApplied = 0;
          operationGeneration += 1;
        }
        const generation = readState.generation;
        const tailRequest = rewrite ? 0 : ++readState.tailRequest;
        const isCurrentGeneration = () => reads[sessionId]?.generation === generation;

        // Opening or rewriting history is one bounded newest-window read. It
        // never pages backward; older history arrives through loadOlderMessages
        // only when the user scrolls to the top.
        if (rewrite) {
          const liveSnapshots = live.snapshotSession(sessionId);
          // A server-side rewrite invalidates the live parts of that session.
          if (mode === 'replace') live.clearSession(sessionId);
          // Bypass read coalescing: an in-flight page could have been read
          // before the compaction/revert this rewrite is reconciling.
          const page = await svcGetSessionMessages(client, sessionId, { limit: INITIAL_TRANSCRIPT_LIMIT, fresh: true });
          if (!isCurrentClient(client) || !isCurrentGeneration()) {
            return page.records;
          }
          access.replace(sessionId, page);
          live.adopt(sessionId, page.records);
          settleRead(sessionId, page.records.map((record) => record.info.id), liveSnapshots);
          recordUsageAndTodos(sessionId, page.records);
          if (options?.reconcileLive) await reconcileLiveMessages(sessionId);
          return page.records;
        }

        // Reconcile is one newest-page read. It must never scan or refresh the
        // whole transcript, and it must never trim records already loaded above.
        const liveSnapshots = live.snapshotSession(sessionId);
        const page = await svcGetSessionMessages(client, sessionId, { limit: TRANSCRIPT_PAGE_LIMIT });
        if (!isCurrentClient(client) || !isCurrentGeneration()) {
          return page.records;
        }

        const staleTail = tailRequest < readState.tailApplied;
        if (page.records.length === 0) {
          if (windowMissing && !staleTail) {
            access.update(sessionId, (records) => records, page);
          }
          if (!staleTail) {
            readState.tailApplied = Math.max(readState.tailApplied, tailRequest);
          }
          if (options?.reconcileLive) await reconcileLiveMessages(sessionId);
          return live.overlay(sessionId, held);
        }

        const currentHeld = readCanonicalSession(sessionId);
        if (staleTail) {
          // Older responses may still hold records the newer window dropped.
          // Fill gaps in place, but never adopt their window or move the paging
          // cursor backward, and never roll streamed content back.
          access.update(sessionId, (previous) => mergeSessionMessageWindow(previous, page.records, {
            applyUpdates: false,
            adoptUnknownWindow: false,
            protectCompleted: isV2Client(client),
          }));
          live.adopt(sessionId);
          recordUsageAndTodos(sessionId, page.records);
          if (options?.reconcileLive) await reconcileLiveMessages(sessionId);
          return page.records;
        }

        // The read-state object is mutable bookkeeping held by a ref; keeping
        // the same object is what lets an older in-flight refresh observe the
        // newer window instead of replacing it.
        readState.tailApplied = Math.max(readState.tailApplied, tailRequest);
        const knownIds = new Set(currentHeld.map((record) => record.info.id));
        if (!page.records.some((record) => knownIds.has(record.info.id))) {
          // A burst larger than one page landed. Adopt the fetched page and
          // restart history paging from its oldest record instead of
          // downloading bridging pages.
          access.replace(sessionId, page);
          live.adopt(sessionId, page.records);
          settleRead(sessionId, page.records.map((record) => record.info.id), liveSnapshots);
          recordUsageAndTodos(sessionId, page.records);
          if (options?.reconcileLive) await reconcileLiveMessages(sessionId);
          return page.records;
        }

        const merged = mergeSessionMessageWindow(currentHeld, page.records, {
          protectCompleted: isV2Client(client),
        });
        // A restored snapshot shares the newest server page only after an
        // overlap confirms its cursor. Canonical history keeps its last cursor.
        access.update(sessionId, () => merged, windowMissing ? page : undefined);
        live.adopt(sessionId, page.records);
        settleRead(sessionId, page.records.map((record) => record.info.id), liveSnapshots);
        recordUsageAndTodos(sessionId, page.records);
        if (options?.reconcileLive) await reconcileLiveMessages(sessionId);
        return page.records;
      } finally {
        if (!silent) {
          setIsRefreshingMessages(false);
        }
        finishHydration?.();
      }
    };

  const loadOlderMessages = async (sessionId: string) => {
      if (olderRequests[sessionId]) return;
      const request = Symbol();
      olderRequests[sessionId] = request;
      store.getState().setTranscriptUi(scopeKey, (current) => ({ loadingOlderBySession: { ...current.loadingOlderBySession, [sessionId]: true } }));
      try {
        const meta = readMessageWindow(sessionId);
        if (!meta) {
          // No cursor can be trusted for this window (for example records
          // restored from cache before the first network read). Repair the
          // newest window once and return; the next scroll pages from the
          // refreshed cursor. One explicit scroll never chains two reads.
          await refreshMessages(sessionId, true, { mode: 'initial' });
          return;
        }
        if (!meta.hasMore || !meta.nextBefore) {
          return;
        }
        const generation = readStateFor(sessionId).generation;
        const liveSnapshots = live.snapshotSession(sessionId);
        const page = await svcGetSessionMessages(client, sessionId, { limit: OLDER_TRANSCRIPT_LIMIT, before: meta.nextBefore });
        // A rewrite (compaction, revert, repair) invalidates this cursor; the
        // next scroll repairs the window instead of prepending pre-rewrite
        // history above it.
        const currentMeta = readMessageWindow(sessionId);
        if (!isCurrentClient(client)
          || reads[sessionId]?.generation !== generation
          || !currentMeta
          || currentMeta.nextBefore !== meta.nextBefore) {
          return;
        }
        access.appendOlder(sessionId, meta.nextBefore, page);
        settleRead(sessionId, page.records.map((record) => record.info.id), liveSnapshots);
        recordUsageAndTodos(sessionId, page.records);
      } finally {
        if (olderRequests[sessionId] === request) {
          delete olderRequests[sessionId];
          store.getState().setTranscriptUi(scopeKey, (current) => ({ loadingOlderBySession: { ...current.loadingOlderBySession, [sessionId]: false } }));
        }
      }
    };

  const reset = () => {
    operationGeneration += 1;
    store.getState().setTranscriptUi(scopeKey, { loadingOlderBySession: EMPTY_FLAGS, hydratingSessionIds: EMPTY_FLAGS });
    setUsageStepsBySession({});
    setTodoRecordsBySession({});
    hydrationRequests = {};
    olderRequests = {};
    reads = {};
    targetCursors = {};
    live.reset();
  };

  // Drop pagination, usage, and plan state for sessions that are no longer kept
  // in memory, mirroring the provider's transcript-cache pruning.
  const prune = (keepIds: Set<string>, limit: number) => {
    access.prune(keepIds, limit);
    setUsageStepsBySession((current) => pruneByKeepIds(current, keepIds, limit));
    setTodoRecordsBySession((current) => pruneByKeepIds(current, keepIds, limit));
    reads = pruneByKeepIds(reads, keepIds, limit);
    targetCursors = pruneByKeepIds(targetCursors, keepIds, limit);
    live.prune(keepIds);
  };

  return { beginHydration, refreshMessages, loadOlderMessages, hydrate, reset, prune, dispose };
}
