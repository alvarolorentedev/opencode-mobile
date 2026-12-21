import { parse } from 'smol-toml';
import {
  PluginGuiError,
  PSYCHOSCRIPT_GUI_CONTRACT,
  type PluginGuiFile,
  type PluginGuiManifest,
  type PluginGuiStoreDeclaration,
} from '@/features/extensions/model/plugin-gui';

export const MAX_GUI_FILES = 512;
export const MAX_GUI_FILE_BYTES = 2 * 1024 * 1024;
const MAX_GUI_TOTAL_BYTES = 16 * 1024 * 1024;

const MANIFEST_FILE = 'plugin.toml';
const SOURCE_EXTENSIONS = new Set(['.js', '.jsx', '.ts', '.tsx', '.cjs', '.mjs']);
const ASSET_EXTENSIONS = new Set(['.json', '.html', '.css', '.wgsl']);
const KNOWN_CAPABILITIES = new Set([
  'process',
  'network',
  'workspace-write',
  'terminal',
  'server-write',
  'servers',
  'secrets',
  'embeds',
  'windows',
  'microphone',
  'clipboard-read',
  'power',
  'server-rpc',
  'shaders',
]);
const KNOWN_OS = new Set(['windows', 'macos', 'linux', 'web']);
const KNOWN_CHANNELS = new Set(['local', 'dev', 'beta', 'prod']);
const ENTRY_PATTERN = /^[A-Za-z0-9_./-]+\.(js|jsx|ts|tsx|cjs|mjs)$/;

function fail(code: ConstructorParameters<typeof PluginGuiError>[0], message: string): never {
  throw new PluginGuiError(code, message);
}

function utf8Length(value: string): number {
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length) {
      const next = value.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}

/** Validates a server-supplied package path without ever resolving it as a local path. */
export function validatePluginGuiPath(path: string): void {
  if (
    !path ||
    path.length > 512 ||
    path.startsWith('/') ||
    path.includes('\\') ||
    path.includes('\0') ||
    /^[A-Za-z]:/.test(path)
  ) {
    fail('manifest-invalid', `The plugin package contains an invalid path: ${path || '(empty)'}.`);
  }
  const segments = path.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
    fail('manifest-invalid', `The plugin package contains an invalid path: ${path}.`);
  }
  const lower = path.toLowerCase();
  if (lower === MANIFEST_FILE) return;
  if (lower.startsWith('icons/') && lower.endsWith('.svg')) {
    if (segments.length > 5) {
      fail('manifest-invalid', `The plugin icon path is too deep: ${path}.`);
    }
    return;
  }
  const dot = lower.lastIndexOf('.');
  const extension = dot < 0 ? '' : lower.slice(dot);
  if (!SOURCE_EXTENSIONS.has(extension) && !ASSET_EXTENSIONS.has(extension)) {
    fail('manifest-invalid', `The plugin package contains an unsupported file: ${path}.`);
  }
}

export function parsePluginGuiFiles(files: unknown): PluginGuiFile[] {
  if (!Array.isArray(files)) fail('manifest-missing', 'The server did not include the plugin package files.');
  if (files.length > MAX_GUI_FILES) fail('file-transfer-failed', 'The plugin package exceeds the 512-file limit.');

  const seen = new Set<string>();
  let total = 0;
  return files.map((raw) => {
    if (!raw || typeof raw !== 'object') fail('file-transfer-failed', 'The plugin package contains an invalid file.');
    const { path, content } = raw as { path?: unknown; content?: unknown };
    if (typeof path !== 'string' || typeof content !== 'string') {
      fail('file-transfer-failed', 'The plugin package contains an invalid file.');
    }
    validatePluginGuiPath(path);
    if (seen.has(path)) fail('file-transfer-failed', `The plugin package contains duplicate path: ${path}.`);
    seen.add(path);
    const bytes = utf8Length(content);
    if (bytes > MAX_GUI_FILE_BYTES) {
      fail('file-transfer-failed', `The plugin file ${path} exceeds the 2 MiB limit.`);
    }
    total += bytes;
    if (total > MAX_GUI_TOTAL_BYTES) {
      fail('file-transfer-failed', 'The plugin package exceeds the 16 MiB limit.');
    }
    return { path, content };
  });
}

