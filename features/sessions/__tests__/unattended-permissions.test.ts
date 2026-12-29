import { describe, expect, it } from 'vitest';

import type { Session } from '@/shared/protocol/opencode/types';

import {
  getUnattendedState,
  isUnattendedPermissions,
  readUnattendedBaseline,
  UNATTENDED_BASELINE_KEY,
  UNATTENDED_PERMISSIONS,
  withUnattendedBaseline,
  withoutUnattendedBaseline,
} from '../model/unattended-permissions';

const previous = [{ action: 'shell', resource: 'git *', effect: 'ask' as const }];

function session(overrides: Partial<Session> = {}): Session {
  return { id: 'ses_root', title: '', time: { created: 1, updated: 1 }, ...overrides };
}

describe('unattended permission state', () => {
  it('matches only the exact canonical single allow rule', () => {
    expect(isUnattendedPermissions(UNATTENDED_PERMISSIONS)).toBe(true);
    expect(isUnattendedPermissions([{ action: '*', resource: '*', effect: 'allow' }])).toBe(true);
    expect(isUnattendedPermissions([])).toBe(false);
    expect(isUnattendedPermissions([{ action: '*', resource: '*', effect: 'ask' }])).toBe(false);
    expect(isUnattendedPermissions([...UNATTENDED_PERMISSIONS, ...previous])).toBe(false);
    expect(isUnattendedPermissions([{ action: '*', resource: '*', effect: 'allow' }, { action: '*', resource: '*', effect: 'deny' }])).toBe(false);
  });

  it('round-trips a server metadata baseline and rejects a child copy', () => {
    const metadata = withUnattendedBaseline({ other: true }, 'ses_root', previous);
    expect(metadata.other).toBe(true);
    expect(readUnattendedBaseline(metadata, 'ses_root')).toEqual(previous);
    expect(readUnattendedBaseline(metadata, 'ses_child')).toBeUndefined();
    expect(withoutUnattendedBaseline(metadata)).toEqual({ other: true });
  });

  it('keeps an empty saved ruleset distinct from no baseline', () => {
    const metadata = withUnattendedBaseline(undefined, 'ses_root', []);
    expect(readUnattendedBaseline(metadata, 'ses_root')).toEqual([]);
    const state = getUnattendedState(session({ metadata, permissions: [] }));
    expect(state).toEqual({ active: false, modified: true, baseline: [] });
  });

  it('derives active and modified state from server data', () => {
    expect(getUnattendedState(session({ permissions: [...UNATTENDED_PERMISSIONS] })).active).toBe(true);
    const modified = getUnattendedState(session({
      permissions: previous,
      metadata: { [UNATTENDED_BASELINE_KEY]: { version: 1, sessionID: 'ses_root', permissions: [] } },
    }));
    expect(modified.active).toBe(false);
    expect(modified.modified).toBe(true);
  });
});
