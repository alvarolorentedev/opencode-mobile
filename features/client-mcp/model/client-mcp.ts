import { MISSION_PATH } from '@/shared/contracts/mission-control';
import { normalizeServerUrl } from '@/shared/contracts/server-url';

export const CLIENT_MCP_MINIMUM_VERSION = '2.1.4';
export type ClientMcpStatus = 'off' | 'offline' | 'unknown' | 'unsupported' | 'connecting' | 'available' | 'unavailable' | 'auth-required';

function versionParts(value?: string) {
  const match = value?.trim().match(/^v?(\d+)\.(\d+)\.(\d+)/i);
  return match ? match.slice(1).map(Number) : undefined;
}

export function supportsClientMcp(contract: 'v1' | 'v2', version?: string) {
  if (contract !== 'v2') return false;
  const actual = versionParts(version);
  if (!actual) return undefined;
  const minimum = versionParts(CLIENT_MCP_MINIMUM_VERSION)!;
  for (let index = 0; index < minimum.length; index += 1) {
    if (actual[index] !== minimum[index]) return actual[index] > minimum[index];
  }
  return true;
}

export function clientMcpBaseUrl(serverUrl: string) {
  const normalized = normalizeServerUrl(serverUrl);
  if (!normalized.valid) throw new Error('Invalid OpenCode server URL.');
  const original = new URL(/^https?:\/\//i.test(serverUrl) ? serverUrl : `http://${serverUrl}`);
  const base = new URL(normalized.displayUrl);
  base.search = original.search;
  base.pathname = normalized.pathPrefix.replace(/\/api$/i, '') || '/';
  return base.toString().replace(/\/$/, '');
}

export function screenshotEligible(pathname: string) {
  return pathname === '/' || pathname === '/projects' || pathname === '/terminal' || pathname === MISSION_PATH
    || pathname.startsWith('/session/');
}
