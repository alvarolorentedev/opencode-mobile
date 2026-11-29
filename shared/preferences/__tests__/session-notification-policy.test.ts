import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import {
  allowsNotificationAlert,
  familyRootId,
  notificationPolicyForSession,
  parseSessionNotificationPolicies,
  removeSessionNotificationPolicies,
  rootSessionId,
  sessionNotificationPolicy,
  setSessionNotificationPolicy,
  serializeSessionNotificationPolicies,
} from '../session-notification-policy';

describe('session notification policy', () => {
  it('round-trips explicit entries and drops malformed values', () => {
    const policies = [
      { connectionScope: 'a', sessionId: 's1', policy: 'muted' as const, updatedAt: 1 },
      { connectionScope: 'a', sessionId: 's2', policy: 'attention' as const, updatedAt: 2 },
    ];
    assert.deepEqual(parseSessionNotificationPolicies(serializeSessionNotificationPolicies(policies)), policies);
    assert.deepEqual(parseSessionNotificationPolicies(JSON.stringify([{ connectionScope: '', sessionId: 'x' }, null])), []);
  });

  it('default removes the entry and lookup falls back to default', () => {
    const withPolicy = setSessionNotificationPolicy([], 'a', 's1', 'all', 1);
    assert.equal(sessionNotificationPolicy(withPolicy, 'a', 's1'), 'all');
    assert.deepEqual(setSessionNotificationPolicy(withPolicy, 'a', 's1', 'default', 2), []);
    assert.equal(sessionNotificationPolicy([], 'a', 's1'), 'default');
  });

  it('removes only confirmed deleted ids and keeps the same array when nothing changes', () => {
    const policies = [
      { connectionScope: 'a', sessionId: 's1', policy: 'muted' as const, updatedAt: 1 },
      { connectionScope: 'a', sessionId: 's2', policy: 'all' as const, updatedAt: 2 },
      { connectionScope: 'b', sessionId: 's1', policy: 'attention' as const, updatedAt: 3 },
    ];
    assert.equal(removeSessionNotificationPolicies(policies, 'a', new Set(['missing'])), policies);
    assert.deepEqual(removeSessionNotificationPolicies(policies, 'a', new Set(['s1'])), [policies[1], policies[2]]);
  });

  it('mutes unknown family ownership instead of inheriting an unrelated default', () => {
    const muted = [{ connectionScope: 'a', sessionId: 'root', policy: 'muted' as const, updatedAt: 1 }];
    const complete = [{ id: 'root' }, { id: 'child', parentID: 'root' }];
    assert.equal(notificationPolicyForSession(muted, 'a', complete, 'child'), 'muted');
    assert.equal(notificationPolicyForSession([], 'a', complete, 'child'), 'default');
    // A child whose parent row is missing cannot prove it is not muted.
    assert.equal(familyRootId([{ id: 'child', parentID: 'root' }], 'child'), undefined);
    assert.equal(notificationPolicyForSession([], 'a', [{ id: 'child', parentID: 'root' }], 'child'), 'muted');
    assert.equal(notificationPolicyForSession([], 'a', complete, 'unknown'), 'muted');
  });

  it('resolves root ownership and keeps monitoring separate from alert policy', () => {
    const sessions = [{ id: 'root' }, { id: 'child', parentID: 'root' }, { id: 'grandchild', parentID: 'child' }];
    assert.equal(rootSessionId(sessions, 'grandchild'), 'root');
    assert.equal(allowsNotificationAlert('muted', 'attention'), false);
    assert.equal(allowsNotificationAlert('muted', 'completion'), false);
    assert.equal(allowsNotificationAlert('attention', 'completion'), false);
    assert.equal(allowsNotificationAlert('attention', 'failure'), true);
    assert.equal(allowsNotificationAlert('all', 'completion'), true);
    assert.equal(allowsNotificationAlert('default', 'attention'), true);
  });
});
