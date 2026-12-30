import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import { getV2SessionSummary, updateSessionPermissions } from '@/shared/protocol/services/session-service';
import type { Session, SessionPermissionRule } from '@/shared/protocol/opencode/types';

import {
  getUnattendedState,
  isUnattendedPermissions,
  normalizeSessionPermissions,
  readUnattendedBaseline,
  sameSessionPermissions,
  UNATTENDED_PERMISSIONS,
  withUnattendedBaseline,
  withoutUnattendedBaseline,
} from '../model/unattended-permissions';

export type UnattendedChangeAction = 'activate' | 'disable' | 'restore';

export type PreparedUnattendedChange = {
  action: UnattendedChangeAction;
  sessionID: string;
  currentPermissions: SessionPermissionRule[];
  nextPermissions: SessionPermissionRule[];
  restoresSavedRules: boolean;
};

export class SessionPermissionsChangedError extends Error {
  constructor() {
    super('This session’s permissions changed. Review the current rules and try again.');
    this.name = 'SessionPermissionsChangedError';
  }
}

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

  function plan(session: Session, action: UnattendedChangeAction): PreparedUnattendedChange {
    const state = getUnattendedState(session);
    const currentPermissions = normalizeSessionPermissions(session.permissions);
    if (action === 'activate') {
      if (state.active) throw new Error('This session already uses Unattended.');
      return {
        action,
        sessionID: session.id,
        currentPermissions,
        nextPermissions: normalizeSessionPermissions(UNATTENDED_PERMISSIONS),
        restoresSavedRules: false,
      };
    }
    if (action === 'disable') {
      if (!state.active) throw new SessionPermissionsChangedError();
      return {
        action,
        sessionID: session.id,
        currentPermissions,
        nextPermissions: state.baseline ?? [],
        restoresSavedRules: state.baseline !== undefined,
      };
    }
    if (!state.modified || state.baseline === undefined) {
      throw new SessionPermissionsChangedError();
    }
    return {
      action,
      sessionID: session.id,
      currentPermissions,
      nextPermissions: state.baseline,
      restoresSavedRules: true,
    };
  }

  function samePlan(left: PreparedUnattendedChange, right: PreparedUnattendedChange) {
    return left.action === right.action
      && left.sessionID === right.sessionID
      && sameSessionPermissions(left.nextPermissions, right.nextPermissions)
      && left.restoresSavedRules === right.restoresSavedRules;
  }

  async function prepare(sessionID: string, action: UnattendedChangeAction) {
    return plan(await readFresh(sessionID), action);
  }

  async function apply(prepared: PreparedUnattendedChange) {
    check();
    const session = await readFresh(prepared.sessionID);
    if (!sameSessionPermissions(session.permissions, prepared.currentPermissions)) {
      throw new SessionPermissionsChangedError();
    }
    const currentPlan = plan(session, prepared.action);
    if (!samePlan(prepared, currentPlan)) throw new SessionPermissionsChangedError();

    const metadata = prepared.action === 'activate'
      ? withUnattendedBaseline(session.metadata, session.id, prepared.currentPermissions)
      : withoutUnattendedBaseline(session.metadata);
    try {
      await updateSessionPermissions(client, session.id, prepared.nextPermissions, metadata);
    } catch (error) {
      const latest = await getV2SessionSummary(client, session.id).catch(() => undefined);
      if (latest && isCurrent()) applySession(latest);
      throw error;
    }
    check();
    const confirmed = await readFresh(session.id);
    const confirmedBaseline = readUnattendedBaseline(confirmed.metadata, confirmed.id);
    const confirmedState = getUnattendedState(confirmed);
    const complete = sameSessionPermissions(confirmed.permissions, prepared.nextPermissions)
      && (prepared.action === 'activate'
        ? isUnattendedPermissions(confirmed.permissions)
          && sameSessionPermissions(confirmedBaseline, prepared.currentPermissions)
        : confirmedBaseline === undefined && !confirmedState.modified);
    if (!complete) {
      throw new Error('The server did not confirm the new session permissions.');
    }
    return confirmed;
  }

  return { prepare, apply };
}

export type SessionPermissionCommands = ReturnType<typeof createSessionPermissionCommands>;
