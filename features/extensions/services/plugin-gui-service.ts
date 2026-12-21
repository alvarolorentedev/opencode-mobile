import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import { nowMs, pluginGuiDiagnostics } from '@/features/extensions/model/plugin-gui-diagnostics';
import {
  PluginGuiError,
  type PluginGuiBundle,
  type PluginGuiFile,
  type PluginGuiReadOptions,
} from '@/features/extensions/model/plugin-gui';
import {
  parsePluginGuiFiles,
  parsePluginGuiManifest,
} from '@/features/extensions/model/plugin-gui-package';

type CachedPackage = {
  revision: string;
  files: PluginGuiFile[];
  bundle: PluginGuiBundle;
  bytes: number;
};

type InflightRead = {
  promise: Promise<PluginGuiBundle>;
  controller: AbortController;
  waiters: number;
  finished: boolean;
};

const MAX_CACHE_ENTRIES = 8;
const MAX_CACHE_BYTES = 24 * 1024 * 1024;
const DEFAULT_RETRIEVAL_DEADLINE_MS = 20_000;

/** Scoped to the client object, so credentials/server/project switches cannot reuse files. */
const packageCache = new WeakMap<ScopedOpencodeClient, Map<string, CachedPackage>>();
const inflightReads = new WeakMap<ScopedOpencodeClient, Map<string, InflightRead>>();

function errorStatus(error: unknown) {
  const record = error as { status?: unknown; cause?: { status?: unknown } } | undefined;
  const status = record?.status ?? record?.cause?.status;
  return typeof status === 'number' ? status : undefined;
}

function cacheFor(client: ScopedOpencodeClient) {
  let cache = packageCache.get(client);
  if (!cache) {
    cache = new Map();
    packageCache.set(client, cache);
  }
  return cache;
}

function inflightFor(client: ScopedOpencodeClient) {
  let reads = inflightReads.get(client);
  if (!reads) {
    reads = new Map();
    inflightReads.set(client, reads);
  }
  return reads;
}

function cacheBytes(files: PluginGuiFile[]) {
  return files.reduce((total, file) => total + file.path.length * 2 + file.content.length * 2, 0);
}

function readCached(cache: Map<string, CachedPackage>, id: string) {
  const cached = cache.get(id);
  if (!cached) return undefined;
  cache.delete(id);
  cache.set(id, cached);
  return cached;
}

function storeCached(cache: Map<string, CachedPackage>, id: string, entry: CachedPackage) {
  cache.delete(id);
  cache.set(id, entry);
  let total = 0;
  for (const item of cache.values()) total += item.bytes;
  while (cache.size > MAX_CACHE_ENTRIES || (total > MAX_CACHE_BYTES && cache.size > 1)) {
    const oldest = cache.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    const removed = cache.get(oldest);
    cache.delete(oldest);
    total -= removed?.bytes ?? 0;
    pluginGuiDiagnostics.increment('packageCacheEvictions');
  }
}

function abortError(signal: AbortSignal) {
  if (signal.reason instanceof Error) return signal.reason;
  const error = new Error('Aborted');
  error.name = 'AbortError';
  return error;
}

