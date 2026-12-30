import { useAppStore } from '@/runtime/core';

const EMPTY: never[] = [];

// Active connection catalog for composer session mentions. Archived sessions
// are absent by design; no additional read is made.
export function useConnectionSessions(explicitConnectionId?: string) {
  const focusedConnectionId = useAppStore((state) => state.registry.focus?.connectionId);
  const connectionId = explicitConnectionId === undefined ? focusedConnectionId : explicitConnectionId;
  return useAppStore((state) => connectionId ? state.catalogs[connectionId]?.catalog.sessions ?? EMPTY : EMPTY);
}
