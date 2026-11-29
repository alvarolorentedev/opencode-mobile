import type { QueryClient } from '@tanstack/react-query';

import type { PendingPrompt } from '@/shared/protocol/opencode/prompt-inbox';
import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import { getSessionMessage } from '@/shared/protocol/services/session-service';
import type { QueryIdentity } from '@/shared/server-data/keys';
import type { TranscriptReadOptions } from '@/shared/contracts/transcript-read';

import { promptInboxKey } from './queries';
import { isAmbiguousFailure, keyOf } from './prompt-inbox-failure';

export type PromptPromotionOutcome = 'steered' | 'delivered' | 'cancelled' | 'queued' | 'unresolved' | 'ineligible';

function statusOf(error: unknown) {
  const failure = error as { status?: unknown; cause?: { status?: unknown } } | undefined;
  const value = failure?.status ?? failure?.cause?.status;
  return typeof value === 'number' ? value : undefined;
}

/**
 * The SDK returns 204 for a delivery change, but 409 only says the inbox moved
 * underneath us. Read the authoritative item and, when absent, the targeted
 * message to distinguish already-steering, delivered, cancelled, still queued
 * and unresolved outcomes. No full transcript read and no replay.
 */
export async function promoteQueuedPrompt(input: {
  client: ScopedOpencodeClient;
  sessionId: string;
  promptId: string;
}): Promise<PromptPromotionOutcome> {
  const { client, sessionId, promptId } = input;
  if (!client.promptInbox) return 'ineligible';
  let failure: number | undefined;
  try {
    await client.promptInbox.promote(sessionId, promptId);
  } catch (error) {
    failure = statusOf(error);
    // Conflict or missing item means the inbox moved underneath us; both are
    // reconciled from the authoritative item. Transport/gateway failures are
    // ambiguous. Other definite rejections surface unchanged.
    if (failure !== 409 && failure !== 404 && !isAmbiguousFailure(error)) throw error;
  }
  let inbox: Awaited<ReturnType<NonNullable<ScopedOpencodeClient['promptInbox']>['listAll']>>;
  try {
    inbox = await client.promptInbox.listAll(sessionId);
  } catch {
    return 'unresolved';
  }
  const item = inbox.find((entry) => entry.id === promptId);
  if (item) {
    if (item.type !== 'user') return 'ineligible';
    return item.delivery === 'steer' ? 'steered' : 'queued';
  }
  try {
    await getSessionMessage(client, sessionId, promptId);
    return 'delivered';
  } catch (error) {
    // A definite conflict or missing item with the item gone means another
    // client delivered or cancelled it. The targeted read tells those apart; a
    // read failure stays unresolved rather than being guessed.
    if (statusOf(error) === 404) return failure === 409 || failure === 404 ? 'cancelled' : 'unresolved';
    return 'unresolved';
  }
}

export function createPromptPromotion({ client, identity, cache, isCurrent, refreshMessages }: {
  client: ScopedOpencodeClient;
  identity: QueryIdentity;
  cache: QueryClient;
  isCurrent: () => boolean;
  refreshMessages: (sessionId: string, silent?: boolean, options?: TranscriptReadOptions) => Promise<unknown>;
}) {
  const promoting = new Set<string>();
  return async function promotePrompt(sessionId: string, promptId: string): Promise<void> {
    if (!isCurrent() || !client.promptInbox) return;
    const operationKey = keyOf(sessionId, promptId);
    if (promoting.has(operationKey)) return;
    const prompt = cache.getQueryData<{ prompts: Record<string, PendingPrompt[]> }>(promptInboxKey(identity, client))
      ?.prompts[sessionId]?.find((item) => item.id === promptId);
    if (!prompt || prompt.state !== 'waiting' || prompt.delivery !== 'queue') return;
    promoting.add(operationKey);
    try {
      const outcome = await promoteQueuedPrompt({ client, sessionId, promptId });
      if (!isCurrent() || outcome === 'ineligible') return;
      if (outcome === 'unresolved') throw new Error('Could not confirm this message’s delivery. Check the chat before trying again.');
      if (outcome === 'queued') throw new Error('This message could not be sent now. Try again.');
      await refreshMessages(sessionId, true, outcome === 'delivered'
        ? { inboxOnly: true, delivered: true, inboxID: promptId }
        : { inboxOnly: true });
    } finally {
      promoting.delete(operationKey);
    }
  };
}
