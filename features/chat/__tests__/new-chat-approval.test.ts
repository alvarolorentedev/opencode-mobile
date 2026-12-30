// @vitest-environment happy-dom

import { act, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ConnectionState } from '@/features/connections/index';
import { renderHook } from '../../../tests/helpers/render-hook';
import { useNewChatApprovalMode } from '../ui/use-new-chat-approval';

const setAutoApprove = vi.fn(async (_enabled: boolean) => {});

type Props = {
  initialUnattended?: boolean;
  autoApprove?: boolean;
  connection?: Pick<ConnectionState, 'status' | 'version'>;
  isV2?: boolean;
};

beforeEach(() => {
  vi.clearAllMocks();
});

function mount(overrides: Props = {}) {
  const setUnattendedCalls: boolean[] = [];
  const runtime = renderHook((props: Props) => {
    const [unattended, setUnattendedState] = useState(Boolean(props.initialUnattended));
    const [autoApprove, setAutoApproveState] = useState(Boolean(props.autoApprove));
    const result = useNewChatApprovalMode({
      unattended,
      setUnattended: (next) => { setUnattendedCalls.push(next); setUnattendedState(next); },
      deviceMode: autoApprove ? 'auto' : 'manual',
      setAutoApprove: async (enabled) => { await setAutoApprove(enabled); setAutoApproveState(enabled); },
      connection: props.connection ?? { status: 'connected', version: '2.6.5' },
      isV2: props.isV2 ?? true,
    });
    return { ...result, unattended, autoApprove };
  }, overrides);
  return { runtime, setUnattendedCalls };
}

describe('new chat approval mode', () => {
  it('keeps Manual and device Auto-approve unchanged and gates Unattended by server capability', () => {
    const manual = mount();
    expect(manual.runtime.result.current.approvalMode).toBe('manual');
    expect(manual.runtime.result.current.unattendedAvailable).toBe(true);
    const auto = mount({ autoApprove: true });
    expect(auto.runtime.result.current.approvalMode).toBe('auto');
    const old = mount({ connection: { status: 'connected', version: '2.6.4' } });
    expect(old.runtime.result.current.unattendedAvailable).toBe(false);
    const missingVersion = mount({ connection: { status: 'connected' } });
    expect(missingVersion.runtime.result.current.unattendedAvailable).toBe(false);
    const disconnected = mount({ connection: { status: 'idle', version: '2.7.0' } });
    expect(disconnected.runtime.result.current.unattendedAvailable).toBe(false);
    const v1 = mount({ isV2: false });
    expect(v1.runtime.result.current.unattendedAvailable).toBe(false);
  });

  it('stages Unattended locally without changing the device preference or creating a session', async () => {
    const { runtime, setUnattendedCalls } = mount();
    await act(async () => { await runtime.result.current.setApprovalMode('unattended'); });
    expect(setUnattendedCalls).toEqual([true]);
    expect(runtime.result.current.unattended).toBe(true);
    expect(runtime.result.current.approvalMode).toBe('unattended');
    expect(setAutoApprove).not.toHaveBeenCalled();
  });

  it('rejects Unattended on an unsupported server without staging it', async () => {
    const { runtime, setUnattendedCalls } = mount({ connection: { status: 'connected', version: '2.6.4' } });
    await expect(runtime.result.current.setApprovalMode('unattended')).rejects.toThrow('unavailable');
    expect(setUnattendedCalls).toEqual([]);
    expect(runtime.result.current.unattended).toBe(false);
  });

  it('leaves Unattended by clearing the staged flag and applying the device preference', async () => {
    const manual = mount({ initialUnattended: true, autoApprove: true });
    await act(async () => { await manual.runtime.result.current.setApprovalMode('manual'); });
    expect(manual.setUnattendedCalls).toEqual([false]);
    expect(setAutoApprove).toHaveBeenLastCalledWith(false);
    expect(manual.runtime.result.current.approvalMode).toBe('manual');
    const auto = mount({ initialUnattended: true });
    await act(async () => { await auto.runtime.result.current.setApprovalMode('auto'); });
    expect(auto.setUnattendedCalls).toEqual([false]);
    expect(setAutoApprove).toHaveBeenLastCalledWith(true);
    expect(auto.runtime.result.current.approvalMode).toBe('auto');
  });

  it('writes nothing when the effective mode is already active', async () => {
    const { runtime, setUnattendedCalls } = mount({ initialUnattended: true });
    await act(async () => { await runtime.result.current.setApprovalMode('unattended'); });
    expect(setUnattendedCalls).toEqual([]);
    expect(setAutoApprove).not.toHaveBeenCalled();
  });
});
