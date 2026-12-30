import { useCallback } from 'react';

import type { ApprovalMode } from '@/features/sessions/index';
import type { SessionPermissionCommands } from '@/features/sessions/runtime';
import { serverVersionSupport } from '@/shared/contracts/server-version';

export function useUnattendedActions(input: {
  currentSessionId?: string;
  approvalMode: ApprovalMode;
  sessionPermissions: SessionPermissionCommands;
  setAutoApprove: (enabled: boolean) => Promise<void>;
  connection: { status: string; version?: string };
  isV2: boolean;
}) {
  const { currentSessionId, approvalMode, sessionPermissions, setAutoApprove, connection, isV2 } = input;
  const unattendedAvailable = Boolean(currentSessionId) && isV2 && connection.status === 'connected'
    && serverVersionSupport(connection.version, '2.6.5') === 'yes';
  const setApprovalMode = useCallback(async (mode: ApprovalMode) => {
    if (mode === approvalMode) return;
    if (mode === 'unattended') {
      if (!unattendedAvailable || !currentSessionId) throw new Error('This session is unavailable.');
      await sessionPermissions.setUnattended(currentSessionId, true);
      return;
    }
    if (approvalMode === 'unattended' && currentSessionId) {
      await sessionPermissions.setUnattended(currentSessionId, false);
    }
    await setAutoApprove(mode === 'auto');
  }, [approvalMode, currentSessionId, sessionPermissions, setAutoApprove, unattendedAvailable]);
  return { unattendedAvailable, setApprovalMode };
}
