import type { PluginGuiHostScope, PluginGuiHostState } from '@/features/extensions/model/plugin-gui-host';
import type { AppCore } from '@/runtime/core';
import { createPrefixFetch, getRequestHeaders, getServerBase } from '@/shared/protocol/opencode/client';
import type { OpencodeConnectionSettings } from '@/shared/protocol/opencode/client';

const MAX_TIMEOUT_SECONDS = 300;
const BLOCKED_HEADERS = new Set([
  'authorization', 'proxy-authorization', 'connection', 'content-length', 'host', 'cookie',
  'set-cookie', 'transfer-encoding', 'upgrade', 'keep-alive', 'te', 'trailer',
]);

export type PluginGuiServerResult = {
  ok: boolean;
  status: number;
  json?: unknown;
  text: string;
  error?: string;
};

export type PluginGuiServerTarget = {
  connectionId: string;
  settings: OpencodeConnectionSettings;
  directory?: string;
};

export function resolvePluginGuiServerTarget(
  core: AppCore,
  scope: PluginGuiHostScope,
  state: PluginGuiHostState,
  requested?: unknown,
  directory?: unknown,
): PluginGuiServerTarget {
  const defaultKey = scope.half === 'app' ? scope.connectionId : (state.current ?? scope.serverKey);
  const raw = typeof requested === 'string' && requested.trim() ? requested.trim() : defaultKey;
  const key = raw === 'local' ? defaultKey : raw;
  if (scope.half === 'app' && key !== scope.connectionId) {
    throw new Error('An application half can only use its own server context.');
  }
  const entry = core.store.getState().registry.connections.find((record) => record.id === key);
  if (!entry || !entry.enabled) throw new Error('The server is not connected.');
  const manager = core.connections.get(entry.id);
  if (!manager || !manager.getCatalogClient()?.api) throw new Error('Plugin server requests require OpenCode 2.');
  if (manager.getState().contract !== 'v2') throw new Error('Plugin server requests require OpenCode 2.');
  const resolvedDirectory = typeof directory === 'string' && directory.trim()
    ? directory.trim()
    : scope.directory;
  return {
    connectionId: entry.id,
    settings: entry.settings,
    ...(resolvedDirectory ? { directory: resolvedDirectory } : {}),
  };
}

function safeHeaders(settings: OpencodeConnectionSettings, extra: unknown) {
  const headers = new Headers(getRequestHeaders(settings));
  if (extra && typeof extra === 'object' && !Array.isArray(extra)) {
    for (const [name, value] of Object.entries(extra as Record<string, unknown>)) {
      if (typeof value !== 'string' || BLOCKED_HEADERS.has(name.toLowerCase())) continue;
      headers.set(name, value);
    }
  }
  return headers;
}

function timeoutMs(value: unknown) {
  const seconds = typeof value === 'number' && Number.isFinite(value) ? Math.min(MAX_TIMEOUT_SECONDS, Math.max(1, value)) : 30;
  return seconds * 1000;
}

