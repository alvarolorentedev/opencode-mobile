import { describe, expect, it } from 'vitest';

import type { Session } from '@/shared/protocol/opencode/types';

import {
  getApprovalMode,
  isUnattendedPermissions,
  isUnattendedSupported,
  readUnattendedBaseline,
  UNATTENDED_PERMISSIONS,
  withUnattendedBaseline,
  withoutUnattendedBaseline,
} from '../model/unattended-permissions';

const previous = [{ action: 'shell', resource: 'git *', effect: 'ask' as const }];

function session(overrides: Partial<Session> = {}): Session {
  return { id: 'ses_root', title: '', time: { created: 1, updated: 1 }, ...overrides };
}

describe('approval mode and unattended permissions', () => {
  it('matches only the exact canonical single allow rule', () => {
    expect(isUnattendedPermissions(UNATTENDED_PERMISSIONS)).toBe(true);
    expect(isUnattendedPermissions([{ action: '*', resource: '*', effect: 'allow' }])).toBe(true);
    expect(isUnattendedPermissions([])).toBe(false);
    expect(isUnattendedPermissions([{ action: '*', resource: '*', effect: 'ask' }])).toBe(false);
    expect(isUnattendedPermissions([...UNATTENDED_PERMISSIONS, ...previous])).toBe(false);
    expect(isUnattendedPermissions([{ action: '*', resource: '*', effect: 'allow' }, { action: '*', resource: '*', effect: 'deny' }])).toBe(false);
  });

  it('derives one effective approval mode with server Unattended precedence', () => {
    expect(getApprovalMode(session({ permissions: [...UNATTENDED_PERMISSIONS] }), false)).toBe('unattended');
    expect(getApprovalMode(session({ permissions: [...UNATTENDED_PERMISSIONS] }), true)).toBe('unattended');
    expect(getApprovalMode(session({ permissions: previous }), true)).toBe('auto');
    expect(getApprovalMode(session({ permissions: previous }), false)).toBe('manual');
    expect(getApprovalMode(undefined, true)).toBe('auto');
    expect(getApprovalMode(undefined, false)).toBe('manual');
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
    expect(readUnattendedBaseline(withoutUnattendedBaseline(metadata), 'ses_root')).toBeUndefined();
  });

  it('supports Unattended only on connected OpenCode 2.6.5+ servers', () => {
    expect(isUnattendedSupported({ status: 'connected', version: '2.6.5' }, true)).toBe(true);
    expect(isUnattendedSupported({ status: 'connected', version: '2.7.0' }, true)).toBe(true);
    expect(isUnattendedSupported({ status: 'connected', version: '2.6.4' }, true)).toBe(false);
    expect(isUnattendedSupported({ status: 'connected' }, true)).toBe(false);
    expect(isUnattendedSupported({ status: 'idle', version: '2.7.0' }, true)).toBe(false);
    expect(isUnattendedSupported({ status: 'connected', version: '2.7.0' }, false)).toBe(false);
  });
});