async function performRead(
  client: ScopedOpencodeClient,
  id: string,
  controller: AbortController,
  cache: Map<string, CachedPackage>,
  options: PluginGuiReadOptions,
): Promise<PluginGuiBundle> {
  const started = nowMs();
  const cached = readCached(cache, id);
  let timedOut = false;
  const deadlineMs = typeof options.deadlineMs === 'number' && options.deadlineMs > 0
    ? options.deadlineMs
    : DEFAULT_RETRIEVAL_DEADLINE_MS;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const deadlinePromise = new Promise<never>((_, reject) => {
    deadline = setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(new PluginGuiError('file-transfer-failed', `Timed out reading the plugin GUI after ${deadlineMs} ms.`));
    }, deadlineMs);
  });
  void deadlinePromise.catch(() => undefined);
  try {
    pluginGuiDiagnostics.increment('packageRetrievals');
    const request = client.api!.plugin.gui({
      id,
      include: 'files',
      ...(cached ? { revision: cached.revision } : {}),
      ...(client.__opencode.directory ? { location: { directory: client.__opencode.directory } } : {}),
    }, { signal: controller.signal });
    const { data } = await Promise.race([request, deadlinePromise]);

    if (!data || typeof data !== 'object') {
      throw new PluginGuiError('invalid-descriptor', 'The server returned an invalid plugin GUI descriptor.');
    }
    const raw = data as unknown as Record<string, unknown>;
    if (typeof raw.code === 'string') {
      throw new PluginGuiError(
        'legacy-gui-unsupported',
        'This plugin uses a legacy CommonJS GUI. Update it to the OpenCode 2.6 Psychoscript format.',
      );
    }
    if (typeof raw.filesError === 'string' && raw.filesError.trim()) {
      throw new PluginGuiError('file-transfer-failed', `The server could not transfer the plugin files: ${raw.filesError}`);
    }
    if (
      typeof raw.directory !== 'string' ||
      typeof raw.manifest !== 'string' ||
      typeof raw.revision !== 'string'
    ) {
      throw new PluginGuiError('invalid-descriptor', 'The server did not return a Psychoscript GUI descriptor.');
    }
    if (!raw.options || typeof raw.options !== 'object' || Array.isArray(raw.options)) {
      throw new PluginGuiError('invalid-descriptor', 'The server returned invalid plugin options.');
    }

    let files: unknown = raw.files;
    if (files === undefined) {
      if (cached && raw.revision === cached.revision) files = cached.files;
      else if (cached) {
        throw new PluginGuiError('file-transfer-failed', 'The server changed the plugin revision without including its files.');
      } else {
        throw new PluginGuiError('file-transfer-failed', 'The server did not include the plugin files.');
      }
    }
    const parsedFiles = parsePluginGuiFiles(files);
    const manifest = parsePluginGuiManifest(parsedFiles);
    const bundle: PluginGuiBundle = {
      pluginId: id,
      revision: raw.revision,
      options: raw.options as Record<string, unknown>,
      manifest,
      files: parsedFiles,
    };
    storeCached(cache, id, {
      revision: raw.revision,
      files: parsedFiles,
      bundle,
      bytes: cacheBytes(parsedFiles),
    });
    return bundle;
  } catch (error) {
    if (timedOut) {
      throw new PluginGuiError('file-transfer-failed', `Timed out reading the plugin GUI after ${deadlineMs} ms.`);
    }
    if (controller.signal.aborted) throw error;
    if (error instanceof PluginGuiError) throw error;
    const status = errorStatus(error);
    if (status) throw new PluginGuiError('file-transfer-failed', `Could not read the plugin GUI (${status}).`);
    throw new PluginGuiError('file-transfer-failed', 'Could not read the plugin GUI from the server.');
  } finally {
    if (deadline !== undefined) clearTimeout(deadline);
    pluginGuiDiagnostics.observe('packageRetrievalMs', nowMs() - started);
  }
}

function releaseWaiter(client: ScopedOpencodeClient, id: string, entry: InflightRead) {
  entry.waiters = Math.max(0, entry.waiters - 1);
  const reads = inflightFor(client);
  if (entry.waiters === 0 && !entry.finished && reads.get(id) === entry) {
    reads.delete(id);
    pluginGuiDiagnostics.increment('packageRequestsAborted');
    entry.controller.abort();
  }
}

function waitForRead(client: ScopedOpencodeClient, id: string, entry: InflightRead, signal?: AbortSignal) {
  if (!signal) {
    return entry.promise.finally(() => {
      releaseWaiter(client, id, entry);
    });
  }
  if (signal.aborted) {
    releaseWaiter(client, id, entry);
    return Promise.reject(abortError(signal));
  }
  return new Promise<PluginGuiBundle>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      signal.removeEventListener('abort', onAbort);
      releaseWaiter(client, id, entry);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(abortError(signal));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    entry.promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      },
    );
  });
}

/** Reads and validates one Psychoscript GUI package through the scoped SDK client. */
export function readPluginGui(
  client: ScopedOpencodeClient,
  id: string,
  signal?: AbortSignal,
  options: PluginGuiReadOptions = {},
): Promise<PluginGuiBundle> {
  const cache = cacheFor(client);
  if (options.preferCache) {
    const cached = readCached(cache, id);
    if (cached) {
      pluginGuiDiagnostics.increment('packageCacheHits');
      return Promise.resolve({ ...cached.bundle, cached: true });
    }
  }

  const reads = inflightFor(client);
  let entry = reads.get(id);
  if (!entry) {
    const controller = new AbortController();
    const created = { controller, waiters: 0, finished: false } as InflightRead;
    created.promise = performRead(client, id, controller, cache, options).finally(() => {
      created.finished = true;
      if (reads.get(id) === created) reads.delete(id);
    });
    // A cancelled request has no waiter left to observe its rejection.
    void created.promise.catch(() => undefined);
    reads.set(id, created);
    entry = created;
  } else {
    pluginGuiDiagnostics.increment('packageInflightJoined');
  }
  entry.waiters += 1;
  return waitForRead(client, id, entry, signal);
}

/** Drops cached packages for a client, used by tests and explicit scope invalidation. */
export function clearPluginGuiPackageCache(client: ScopedOpencodeClient) {
  packageCache.delete(client);
  const reads = inflightReads.get(client);
  if (reads) {
    for (const entry of reads.values()) {
      entry.controller.abort();
      entry.finished = true;
    }
    inflightReads.delete(client);
  }
}
