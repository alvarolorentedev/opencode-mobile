import { collectDescendantSessionIds, getCurrentPendingRequests } from '@/features/sessions/runtime';
import type { SessionMessageRecord, TranscriptEntry } from '@/shared/presentation/format';
import { getTranscript } from '@/shared/presentation/selectors';
import { buildTranscriptRows, getUnresolvedFileMutationActivity, visibleSessionMessages, type ActivityGroup, type TranscriptRow } from '@/shared/presentation/transcript';
import type { PendingPermission, PendingPermissionRequest, PendingQuestion, PendingQuestionRequest } from '@/shared/protocol/opencode/client';
import type { Session } from '@/shared/protocol/opencode/types';

// A user message starts a turn, so activity before it is history the voice card
// must not present as current: a stale failure would label a healthy run.
export function getLatestTurnEntries(entries: TranscriptEntry[]) {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    if (entries[index].role === 'user') return entries.slice(index);
  }
  return entries;
}

// One summary for the collapsed card. The newest run owns the live status so an
// earlier failure in the same turn cannot keep the card marked as failed.
export function mergeActivityGroups(groups: ActivityGroup[], key = 'conversation'): ActivityGroup {
  const merged: ActivityGroup = { key, kind: 'activity', items: [], tools: [], callCount: 0, status: 'idle' };
  for (const group of groups) {
    merged.items.push(...group.items);
    merged.callCount += group.callCount;
    for (const tool of group.tools) {
      const existing = merged.tools.find((entry) => entry.name === tool.name);
      if (existing) existing.count += tool.count;
      else merged.tools.push({ ...tool });
    }
    merged.status = group.status;
  }
  return merged;
}

// The conversation overlay follows the voice target, not the displayed chat:
// its activity comes from the target's current or latest turn and its pending
// interactions from the target's session family.
export function getVoiceActivity({
  messagesBySession,
  pendingPermissionsBySession,
  pendingQuestionsBySession,
  sessions,
  targetSessionId,
}: {
  messagesBySession: Record<string, SessionMessageRecord[]>;
  pendingPermissionsBySession: Record<string, PendingPermissionRequest[]>;
  pendingQuestionsBySession: Record<string, PendingQuestionRequest[]>;
  sessions: readonly Pick<Session, 'id' | 'parentID' | 'title' | 'revert'>[];
  targetSessionId?: string;
}): { transcriptRows: TranscriptRow[]; pendingPermissions: PendingPermission[]; pendingQuestions: PendingQuestion[] } {
  const messages = targetSessionId ? messagesBySession[targetSessionId] ?? [] : [];
  const targetSession = targetSessionId ? sessions.find(({ id }) => id === targetSessionId) : undefined;
  const entries = getLatestTurnEntries(getTranscript(visibleSessionMessages(messages, targetSession?.revert?.messageID)));
  const transcriptRows = buildTranscriptRows(entries, 'everything');
  const fileMutation = getUnresolvedFileMutationActivity(entries);
  if (fileMutation) {
    transcriptRows.push({ key: `activity:${fileMutation.key}`, type: 'activity', group: fileMutation });
  }
  const relatedSessionIds = collectDescendantSessionIds(sessions, [targetSessionId]);
  const sessionTitleById = Object.fromEntries(sessions.map((session) => [session.id, session.title || undefined]));
  const pending = <T extends { sessionID: string }>(bySession: Record<string, T[]>): (T & { sourceTitle?: string })[] =>
    targetSessionId
      ? getCurrentPendingRequests(targetSessionId, undefined, bySession, relatedSessionIds)
          .map((request) => ({ ...request, sourceTitle: sessionTitleById[request.sessionID] }))
      : [];
  return {
    transcriptRows,
    pendingPermissions: pending(pendingPermissionsBySession),
    pendingQuestions: pending(pendingQuestionsBySession),
  };
}
