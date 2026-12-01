import { buildPtyWebSocketUrl, type OpencodeConnectionSettings, type ScopedOpencodeClient, type ServerContract } from '@/shared/protocol/opencode/client';
import { createServerAdapter } from '@/shared/protocol/opencode/contracts/server-adapter';
import { openOpenCodeWebSocket } from '@/shared/platform/websocket';

export function listTerminals(client: ScopedOpencodeClient) {
  return createServerAdapter(client).terminals.list();
}
export function createTerminal(client: ScopedOpencodeClient) {
  return createServerAdapter(client).terminals.create();
}
export function removeTerminal(client: ScopedOpencodeClient, ptyID: string) {
  return createServerAdapter(client).terminals.remove(ptyID);
}
export function resizeTerminal(client: ScopedOpencodeClient, ptyID: string, size: { cols: number; rows: number }) {
  return createServerAdapter(client).terminals.resize(ptyID, size);
}
export function createTerminalConnectToken(client: ScopedOpencodeClient, ptyID: string) {
  return createServerAdapter(client).terminals.connectToken(ptyID);
}
export function getTerminalWebSocketUrl(settings: Pick<OpencodeConnectionSettings, 'serverUrl' | 'directory'>, ptyId: string, options?: { ticket?: string; cursor?: string }, contract?: ServerContract) { return buildPtyWebSocketUrl(settings, ptyId, options, contract); }
export function openTerminalWebSocket(url: string, headers?: Record<string, string>, rejectRedirects?: boolean) {
  return openOpenCodeWebSocket(url, { headers, rejectRedirects });
}