function stringArray(value: unknown, field: string, allowed?: Set<string>): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) {
    fail('manifest-invalid', `The plugin manifest field "${field}" must be a string array.`);
  }
  const values = value as string[];
  if (new Set(values).size !== values.length) {
    fail('manifest-invalid', `The plugin manifest field "${field}" contains duplicates.`);
  }
  if (allowed && values.some((entry) => !allowed.has(entry))) {
    fail('manifest-invalid', `The plugin manifest field "${field}" contains an unknown value.`);
  }
  return values;
}

function parseContract(value: unknown): string {
  if (typeof value !== 'string' || !/^\d+\.\d+$/.test(value)) {
    fail('manifest-invalid', 'The plugin manifest has an invalid contract version.');
  }
  const [major, minor] = value.split('.').map(Number);
  if (major !== PSYCHOSCRIPT_GUI_CONTRACT.major || minor > PSYCHOSCRIPT_GUI_CONTRACT.minor) {
    fail(
      'unsupported-contract',
      `This plugin requires GUI contract ${value}; this host supports ${PSYCHOSCRIPT_GUI_CONTRACT.major}.${PSYCHOSCRIPT_GUI_CONTRACT.minor}.`,
    );
  }
  return value;
}

/** Parses and validates `plugin.toml` plus the package entry model. */
export function parsePluginGuiManifest(files: PluginGuiFile[]): PluginGuiManifest {
  const manifestFile = files.find((file) => file.path.toLowerCase() === MANIFEST_FILE);
  if (!manifestFile) fail('manifest-missing', 'The plugin package does not contain plugin.toml.');

  let raw: Record<string, unknown>;
  try {
    const parsed = parse(manifestFile.content);
    raw = parsed as Record<string, unknown>;
  } catch {
    fail('manifest-invalid', 'The plugin manifest is not valid TOML.');
  }

  if (typeof raw.id !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(raw.id)) {
    fail('manifest-invalid', 'The plugin manifest has an invalid id.');
  }
  if (typeof raw.name !== 'string' || !raw.name.trim()) {
    fail('manifest-invalid', 'The plugin manifest is missing its name.');
  }
  if (typeof raw.version !== 'string' || !/^\d+\.\d+\.\d+([-+][0-9A-Za-z.-]+)?$/.test(raw.version)) {
    fail('manifest-invalid', 'The plugin manifest has an invalid version.');
  }
  const contract = parseContract(raw.contract);
  const entry = raw.entry ?? 'init.js';
  function validateEntry(value: unknown, field: 'entry' | 'app'): string {
    if (typeof value !== 'string') {
      fail('manifest-invalid', `The plugin manifest has an invalid ${field} module.`);
    }
    if (!ENTRY_PATTERN.test(value) || value.split('/').some((part) => part === '..' || part === '.')) {
      fail('manifest-invalid', `The plugin manifest has an invalid ${field} module.`);
    }
    if (!files.some((file) => file.path === value)) {
      fail('manifest-missing', `The plugin package does not contain its ${field} module: ${value}.`);
    }
    return value;
  }
  const validatedEntry = validateEntry(entry, 'entry');
  const app = raw.app === undefined ? undefined : validateEntry(raw.app, 'app');

  const os = stringArray(raw.os, 'os', KNOWN_OS);
  if (os.length > 0) {
    fail('unsupported-platform', 'This plugin declares desktop or web operating systems only.');
  }
  const capabilities = stringArray(raw.capabilities, 'capabilities', KNOWN_CAPABILITIES);
  const channels = stringArray(raw.channels, 'channels', KNOWN_CHANNELS);

  let stores: PluginGuiStoreDeclaration[] = [];
  if (raw.stores !== undefined) {
    if (!Array.isArray(raw.stores)) fail('manifest-invalid', 'The plugin manifest field "stores" must be an array.');
    stores = raw.stores.map((store) => {
      const name = store && typeof store === 'object' ? (store as { name?: unknown }).name : undefined;
      if (typeof name !== 'string' || !/^[a-z0-9_-]+$/i.test(name)) {
        fail('manifest-invalid', 'The plugin manifest contains an invalid store declaration.');
      }
      return { name };
    });
  }

  const description = typeof raw.description === 'string' ? raw.description : undefined;
  return {
    id: raw.id,
    name: raw.name,
    version: raw.version,
    contract,
    entry: validatedEntry,
    ...(app ? { app } : {}),
    ...(description ? { description } : {}),
    capabilities,
    os,
    channels,
    stores,
  };
}
