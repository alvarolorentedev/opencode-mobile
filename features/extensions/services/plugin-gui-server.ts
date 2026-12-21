import type { PluginGuiHostScope } from '@/features/extensions/model/plugin-gui-host';
import type { AppCore } from '@/runtime/core';
import { createPrefixFetch, getRequestHeaders, getServerBase } from '@/shared/protocol/opencode/client';
import type { OpencodeConnectionSettings, ScopedOpencodeClient } from '@/shared/protocol/opencode/client';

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
  client: ScopedOpencodeClient;
  directory?: string;
};

/**
 * One canonical server identity for every Psychoscript service. `local` and an
 * omitted key both mean the connection that owns this plugin instance; they
 * never mean another server that happens to be selected elsewhere in the app.
 */
export function resolvePluginGuiServerKey(scope: PluginGuiHostScope, requested?: unknown): string {
  const raw = typeof requested === 'string' && requested.trim() ? requested.trim() : 'local';
  return raw === 'local' ? scope.connectionId : raw;
}

export function resolvePluginGuiServerTarget(
  core: AppCore,
  scope: PluginGuiHostScope,
  requested?: unknown,
  directory?: unknown,
): PluginGuiServerTarget {
  const key = resolvePluginGuiServerKey(scope, requested);
  if (scope.half === 'app' && key !== scope.connectionId) {
    throw new Error('An application half can only use its own server context.');
  }
  const entry = core.store.getState().registry.connections.find((record) => record.id === key);
  if (!entry) throw new Error('The requested server is not configured.');
  if (!entry.enabled) throw new Error('The server is not connected.');
  const manager = core.connections.get(entry.id);
  const client = manager?.getCatalogClient();
  if (!manager || !client?.api) throw new Error('Plugin server requests require OpenCode 2.');
  if (manager.getState().contract !== 'v2') throw new Error('Plugin server requests require OpenCode 2.');
  const explicit = typeof directory === 'string' && directory.trim() ? directory.trim() : undefined;
  const resolvedDirectory = [explicit, scope.directory, client.__opencode.directory, entry.settings.directory.trim() || undefined]
    .find((value): value is string => typeof value === 'string' && value.length > 0);
  return {
    connectionId: entry.id,
    settings: entry.settings,
    client,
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

function rpcErrorCategory(status: number, timedOut: boolean) {
  if (timedOut) return 'timeout';
  if (status === 0) return 'transport';
  if (status === 401 || status === 403) return 'authentication';
  if (status === 404) return 'missing-registration';
  if (status === 400 || status === 422) return 'invalid-arguments';
  return 'server-error';
}

function rpcFailure(error: unknown, timedOut: boolean): PluginGuiServerResult {
  const record = error && typeof error === 'object'
    ? error as { status?: unknown; cause?: unknown; message?: unknown }
    : {};
  const status = typeof record.status === 'number' ? record.status : 0;
  let json: unknown;
  let text = '';
  if (record.cause !== undefined) {
    json = record.cause;
    try { text = typeof json === 'string' ? json : JSON.stringify(json) ?? ''; } catch { json = undefined; }
  }
  const detail = json && typeof json === 'object'
    ? (typeof (json as { message?: unknown }).message === 'string' ? (json as { message: string }).message
      : typeof (json as { error?: unknown }).error === 'string' ? (json as { error: string }).error : undefined)
    : undefined;
  const message = timedOut
    ? 'The plugin RPC request timed out.'
    : detail ?? (typeof record.message === 'string' ? record.message : 'The plugin RPC request failed.');
  return { ok: false, status, ...(json !== undefined ? { json } : {}), text, error: message };
}

export async function pluginGuiServerRequest(
  core: AppCore,
  scope: PluginGuiHostScope,
  payload: Record<string, unknown>,
) {
  if (typeof payload.method !== 'string' || typeof payload.path !== 'string') {
    throw new Error('A server request requires a method and path.');
  }
  const options = payload.options && typeof payload.options === 'object' ? payload.options as Record<string, unknown> : undefined;
  const target = resolvePluginGuiServerTarget(core, scope, options?.server, options?.directory);
  return send(target, payload.method, payload.path, payload.body, options);
}

export async function pluginGuiServerRpc(
  core: AppCore,
  scope: PluginGuiHostScope,
  payload: Record<string, unknown>,
): Promise<PluginGuiServerResult> {
  const rpcId = typeof payload.rpcId === 'string' ? payload.rpcId : '';
  const method = typeof payload.method === 'string' ? payload.method : '';
  if (!rpcId || !method) throw new Error('An RPC call requires an id and method.');
  if (rpcId !== scope.pluginId && !rpcId.startsWith(`${scope.pluginId}.`)) {
    throw new Error(`This plugin cannot call the "${rpcId}" RPC.`);
  }
  const options = payload.options && typeof payload.options === 'object' ? payload.options as Record<string, unknown> : undefined;
  const target = resolvePluginGuiServerTarget(core, scope, options?.server, options?.directory);
  const call = target.client.api?.rpc?.call;
  if (!call) throw new Error('Plugin RPC requires OpenCode 2.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs(options?.timeout));
  const started = Date.now();
  try {
    // The SDK owns the RPC wire contract: `{ input }` (or `{}` without input)
    // and the `{ output }` response envelope.
    const result = await call({
      rpcID: rpcId,
      method,
      input: payload.input as never,
      ...(target.directory ? { location: { directory: target.directory } } : {}),
    }, { signal: controller.signal });
    return { ok: true, status: 200, json: result, text: JSON.stringify(result) };
  } catch (error) {
    const timedOut = controller.signal.aborted;
    const result = rpcFailure(error, timedOut);
    // Sanitized: no credentials, headers or RPC payloads.
    console.warn(`[plugin:${scope.pluginId}] rpc ${rpcId}.${method} failed`, {
      connection: target.connectionId,
      directory: target.directory,
      status: result.status,
      category: rpcErrorCategory(result.status, timedOut),
      durationMs: Date.now() - started,
    });
    return result;
  } finally {
    clearTimeout(timer);
  }
}

export async function pluginGuiServerPair(
  core: AppCore,
  scope: PluginGuiHostScope,
  payload: Record<string, unknown>,
) {
  const options = payload.options && typeof payload.options === 'object' ? payload.options as Record<string, unknown> : undefined;
  const target = resolvePluginGuiServerTarget(core, scope, options?.server, options?.directory);
  const result = await send(target, 'POST', '/api/pair', undefined, options);
  if (!result.ok || !result.json || typeof result.json !== 'object') return null;
  const record = result.json as { code?: unknown; expiresIn?: unknown };
  if (typeof record.code !== 'string' || typeof record.expiresIn !== 'number') return null;
  return { code: record.code, expiresIn: record.expiresIn };
}
