import { useAppStore } from '@/runtime/core';

const EMPTY: never[] = [];

// Active connection catalog for composer session mentions. Archived sessions
// are absent by design; no additional read is made.
export function useConnectionSessions() {
  const connectionId = useAppStore((state) => state.registry.focus?.connectionId);
  return useAppStore((state) => connectionId ? state.catalogs[connectionId]?.catalog.sessions ?? EMPTY : EMPTY);
}
