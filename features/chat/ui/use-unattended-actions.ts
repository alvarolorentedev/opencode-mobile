import { useCallback } from 'react';

import type { SessionPermissionCommands } from '@/features/sessions/runtime';
import { serverVersionSupport } from '@/shared/contracts/server-version';

export function useUnattendedActions(input: {
  currentSessionId?: string;
  sessionPermissions: SessionPermissionCommands;
  connection: { status: string; version?: string };
  isV2: boolean;
}) {
  const { currentSessionId, sessionPermissions, connection, isV2 } = input;
  const unattendedAvailable = isV2 && connection.status === 'connected'
    && serverVersionSupport(connection.version, '2.6.5') === 'yes';
  const unattendedUnavailableReason = connection.status === 'connected' ? 'unsupported' as const : 'offline' as const;
  const prepare = useCallback((action: import('@/features/sessions/runtime').UnattendedChangeAction) => {
    if (!currentSessionId) return Promise.reject(new Error('This session is unavailable.'));
    return sessionPermissions.prepare(currentSessionId, action);
  }, [currentSessionId, sessionPermissions]);
  const apply = useCallback((prepared: import('@/features/sessions/runtime').PreparedUnattendedChange) =>
    sessionPermissions.apply(prepared), [sessionPermissions]);
  return { unattendedAvailable, unattendedUnavailableReason, prepare, apply };
}
