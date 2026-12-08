import type { OpencodeConnectionSettings } from '@/shared/protocol/opencode/client';
import { getConnectionScope, getConnectionUiScope } from '@/shared/contracts/connection-scope';

export type ClientMcpCapabilities = {
  screenshot: boolean;
  speak: boolean;
  notify: boolean;
};

export type ClientMcpSettings = {
  enabled: boolean;
  capabilities: ClientMcpCapabilities;
};

export const DEFAULT_CLIENT_MCP_SETTINGS: ClientMcpSettings = {
  enabled: false,
  capabilities: { screenshot: false, speak: false, notify: false },
};

export function parseClientMcpSettings(value: unknown): ClientMcpSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return DEFAULT_CLIENT_MCP_SETTINGS;
  const record = value as Record<string, unknown>;
  const capabilities = record.capabilities && typeof record.capabilities === 'object' && !Array.isArray(record.capabilities)
    ? record.capabilities as Record<string, unknown> : {};
  return {
    enabled: record.enabled === true,
    capabilities: {
      screenshot: capabilities.screenshot === true,
      speak: capabilities.speak === true,
      notify: capabilities.notify === true,
    },
  };
}

// Cloud Link renewals rotate device credentials while retaining the same
// machine identity. Manual server or credential changes require fresh consent.
export function shouldResetClientMcp(previous: OpencodeConnectionSettings, next: OpencodeConnectionSettings) {
  const sameCloudMachine = previous.connect && next.connect
    && previous.connect.controlPlaneUrl === next.connect.controlPlaneUrl
    && previous.connect.machineId === next.connect.machineId;
  if (sameCloudMachine) return getConnectionScope(previous) !== getConnectionScope(next);
  if (Boolean(previous.connect) !== Boolean(next.connect) || getConnectionUiScope(previous) !== getConnectionUiScope(next)) return true;
  return getConnectionScope(previous) !== getConnectionScope(next)
    || previous.password !== next.password
    || JSON.stringify(previous.headers ?? {}) !== JSON.stringify(next.headers ?? {})
    || JSON.stringify(previous.certificate) !== JSON.stringify(next.certificate)
    || JSON.stringify(previous.oidc) !== JSON.stringify(next.oidc);
}
