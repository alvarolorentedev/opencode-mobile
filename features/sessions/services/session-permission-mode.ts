import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import { getV2SessionSummary, updateSessionPermissions } from '@/shared/protocol/services/session-service';
import type { Session, SessionPermissionRule } from '@/shared/protocol/opencode/types';

import {
  isUnattendedPermissions,
  readUnattendedBaseline,
  sameSessionPermissions,
  UNATTENDED_PERMISSIONS,
  withUnattendedBaseline,
  withoutUnattendedBaseline,
} from '../model/unattended-permissions';

type Context = {
  client: ScopedOpencodeClient;
  isCurrent: () => boolean;
  applySession: (session: Session) => void;
};

export function createSessionPermissionCommands({ client, isCurrent, applySession }: Context) {
  const check = () => {
    if (!isCurrent()) throw new Error('This server is no longer available.');
  };

  async function readFresh(sessionID: string) {
    check();
    const session = await getV2SessionSummary(client, sessionID);
    check();
    applySession(session);
    return session;
  }

  async function write(session: Session, permissions: readonly SessionPermissionRule[], metadata: Record<string, unknown>) {
    try {
      await updateSessionPermissions(client, session.id, permissions, metadata);
    } catch (error) {
      const latest = await getV2SessionSummary(client, session.id).catch(() => undefined);
      if (latest && isCurrent()) applySession(latest);
      throw error;
    }
    const confirmed = await readFresh(session.id);
    if (!sameSessionPermissions(confirmed.permissions, permissions)) {
      throw new Error('The server did not confirm the new session permissions.');
    }
    return confirmed;
  }

  async function setUnattended(sessionID: string, active: boolean) {
    const session = await readFresh(sessionID);
    if (active) {
      if (isUnattendedPermissions(session.permissions)) return session;
      const previous = session.permissions ?? [];
      const confirmed = await write(session, UNATTENDED_PERMISSIONS, withUnattendedBaseline(session.metadata, session.id, previous));
      if (!sameSessionPermissions(readUnattendedBaseline(confirmed.metadata, confirmed.id), previous)) {
        throw new Error('The server did not confirm the new session permissions.');
      }
      return confirmed;
    }
    if (!isUnattendedPermissions(session.permissions)) return session;
    const confirmed = await write(session, readUnattendedBaseline(session.metadata, session.id) ?? [], withoutUnattendedBaseline(session.metadata));
    if (readUnattendedBaseline(confirmed.metadata, confirmed.id) !== undefined) {
      throw new Error('The server did not confirm the new session permissions.');
    }
    return confirmed;
  }

  return { setUnattended };
}

export type SessionPermissionCommands = ReturnType<typeof createSessionPermissionCommands>;
