import { createContext, useContext } from 'react';
import type { ClientMcpStatus } from '@/features/client-mcp/model/client-mcp';

const ClientMcpStatusContext = createContext<{ connectionId: string; status: ClientMcpStatus }>({ connectionId: '', status: 'off' });

export const ClientMcpStatusProvider = ClientMcpStatusContext.Provider;
export function useClientMcpStatus(connectionId?: string) {
  const status = useContext(ClientMcpStatusContext);
  return connectionId === undefined || connectionId === status.connectionId ? status.status : 'offline';
}
