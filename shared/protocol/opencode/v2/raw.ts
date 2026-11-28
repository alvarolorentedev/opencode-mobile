import { OpenCode } from '@opencode/client';
import { createPrefixFetch, getRequestHeaders } from '@/shared/protocol/opencode/client/fetch';
import type { OpencodeConnectionSettings } from '@/shared/protocol/opencode/client/types';
import { bustConfigReadCache } from '@/shared/protocol/opencode/v2/config-read-cache';
import { resolveV2Base, type V2Context } from '@/shared/protocol/opencode/v2/shared';
export function buildV2Raw(settings: OpencodeConnectionSettings, signal?: AbortSignal, lifetimeSignal?: AbortSignal): V2Context {
  const { base, pathPrefix } = resolveV2Base(settings);
  const headers = getRequestHeaders(settings);
  const fetch = createPrefixFetch(base.origin, pathPrefix, settings, signal, lifetimeSignal);
  const sdkFetch: typeof globalThis.fetch = async (input, init) => {
    const method = init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : undefined);
    const url = input instanceof URL ? input : new URL(typeof input === 'string' ? input : input.url);
    const response = await fetch(bustConfigReadCache(url, method) ?? input, init);
    if (response.ok) return response;
    const text = await response.text();
    let cause: unknown;
    try { cause = JSON.parse(text); } catch { cause = text; }
    const record = cause && typeof cause === 'object' ? cause as Record<string, unknown> : {};
    const detail = typeof record.message === 'string' ? record.message : typeof record.error === 'string' ? record.error : response.statusText;
    throw Object.assign(new Error(`OpenCode request failed (${response.status}): ${detail}`), { status: response.status, cause });
  };
  const api = OpenCode.make({ baseUrl: base.origin, headers, fetch: sdkFetch });
  return { api, directory: settings.directory.trim() || undefined, permissionSession: new Map(), formSession: new Map() };
}
