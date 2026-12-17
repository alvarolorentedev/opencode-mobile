import type { WorkspaceTarget } from '@/shared/contracts/workspace';
import { useQueryForeground } from '@/shared/server-data/client';
import { useProjectScope } from '@/runtime/core';
import { useExtensionsState } from './state/use-extensions-state';
import { useMcpState } from './state/use-mcp-state';

export const useMcp = (target?: WorkspaceTarget) => useMcpState(useProjectScope(target));
export function useExtensions(target?: WorkspaceTarget, requested = false) {
  const scope = useProjectScope(target);
  const foreground = useQueryForeground();
  return useExtensionsState({ ...scope, queryActive: scope.queryActive || Boolean(requested && target && foreground && scope.connected) });
}
