import { useQuery } from '@tanstack/react-query';

import { useProjectScope } from '@/runtime/core';
import type { WorkspaceTarget } from '@/shared/contracts/workspace';
import type { Command } from '@/shared/protocol/opencode/types';
import { commandsOptions } from '@/shared/server-data/catalogs';

const EMPTY: Command[] = [];

export function useDestinationCommands(target: WorkspaceTarget | undefined, active: boolean) {
  const scope = useProjectScope(target);
  const enabled = Boolean(active && target && scope.connected && scope.client.__opencode.directory);
  const { data = EMPTY } = useQuery({ ...commandsOptions(scope.identity, scope.client), enabled });
  return data;
}
