import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Session } from '@/shared/protocol/opencode/types';

import { UNATTENDED_BASELINE_KEY, UNATTENDED_PERMISSIONS, withUnattendedBaseline } from '../model/unattended-permissions';
import { createSessionPermissionCommands, SessionPermissionsChangedError } from '../services/session-permission-mode';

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
  it('captures the server rules on prepare without writing', async () => {
    const { value } = commands(() => session({ permissions: previous, metadata: { keep: 1 } }));
    const prepared = await value.prepare('ses_root', 'activate');
    expect(prepared.currentPermissions).toEqual(previous);
    expect(prepared.nextPermissions).toEqual(UNATTENDED_PERMISSIONS);
    expect(protocol.updateSessionPermissions).not.toHaveBeenCalled();
  });

  it('writes the baseline and canonical rules together, then confirms by a fresh read', async () => {
    let current = session({ permissions: previous, metadata: { keep: 1 } });
    protocol.updateSessionPermissions.mockImplementation(async (_client, _id, permissions, metadata) => {
      current = session({ permissions, metadata });
    });
    const { value, apply } = commands(() => current);
    const prepared = await value.prepare('ses_root', 'activate');
    const confirmed = await value.apply(prepared);
    expect(protocol.updateSessionPermissions).toHaveBeenCalledWith(
      expect.anything(), 'ses_root', UNATTENDED_PERMISSIONS,
      expect.objectContaining({ keep: 1 }),
    );
    expect(protocol.updateSessionPermissions.mock.calls[0][3][UNATTENDED_BASELINE_KEY]).toEqual({
      version: 1, sessionID: 'ses_root', permissions: previous,
    });
    expect(confirmed.permissions).toEqual(UNATTENDED_PERMISSIONS);
    expect(apply).toHaveBeenLastCalledWith(confirmed);
  });

  it('does not write if the server rules changed after confirmation', async () => {
    let current = session({ permissions: previous });
    protocol.getV2SessionSummary
      .mockImplementationOnce(async () => current)
      .mockImplementationOnce(async () => {
        current = session({ permissions: [{ action: 'edit', resource: '*', effect: 'deny' }] });
        return current;
      });
    const { value, apply } = commands(() => current);
    const prepared = await value.prepare('ses_root', 'activate');
    await expect(value.apply(prepared)).rejects.toBeInstanceOf(SessionPermissionsChangedError);
    expect(protocol.updateSessionPermissions).not.toHaveBeenCalled();
    expect(apply).toHaveBeenCalledWith(current);
  });

  it('restores the owned baseline and removes its metadata key', async () => {
    const metadata = withUnattendedBaseline({ keep: 1 }, 'ses_root', previous);
    let current = session({ permissions: [...UNATTENDED_PERMISSIONS], metadata });
    protocol.updateSessionPermissions.mockImplementation(async (_client, _id, permissions, nextMetadata) => {
      current = session({ permissions, metadata: nextMetadata });
    });
    const { value } = commands(() => current);
    const prepared = await value.prepare('ses_root', 'disable');
    expect(prepared.restoresSavedRules).toBe(true);
    await value.apply(prepared);
    expect(protocol.updateSessionPermissions).toHaveBeenCalledWith(expect.anything(), 'ses_root', previous, { keep: 1 });
  });

  it('clears rules when no owned baseline exists', async () => {
    let current = session({ permissions: [...UNATTENDED_PERMISSIONS], metadata: { keep: 1 } });
    protocol.updateSessionPermissions.mockImplementation(async (_client, _id, permissions, metadata) => {
      current = session({ permissions, metadata });
    });
    const { value } = commands(() => current);
    const prepared = await value.prepare('ses_root', 'disable');
    expect(prepared.restoresSavedRules).toBe(false);
    await value.apply(prepared);
    expect(protocol.updateSessionPermissions).toHaveBeenCalledWith(expect.anything(), 'ses_root', [], { keep: 1 });
  });

  it('reports a server that acknowledges without applying the change', async () => {
    const { value } = commands(() => session({ permissions: previous }));
    const prepared = await value.prepare('ses_root', 'activate');
    await expect(value.apply(prepared)).rejects.toThrow('did not confirm');
  });

  it('only restores after rules were changed outside the mode', async () => {
    const metadata = withUnattendedBaseline(undefined, 'ses_root', previous);
    let current = session({ permissions: [{ action: 'edit', resource: '*', effect: 'deny' }], metadata });
    protocol.updateSessionPermissions.mockImplementation(async (_client, _id, permissions, nextMetadata) => {
      current = session({ permissions, metadata: nextMetadata });
    });
    const { value } = commands(() => current);
    const prepared = await value.prepare('ses_root', 'restore');
    await value.apply(prepared);
    expect(current.permissions).toEqual(previous);
    expect(current.metadata).toEqual({});
  });
});
