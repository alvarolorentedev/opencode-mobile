import { useCallback } from 'react';
import type { WorkspaceTarget } from '@/shared/contracts/workspace';
import { DEFAULT_CLIENT_MCP_SETTINGS, parseClientMcpSettings, type ClientMcpSettings } from '@/shared/contracts/client-mcp';
import { useAppStore } from '@/runtime/core';
import { useWorkspaces } from '@/runtime/workspace';

export function useClientMcpSettings(target: WorkspaceTarget) {
  const entry = useAppStore((state) => state.registry.connections.find(({ id }) => id === target.connectionId));
  const { change } = useWorkspaces();
  const settings = parseClientMcpSettings(entry?.clientMcp ?? DEFAULT_CLIENT_MCP_SETTINGS);
  const update = useCallback((next: ClientMcpSettings) => {
    change((connections) => connections.map((connection) => connection.id === target.connectionId
      ? { ...connection, clientMcp: parseClientMcpSettings(next) } : connection));
  }, [change, target.connectionId]);
  return { settings, update };
}
