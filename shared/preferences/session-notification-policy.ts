import { z } from 'zod';

const SESSION_NOTIFICATION_POLICY_MAX = 500;
const SESSION_NOTIFICATION_POLICIES = ['all', 'attention', 'muted'] as const;
export type SessionNotificationPolicy = 'default' | (typeof SESSION_NOTIFICATION_POLICIES)[number];

export type SessionNotificationPreference = {
  connectionScope: string;
  sessionId: string;
  policy: Exclude<SessionNotificationPolicy, 'default'>;
  updatedAt: number;
};

const PolicySchema = z.enum(SESSION_NOTIFICATION_POLICIES);
const PreferenceSchema = z.object({
  connectionScope: z.string().trim().min(1),
  sessionId: z.string().trim().min(1),
  policy: PolicySchema,
  updatedAt: z.number().finite(),
});

function toPreference(value: unknown): SessionNotificationPreference | undefined {
  const parsed = PreferenceSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

export function parseSessionNotificationPolicies(raw: string): SessionNotificationPreference[] {
  const values = z.array(z.unknown()).parse(JSON.parse(raw));
  const seen = new Set<string>();
  const result: SessionNotificationPreference[] = [];
  for (const value of values) {
    const preference = toPreference(value);
    if (!preference) continue;
    const key = `${preference.connectionScope}\u0000${preference.sessionId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(preference);
  }
  return result.slice(0, SESSION_NOTIFICATION_POLICY_MAX);
}

export function serializeSessionNotificationPolicies(policies: SessionNotificationPreference[]): string {
  const seen = new Set<string>();
  const result: SessionNotificationPreference[] = [];
  for (const value of policies) {
    const preference = toPreference(value);
    if (!preference) continue;
    const key = `${preference.connectionScope}\u0000${preference.sessionId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(preference);
  }
  return JSON.stringify(result.slice(0, SESSION_NOTIFICATION_POLICY_MAX));
}

export function sessionNotificationPolicy(
  policies: readonly SessionNotificationPreference[],
  connectionScope: string,
  sessionId: string,
): SessionNotificationPolicy {
  return policies.find((entry) => entry.connectionScope === connectionScope && entry.sessionId === sessionId)?.policy ?? 'default';
}

export function setSessionNotificationPolicy(
  policies: readonly SessionNotificationPreference[],
  connectionScope: string,
  sessionId: string,
  policy: SessionNotificationPolicy,
  now: number,
): SessionNotificationPreference[] {
  const next = policies.filter((entry) => !(entry.connectionScope === connectionScope && entry.sessionId === sessionId));
  if (policy === 'default') return next;
  return [{ connectionScope, sessionId, policy, updatedAt: now }, ...next].slice(0, SESSION_NOTIFICATION_POLICY_MAX);
}

export function removeSessionNotificationPolicies(
  policies: readonly SessionNotificationPreference[],
  connectionScope: string,
  sessionIds: ReadonlySet<string>,
): SessionNotificationPreference[] {
  const next = policies.filter((entry) => entry.connectionScope !== connectionScope || !sessionIds.has(entry.sessionId));
  return next.length === policies.length ? policies as SessionNotificationPreference[] : next;
}

export function rootSessionId(sessions: readonly { id: string; parentID?: string }[], sessionId: string): string {
  return familyRootId(sessions, sessionId) ?? sessionId;
}

/** Undefined when a parent link is missing: incomplete family information. */
export function familyRootId(sessions: readonly { id: string; parentID?: string }[], sessionId: string): string | undefined {
  const byId = new Map(sessions.map((session) => [session.id, session]));
  let current = sessionId;
  const seen = new Set<string>();
  for (;;) {
    if (seen.has(current)) return current;
    seen.add(current);
    const session = byId.get(current);
    if (!session) return undefined;
    const parent = session.parentID;
    if (!parent) return current;
    if (!byId.has(parent)) return undefined;
    current = parent;
  }
}

/** Conservative policy lookup: unknown or incomplete family ownership is muted. */
export function notificationPolicyForSession(
  policies: readonly SessionNotificationPreference[],
  connectionScope: string,
  sessions: readonly { id: string; parentID?: string }[],
  sessionId: string,
): SessionNotificationPolicy {
  const root = familyRootId(sessions, sessionId);
  return root ? sessionNotificationPolicy(policies, connectionScope, root) : 'muted';
}

export type NotificationAlertKind = 'completion' | 'failure' | 'attention';

/** Whether an optional user-facing alert may be shown for this policy. */
export function allowsNotificationAlert(policy: SessionNotificationPolicy, kind: NotificationAlertKind): boolean {
  if (policy === 'muted') return false;
  if (policy === 'attention') return kind !== 'completion';
  return true;
}
