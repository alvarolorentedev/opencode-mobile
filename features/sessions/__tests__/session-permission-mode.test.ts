import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Session } from '@/shared/protocol/opencode/types';

import { UNATTENDED_PERMISSIONS, withUnattendedBaseline } from '../model/unattended-permissions';
import { createSessionPermissionCommands } from '../services/session-permission-mode';

const protocol = vi.hoisted(() => ({
  getV2SessionSummary: vi.fn(),
  updateSessionPermissions: vi.fn(),
}));

vi.mock('@/shared/protocol/services/session-service', () => protocol);

const previous = [{ action: 'shell', resource: '*', effect: 'ask' as const }];

function session(overrides: Partial<Session> = {}): Session {
  return { id: 'ses_root', title: '', time: { created: 1, updated: 1 }, ...overrides };
}

function commands(get: () => Session, apply = vi.fn()) {
  const client = { api: {} } as never;
  protocol.getV2SessionSummary.mockImplementation(async () => get());
  const value = createSessionPermissionCommands({ client, isCurrent: () => true, applySession: apply });
  return { value, apply };
}

beforeEach(() => {
  vi.clearAllMocks();
  protocol.updateSessionPermissions.mockResolvedValue(undefined);
});

describe('session permission mode commands', () => {
  it('writes the baseline and canonical rules together, then confirms by a fresh read', async () => {
    let current = session({ permissions: previous, metadata: { keep: 1 } });
    protocol.updateSessionPermissions.mockImplementation(async (_client, _id, permissions, metadata) => {
      current = session({ permissions, metadata });
    });
    const { value, apply } = commands(() => current);
    const confirmed = await value.setUnattended('ses_root', true);
    expect(protocol.updateSessionPermissions).toHaveBeenCalledWith(
      expect.anything(), 'ses_root', UNATTENDED_PERMISSIONS,
      expect.objectContaining({ keep: 1 }),
    );
    expect(protocol.updateSessionPermissions.mock.calls[0][3]['opencodeMobile.unattendedBaseline']).toEqual({
      version: 1, sessionID: 'ses_root', permissions: previous,
    });
    expect(confirmed.permissions).toEqual(UNATTENDED_PERMISSIONS);
    expect(apply).toHaveBeenLastCalledWith(confirmed);
  });

  it('does not overwrite an already active session', async () => {
    const active = session({ permissions: [...UNATTENDED_PERMISSIONS] });
    const { value, apply } = commands(() => active);
    expect(await value.setUnattended('ses_root', true)).toEqual(active);
    expect(protocol.updateSessionPermissions).not.toHaveBeenCalled();
    expect(apply).toHaveBeenCalledWith(active);
  });

  it('restores the owned baseline and removes its metadata key', async () => {
    const metadata = withUnattendedBaseline({ keep: 1 }, 'ses_root', previous);
    let current = session({ permissions: [...UNATTENDED_PERMISSIONS], metadata });
    protocol.updateSessionPermissions.mockImplementation(async (_client, _id, permissions, nextMetadata) => {
      current = session({ permissions, metadata: nextMetadata });
    });
    const { value } = commands(() => current);
    await value.setUnattended('ses_root', false);
    expect(protocol.updateSessionPermissions).toHaveBeenCalledWith(expect.anything(), 'ses_root', previous, { keep: 1 });
  });

  it('clears rules when no usable baseline exists', async () => {
    let current = session({ permissions: [...UNATTENDED_PERMISSIONS], metadata: { keep: 1 } });
    protocol.updateSessionPermissions.mockImplementation(async (_client, _id, permissions, metadata) => {
      current = session({ permissions, metadata });
    });
    const { value } = commands(() => current);
    await value.setUnattended('ses_root', false);
    expect(protocol.updateSessionPermissions).toHaveBeenCalledWith(expect.anything(), 'ses_root', [], { keep: 1 });
  });

  it('respects rules changed by another client instead of restoring over them', async () => {
    const metadata = withUnattendedBaseline(undefined, 'ses_root', previous);
    const changed = session({ permissions: [{ action: 'edit', resource: '*', effect: 'deny' }], metadata });
    const { value, apply } = commands(() => changed);
    expect(await value.setUnattended('ses_root', false)).toEqual(changed);
    expect(protocol.updateSessionPermissions).not.toHaveBeenCalled();
    expect(apply).toHaveBeenCalledWith(changed);
  });

  it('reports a server that acknowledges without applying the change', async () => {
    let current = session({ permissions: previous });
    const { value } = commands(() => current);
    await expect(value.setUnattended('ses_root', true)).rejects.toThrow('did not confirm');
    expect(current.permissions).toEqual(previous);
  });
});
