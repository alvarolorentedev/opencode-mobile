import type { Session, SessionPermissionRule } from '@/shared/protocol/opencode/types';

// Opening Unattended replaces the session's own rule layer. This is deliberately
// one literal native rule: the client never derives or evaluates allow/deny.
export const UNATTENDED_PERMISSIONS: readonly SessionPermissionRule[] = Object.freeze([
  Object.freeze({ action: '*', resource: '*', effect: 'allow' }),
]);

export const UNATTENDED_BASELINE_KEY = 'opencodeMobile.unattendedBaseline';

const BASELINE_VERSION = 1;

export type UnattendedBaseline = {
  version: typeof BASELINE_VERSION;
  sessionID: string;
  permissions: SessionPermissionRule[];
};

export type UnattendedSessionState = {
  active: boolean;
  baseline?: SessionPermissionRule[];
  modified: boolean;
};

function isRule(value: unknown): value is SessionPermissionRule {
  if (!value || typeof value !== 'object') return false;
  const rule = value as Record<string, unknown>;
  return typeof rule.action === 'string'
    && typeof rule.resource === 'string'
    && (rule.effect === 'allow' || rule.effect === 'ask' || rule.effect === 'deny');
}

function copyRules(rules: readonly SessionPermissionRule[] | undefined): SessionPermissionRule[] {
  return (rules ?? []).map(({ action, resource, effect }) => ({ action, resource, effect }));
}

export function normalizeSessionPermissions(rules: readonly SessionPermissionRule[] | undefined): SessionPermissionRule[] {
  return copyRules(rules);
}

export function isUnattendedPermissions(rules: readonly SessionPermissionRule[] | undefined): boolean {
  return rules?.length === 1
    && rules[0].action === '*'
    && rules[0].resource === '*'
    && rules[0].effect === 'allow';
}

export function sameSessionPermissions(
  left: readonly SessionPermissionRule[] | undefined,
  right: readonly SessionPermissionRule[] | undefined,
): boolean {
  const a = left ?? [];
  const b = right ?? [];
  return a.length === b.length && a.every((rule, index) => rule.action === b[index].action
    && rule.resource === b[index].resource
    && rule.effect === b[index].effect);
}

function validBaseline(value: unknown): value is UnattendedBaseline {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return record.version === BASELINE_VERSION
    && typeof record.sessionID === 'string'
    && Array.isArray(record.permissions)
    && record.permissions.every(isRule);
}

/** The saved rules belong to this exact session. Children copy metadata, not ownership. */
export function readUnattendedBaseline(metadata: Session['metadata'], sessionID: string): SessionPermissionRule[] | undefined {
  const value = metadata?.[UNATTENDED_BASELINE_KEY];
  if (!validBaseline(value) || value.sessionID !== sessionID) return undefined;
  return copyRules(value.permissions);
}

export function getUnattendedState(session: Pick<Session, 'id' | 'permissions' | 'metadata'> | undefined): UnattendedSessionState {
  if (!session) return { active: false, modified: false };
  const active = isUnattendedPermissions(session.permissions);
  const baseline = readUnattendedBaseline(session.metadata, session.id);
  return { active, modified: !active && baseline !== undefined, ...(baseline ? { baseline } : {}) };
}

export function withUnattendedBaseline(
  metadata: Session['metadata'],
  sessionID: string,
  permissions: readonly SessionPermissionRule[],
): Record<string, unknown> {
  const baseline: UnattendedBaseline = {
    version: BASELINE_VERSION,
    sessionID,
    permissions: copyRules(permissions),
  };
  return { ...(metadata ?? {}), [UNATTENDED_BASELINE_KEY]: baseline };
}

export function withoutUnattendedBaseline(metadata: Session['metadata']): Record<string, unknown> {
  const next = { ...(metadata ?? {}) };
  delete next[UNATTENDED_BASELINE_KEY];
  return next;
}
