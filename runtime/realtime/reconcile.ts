import type { TranscriptReadOptions } from '@/shared/contracts/transcript-read';

export type ReconcileSources = {
  pendingSessionIds: string[];
  currentSessionId?: string;
  conversationSessionId?: string;
  // A connected stream paints live V2 turns, so the safety poll does not read
  // transcripts. Reconnect/foreground passes (full) still reconcile.
  streamConnected?: boolean;
  contract?: 'v1' | 'v2';
  // A connected stream paints live turns; only a still-live message needs a
  // targeted retry (heals a missed turn-end or failed reconcile).
  refreshLiveMessages?: (sessionId: string) => Promise<unknown>;
  refreshSessions: () => Promise<unknown>;
  refreshSessionStatuses?: () => Promise<unknown>;
  refreshPendingInteractions: () => Promise<unknown>;
  refreshMessages: (sessionId: string, silent: boolean, options?: TranscriptReadOptions) => Promise<unknown>;
  refreshSessionDiff: (sessionId: string, silent: boolean) => Promise<unknown>;
  refreshSessionTodos: (sessionId: string) => Promise<unknown>;
  refreshNativeSurfaces?: (full?: boolean) => Promise<unknown>;
};

export function collectReconcileSessionIds({
  pendingSessionIds,
  currentSessionId,
  conversationSessionId,
}: Pick<ReconcileSources, 'pendingSessionIds' | 'currentSessionId' | 'conversationSessionId'>) {
  return new Set(
    [...pendingSessionIds, currentSessionId, conversationSessionId]
      .filter((id): id is string => Boolean(id)),
  );
}

export function createReconciler({
  getSources,
  onPollFailure,
}: {
  getSources: () => ReconcileSources;
  onPollFailure: (failed: boolean) => void;
}) {
  let inFlight: Promise<unknown> | undefined;
  let pendingFull = false;

  const reconcile = function reconcile(full = false): Promise<unknown> {
    if (inFlight) {
      // A reconnect's authoritative rebuild must not be swallowed by a poll
      // that was already running; queue it behind the in-flight pass.
      if (full) pendingFull = true;
      return inFlight;
    }
    const sources = getSources();
    const sessions = collectReconcileSessionIds(sources);
    // A safety poll only needs the running set. Full cursor-paged session lists
    // stay on reconnect/foreground reconciliation and session-list events.
    const sessionRefresh = !full && sources.refreshSessionStatuses
      ? sources.refreshSessionStatuses()
      : sources.refreshSessions();
    let result: Promise<unknown>;
    result = (async () => {
      // Tier 1: identity, blocking state, and the visible transcript can run
      // together. A slow session list must not stop the current chat from
      // tailing its newest page.
      const corePromise = Promise.allSettled([sessionRefresh, sources.refreshPendingInteractions()]);
      const messagesPromise: Promise<PromiseSettledResult<unknown>[]> = !full && sources.streamConnected
        ? sources.refreshLiveMessages
          ? Promise.allSettled([...sessions].map((id) => sources.refreshLiveMessages!(id)))
          : Promise.resolve([])
        : Promise.allSettled([...sessions].map((id) => sources.refreshMessages(id, true, { reconcileLive: true })));
      const [core, messages] = await Promise.all([corePromise, messagesPromise]);
      onPollFailure(
        core.some((entry) => entry.status === 'rejected')
          || messages.some((entry) => entry.status === 'rejected'),
      );
      // Tier 2: diff/todo detail waits for the transcript, so a 3G link does
      // not carry several large bodies at once.
      // V2 stream events refresh turn diffs and carry todo changes. Keep
      // the detail recovery pass when reconnecting or the stream is down.
      if (full || !sources.streamConnected || sources.contract !== 'v2') {
        const details = await Promise.allSettled([...sessions].flatMap((id) => [sources.refreshSessionDiff(id, true), sources.refreshSessionTodos(id)]));
        if (details.some((entry) => entry.status === 'rejected')) onPollFailure(true);
      }
      // Tier 3: native surfaces/widgets are useful but never block the chat.
      if (sources.refreshNativeSurfaces) {
        await Promise.resolve(sources.refreshNativeSurfaces(full)).catch(() => undefined);
      }
    })().finally(() => {
      if (inFlight !== result) return;
      inFlight = undefined;
      if (pendingFull) {
        pendingFull = false;
        void reconcile(true);
      }
    });
    inFlight = result;
    return result;
  };

  return {
    reconcile,
    reset() {
      inFlight = undefined;
      pendingFull = false;
    },
  };
}
