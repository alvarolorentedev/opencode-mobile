import { useCallback } from 'react';

import type { ApprovalMode } from '@/features/sessions/index';
import type { ConnectionState } from '@/features/connections/index';
import { isUnattendedSupported } from '@/shared/contracts/server-version';

export function useNewChatApprovalMode({
  unattended, setUnattended, deviceMode, setAutoApprove, connection, isV2,
}: {
  unattended: boolean;
  setUnattended: (active: boolean) => void;
  deviceMode: 'manual' | 'auto';
  setAutoApprove: (enabled: boolean) => Promise<void>;
  connection: Pick<ConnectionState, 'status' | 'version'>;
  isV2: boolean;
}) {
  const unattendedAvailable = isUnattendedSupported(connection, isV2);
  const approvalMode: ApprovalMode = unattended ? 'unattended' : deviceMode;
  const setApprovalMode = useCallback(async (mode: ApprovalMode) => {
    if (mode === approvalMode) return;
    if (mode === 'unattended') {
      if (!unattendedAvailable) throw new Error('This session is unavailable.');
      setUnattended(true);
      return;
    }
    if (unattended) setUnattended(false);
    await setAutoApprove(mode === 'auto');
  }, [approvalMode, unattended, unattendedAvailable, setAutoApprove, setUnattended]);
  return { approvalMode, unattendedAvailable, setApprovalMode };
}
