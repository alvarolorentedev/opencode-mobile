import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import {
  PluginGuiError,
  type PluginGuiBundle,
  type PluginGuiFile,
} from '@/features/extensions/model/plugin-gui';
import {
  parsePluginGuiFiles,
  parsePluginGuiManifest,
} from '@/features/extensions/model/plugin-gui-package';

type CachedPackage = { revision: string; files: PluginGuiFile[] };

/** Scoped to the client object, so credentials/server/project switches cannot reuse files. */
const packageCache = new WeakMap<ScopedOpencodeClient, Map<string, CachedPackage>>();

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

/** Reads and validates one Psychoscript GUI package through the scoped SDK client. */
export async function readPluginGui(
  client: ScopedOpencodeClient,
  id: string,
  signal?: AbortSignal,
): Promise<PluginGuiBundle> {
  const cache = cacheFor(client);
  const cached = cache.get(id);
  try {
    const { data } = await client.api!.plugin.gui({
      id,
      include: 'files',
      ...(cached ? { revision: cached.revision } : {}),
      ...(client.__opencode.directory ? { location: { directory: client.__opencode.directory } } : {}),
    }, { signal });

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
    cache.set(id, { revision: raw.revision, files: parsedFiles });

    return {
      pluginId: id,
      revision: raw.revision,
      options: raw.options as Record<string, unknown>,
      manifest,
      files: parsedFiles,
    };
  } catch (error) {
    if (signal?.aborted) throw error;
    if (error instanceof PluginGuiError) throw error;
    const status = errorStatus(error);
    if (status) throw new PluginGuiError('file-transfer-failed', `Could not read the plugin GUI (${status}).`);
    throw new PluginGuiError('file-transfer-failed', 'Could not read the plugin GUI from the server.');
  }
}