async function send(
  target: PluginGuiServerTarget,
  method: string,
  path: string,
  body: unknown,
  options: Record<string, unknown> | undefined,
): Promise<PluginGuiServerResult> {
  const upper = method.toUpperCase();
  if (!['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(upper)) throw new Error('Unsupported HTTP method.');
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//') || path.includes('\\') || path.includes('\0')) {
    throw new Error('Plugin server paths must be relative to the configured server.');
  }
  const base = getServerBase(target.settings.serverUrl);
  if (!base.valid) throw new Error('The server URL is invalid.');
  const url = new URL(path, base.origin);
  if (url.origin !== base.origin) throw new Error('Plugin requests cannot leave the configured server.');
  if (target.directory && !url.searchParams.has('location[directory]')) {
    url.searchParams.set('location[directory]', target.directory);
  }
  const headers = safeHeaders(target.settings, options?.headers);
  const hasBody = !['GET', 'HEAD'].includes(upper) && body !== undefined;
  if (hasBody && !headers.has('content-type')) headers.set('content-type', 'application/json');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs(options?.timeout));
  try {
    const fetcher = createPrefixFetch(base.origin, base.pathPrefix, target.settings);
    const response = await fetcher(url.toString(), {
      method: upper,
      headers: Object.fromEntries(headers.entries()),
      ...(hasBody ? { body: JSON.stringify(body) } : {}),
      signal: controller.signal,
    });
    const text = await response.text();
    let json: unknown;
    if (text) {
      try { json = JSON.parse(text); } catch { /* not a JSON response */ }
    }
    const bodyError = json && typeof json === 'object'
      ? (typeof (json as { message?: unknown }).message === 'string' ? (json as { message: string }).message
        : typeof (json as { error?: unknown }).error === 'string' ? (json as { error: string }).error : undefined)
      : undefined;
    return {
      ok: response.ok,
      status: response.status,
      ...(json !== undefined ? { json } : {}),
      text,
      ...(response.ok ? {} : { error: bodyError ?? (text.trim().slice(0, 500) || `Request failed (${response.status})`) }),
    };
  } catch (error) {
    const message = controller.signal.aborted
      ? 'The plugin server request timed out.'
      : error instanceof Error ? error.message : String(error);
    return { ok: false, status: 0, text: '', error: message };
  } finally {
    clearTimeout(timer);
  }
}

export function pluginGuiServerRequest(
  core: AppCore,
  scope: PluginGuiHostScope,
  state: PluginGuiHostState,
  payload: Record<string, unknown>,
) {
  if (typeof payload.method !== 'string' || typeof payload.path !== 'string') {
    throw new Error('A server request requires a method and path.');
  }
  const target = resolvePluginGuiServerTarget(core, scope, state, payload.options && typeof payload.options === 'object'
    ? (payload.options as Record<string, unknown>).server : undefined,
    payload.options && typeof payload.options === 'object' ? (payload.options as Record<string, unknown>).directory : undefined);
  const options = payload.options && typeof payload.options === 'object' ? payload.options as Record<string, unknown> : undefined;
  return send(target, payload.method, payload.path, payload.body, options);
}

export function pluginGuiServerRpc(
  core: AppCore,
  scope: PluginGuiHostScope,
  state: PluginGuiHostState,
  payload: Record<string, unknown>,
) {
  const rpcId = typeof payload.rpcId === 'string' ? payload.rpcId : '';
  const method = typeof payload.method === 'string' ? payload.method : '';
  if (!rpcId || !method) throw new Error('An RPC call requires an id and method.');
  if (rpcId !== scope.pluginId && !rpcId.startsWith(`${scope.pluginId}.`)) {
    throw new Error(`This plugin cannot call the "${rpcId}" RPC.`);
  }
  const options = payload.options && typeof payload.options === 'object' ? payload.options as Record<string, unknown> : undefined;
  const target = resolvePluginGuiServerTarget(core, scope, state, options?.server, options?.directory);
  return send(target, 'POST', `/api/rpc/${encodeURIComponent(rpcId)}/${encodeURIComponent(method)}`, payload.input, options);
}

export function pluginGuiServerPair(
  core: AppCore,
  scope: PluginGuiHostScope,
  state: PluginGuiHostState,
  payload: Record<string, unknown>,
) {
  const options = payload.options && typeof payload.options === 'object' ? payload.options as Record<string, unknown> : undefined;
  const target = resolvePluginGuiServerTarget(core, scope, state, options?.server, options?.directory);
  return send(target, 'POST', '/api/pair', undefined, options).then((result) => {
    if (!result.ok || !result.json || typeof result.json !== 'object') return null;
    const record = result.json as { code?: unknown; expiresIn?: unknown };
    if (typeof record.code !== 'string' || typeof record.expiresIn !== 'number') return null;
    return { code: record.code, expiresIn: record.expiresIn };
  });
}
