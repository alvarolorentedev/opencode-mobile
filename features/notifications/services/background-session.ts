import type { PendingNotificationSession } from '@/features/notifications/model/notification-pending';
import {
  buildClient,
  detectServerContract,
  type OpencodeConnectionSettings,
  type ScopedOpencodeClient,
  type ServerContract,
} from '@/shared/protocol/opencode/client';
import type { Session, SessionStatus } from '@/shared/protocol/opencode/types';
import { findSessionForNavigation, listSessions, readSessionSettlement, type SessionSettlement } from '@/shared/protocol/services/session-service';
import { resolveConnectionCredentials } from '@/shared/storage/connection-profiles';

export type NotificationWorkspace = {
  client: ScopedOpencodeClient;
  lookupClient: () => ScopedOpencodeClient;
  settings: OpencodeConnectionSettings;
  contract: ServerContract;
  statuses: Record<string, SessionStatus>;
  sessions: Session[];
};

export async function loadNotificationWorkspace(pending: PendingNotificationSession): Promise<NotificationWorkspace | undefined> {
  const credentials = await resolveConnectionCredentials(pending.settings).catch(() => undefined);
  if (!credentials) return;
  const settings: OpencodeConnectionSettings = { ...pending.settings, ...credentials, directory: pending.projectPath };
  const contract = (await detectServerContract(settings).catch(() => ({ contract: 'v2' as const }))).contract;
  const client = buildClient(settings, contract);
  // Only used when an active-list read misses: a session may be archived or
  // moved, and a source-scoped summary read could be a false 404.
  let lookup: ScopedOpencodeClient | undefined;
  const lookupClient = () => lookup ?? (lookup = buildClient({ ...settings, directory: '' }, contract));
  return { client, lookupClient, settings, contract, ...await listSessions(client) };
}

export type BackgroundSessionResolution =
  | { kind: 'retain' }
  | { kind: 'deleted' }
  | { kind: 'ready'; session: Session; settlement: SessionSettlement };

/**
 * Resolves an absent active-list row without treating a failed read as deletion.
 * Only the typed lookup's confirmed 404 (`undefined`) clears; other failures and
 * unknown settlements keep the pending record for the next monitor pass.
 */
export async function resolveBackgroundSession(
  pending: PendingNotificationSession,
  workspace: NotificationWorkspace,
): Promise<BackgroundSessionResolution> {
  const listed = workspace.sessions.find((session) => session.id === pending.sessionId);
  let session = listed;
  let client = workspace.client;
  if (!listed) {
    try {
      session = await findSessionForNavigation(workspace.lookupClient(), pending.sessionId);
    } catch {
      return { kind: 'retain' };
    }
    if (!session) return { kind: 'deleted' };
    if (session.directory && session.directory !== pending.projectPath) {
      client = buildClient({ ...workspace.settings, directory: session.directory }, workspace.contract);
    }
  }
  if (!session) return { kind: 'deleted' };
  const settlement = await readSessionSettlement(
    client,
    pending.sessionId,
    listed ? workspace.statuses[pending.sessionId] : undefined,
    pending.requestedAt,
  );
  return { kind: 'ready', session, settlement };
}
