// @vitest-environment happy-dom

import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderHook } from '../../../tests/helpers/render-hook';
import { useUnattendedActions } from '../ui/use-unattended-actions';

const sessionPermissions = { setUnattended: vi.fn() };
const setAutoApprove = vi.fn(async (_enabled: boolean) => {});

beforeEach(() => {
  vi.clearAllMocks();
  sessionPermissions.setUnattended.mockResolvedValue(undefined);
});

function mount(overrides: Partial<Parameters<typeof useUnattendedActions>[0]> = {}) {
  return renderHook(useUnattendedActions, {
    currentSessionId: 'ses_1',
    approvalMode: 'manual',
    sessionPermissions,
    setAutoApprove,
    isV2: true,
    connection: { status: 'connected', version: '2.6.5' },
    ...overrides,
  }).result;
}

describe('approval mode actions', () => {
  it('requires a connected OpenCode 2.6.5 server and a session', () => {
    const available = (overrides: Partial<Parameters<typeof useUnattendedActions>[0]>) => mount(overrides).current.unattendedAvailable;
    expect(available({ connection: { status: 'connected', version: '2.6.5' } })).toBe(true);
    expect(available({ connection: { status: 'connected', version: '2.7.0' } })).toBe(true);
    expect(available({ connection: { status: 'connected', version: '2.6.4' } })).toBe(false);
    expect(available({ connection: { status: 'connected' } })).toBe(false);
    expect(available({ connection: { status: 'idle', version: '2.6.5' } })).toBe(false);
    expect(available({ currentSessionId: undefined })).toBe(false);
  });

  it.each([
    ['manual', 'auto', ['device:true']],
    ['auto', 'manual', ['device:false']],
    ['manual', 'unattended', ['session:true']],
    ['auto', 'unattended', ['session:true']],
    ['unattended', 'manual', ['session:false', 'device:false']],
    ['unattended', 'auto', ['session:false', 'device:true']],
  ] as const)('switches directly from %s to %s', async (from, to, expected) => {
    const calls: string[] = [];
    sessionPermissions.setUnattended.mockImplementation(async (_id: string, active: boolean) => {
      calls.push(`session:${active}`);
    });
    setAutoApprove.mockImplementation(async (enabled: boolean) => {
      calls.push(`device:${enabled}`);
    });
    const hook = mount({ approvalMode: from });
    await act(async () => { await hook.current.setApprovalMode(to); });
    expect(calls).toEqual(expected);
    if (expected[0]?.startsWith('session')) {
      expect(sessionPermissions.setUnattended).toHaveBeenCalledWith('ses_1', expected[0] === 'session:true');
    } else {
      expect(sessionPermissions.setUnattended).not.toHaveBeenCalled();
    }
    expect(setAutoApprove).toHaveBeenCalledTimes(expected.some((call) => call.startsWith('device:')) ? 1 : 0);
  });

  it.each(['manual', 'auto', 'unattended'] as const)('writes nothing when %s is already active', async (mode) => {
    const hook = mount({ approvalMode: mode });
    await act(async () => { await hook.current.setApprovalMode(mode); });
    expect(sessionPermissions.setUnattended).not.toHaveBeenCalled();
    expect(setAutoApprove).not.toHaveBeenCalled();
  });

  it('keeps the device preference unchanged when restoring the session fails', async () => {
    sessionPermissions.setUnattended.mockRejectedValue(new Error('restore failed'));
    const hook = mount({ approvalMode: 'unattended' });
    await expect(hook.current.setApprovalMode('manual')).rejects.toThrow('restore failed');
    expect(setAutoApprove).not.toHaveBeenCalled();
  });

  it('refuses Unattended when the server or session is unavailable', async () => {
    const hook = mount({ connection: { status: 'connected', version: '2.6.4' } });
    await expect(hook.current.setApprovalMode('unattended')).rejects.toThrow('unavailable');
    expect(sessionPermissions.setUnattended).not.toHaveBeenCalled();
  });
});
