import { pluginDisplayName } from '@/shared/protocol/opencode/extensions/jsonc';
import type { RawPluginInfo, RawPluginSource } from '@/shared/protocol/opencode/extensions/types';
import type { PluginGuiHostEvent } from '@/features/extensions/model/plugin-gui-host';

/** The Psychoscript GUI contract implemented by this host. */
export const PSYCHOSCRIPT_GUI_CONTRACT = { major: 1, minor: 22 } as const;

export type PluginGuiDiagnosticCode =
  | 'legacy-gui-unsupported'
  | 'invalid-descriptor'
  | 'manifest-missing'
  | 'manifest-invalid'
  | 'file-transfer-failed'
  | 'unsupported-contract'
  | 'unsupported-platform'
  | 'unsupported-capability'
  | 'unsupported-component'
  | 'runtime-initialization-failed'
  | 'plugin-execution-failed'
  | 'rpc-connection-failed';

/** The exact runtime step that failed, in initialization order. */
export type PluginGuiInitializationStage =
  | 'package-retrieval'
  | 'manifest-validation'
  | 'module-transformation'
  | 'sandbox-bootstrap'
  | 'runtime-initialization'
  | 'application-half-initialization'
  | 'window-half-initialization'
  | 'panel-registration'
  | 'first-render'
  | 'host-service-invocation';

export type PluginGuiMissingImport = {
  importingModule: string;
  requestedPath: string;
  pluginRevision?: string;
  extensionExcluded: boolean;
};

export type PluginGuiDiagnostic = {
  pluginId: string;
  revision?: string;
  half?: 'app' | 'window';
  stage: PluginGuiInitializationStage;
  name?: string;
  message: string;
  stack?: string;
  appVersion?: string;
  missingImport?: PluginGuiMissingImport;
};

export class PluginGuiError extends Error {
  constructor(
    readonly code: PluginGuiDiagnosticCode,
    message: string,
    readonly diagnostic?: PluginGuiDiagnostic,
  ) {
    super(message);
    this.name = 'PluginGuiError';
  }
}

const STAGES: readonly PluginGuiInitializationStage[] = [
  'package-retrieval', 'manifest-validation', 'module-transformation', 'sandbox-bootstrap',
  'runtime-initialization', 'application-half-initialization', 'window-half-initialization',
  'panel-registration', 'first-render', 'host-service-invocation',
];

export function pluginGuiStage(value: unknown, fallback: PluginGuiInitializationStage = 'sandbox-bootstrap'): PluginGuiInitializationStage {
  return STAGES.find((stage) => stage === value) ?? fallback;
}

/** Removes credentials and trims unbounded plugin-controlled text from diagnostics. */
export function sanitizePluginDiagnostic(diagnostic: PluginGuiDiagnostic): PluginGuiDiagnostic {
  const clean = (value: string | undefined, limit: number) => value
    ?.replace(/(https?:\/\/)[^@\s/]+@/gi, '$1[redacted]@')
    .replace(/\b(bearer|authorization|password|secret|token|pairing)[=:\s]+[^\s,;]+/gi, '$1=[redacted]')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .slice(0, limit);
  const missing = diagnostic.missingImport
    ? {
        importingModule: clean(diagnostic.missingImport.importingModule, 512) ?? 'plugin',
        requestedPath: clean(diagnostic.missingImport.requestedPath, 512) ?? '',
        ...(diagnostic.missingImport.pluginRevision ? { pluginRevision: clean(diagnostic.missingImport.pluginRevision, 120) } : {}),
        extensionExcluded: diagnostic.missingImport.extensionExcluded,
      }
    : undefined;
  return {
    ...diagnostic,
    pluginId: clean(diagnostic.pluginId, 120) ?? 'plugin',
    revision: clean(diagnostic.revision, 120),
    name: clean(diagnostic.name, 120),
    message: clean(diagnostic.message, 1000) ?? 'The plugin failed.',
    stack: clean(diagnostic.stack, 4000),
    appVersion: clean(diagnostic.appVersion, 60),
    ...(missing ? { missingImport: missing } : {}),
  };
}

/** One-line, user-readable diagnostic including the failing stage and half. */
export function formatPluginDiagnostic(diagnostic: PluginGuiDiagnostic): string {
  const value = sanitizePluginDiagnostic(diagnostic);
  const location = [value.half ? `${value.half} half` : undefined, value.stage, value.revision ? `revision ${value.revision.slice(0, 12)}` : undefined, value.appVersion ? `app ${value.appVersion}` : undefined]
    .filter(Boolean)
    .join(', ');
  return `${value.pluginId}${location ? ` (${location})` : ''}: ${value.name ? `${value.name}: ` : ''}${value.message}`;
}

export type PluginGuiInfo = {
  id: string;
  label: string;
  version?: string;
  source: RawPluginSource;
};

export type PluginGuiFile = {
  path: string;
  content: string;
};

export type PluginGuiStoreDeclaration = {
  name: string;
};

export type PluginGuiManifest = {
  id: string;
  name: string;
  version: string;
  contract: string;
  entry: string;
  app?: string;
  description?: string;
  capabilities: string[];
  os: string[];
  channels: string[];
  stores: PluginGuiStoreDeclaration[];
};

/** A Psychoscript package transferred by the server and validated for the mobile host. */
export type PluginGuiBundle = {
  pluginId: string;
  revision: string;
  options: Record<string, unknown>;
  manifest: PluginGuiManifest;
  files: PluginGuiFile[];
  /** Set only on a cache-first read; never sent to the sandbox. */
  cached?: boolean;
};

export type PluginGuiReadOptions = {
  /** Return a validated in-memory package immediately when available. */
  preferCache?: boolean;
  /** Abort an in-flight retrieval after this many milliseconds. */
  deadlineMs?: number;
};

type PluginGuiRpcRequest = {
  rpcID: string;
  method: string;
  input?: unknown;
  directory?: string;
};

export type PluginGuiApi = {
  plugins: PluginGuiInfo[];
  selectedPluginId?: string;
  loading?: boolean;
  error?: string;
  retry: () => Promise<void>;
  selectPlugin(id: string): void;
  load(): Promise<void>;
  read(id: string, signal?: AbortSignal, options?: PluginGuiReadOptions): Promise<PluginGuiBundle>;
  rpc(request: PluginGuiRpcRequest): Promise<unknown>;
  sessionGet(request: { sessionID: string }): Promise<unknown>;
};

type PluginGuiSession = {
  id: string;
  directory: string;
  title?: string;
};

export type PluginGuiServer = {
  id: string;
  name: string;
  url: string;
  builtin: boolean;
};

export type PluginGuiTheme = {
  mode: 'light' | 'dark';
  background: string;
  foreground: string;
  border: string;
  tint: string;
  surface: string;
};

export type PluginGuiPanel = {
  id: string;
  title: string;
};

export type PluginGuiHostProps = {
  bundle: PluginGuiBundle;
  instanceId?: string;
  hostState?: unknown;
  pluginId: string;
  label: string;
  session: PluginGuiSession;
  server: PluginGuiServer;
  theme: PluginGuiTheme;
  locale: string;
  appVersion: string;
  panelId?: string;
  onStage?: (stage: PluginGuiInitializationStage) => void;
  onPanels: (panels: PluginGuiPanel[]) => Promise<void>;
  onError: (error: PluginGuiError) => Promise<void>;
  onEmpty: () => Promise<void>;
  onClose: () => Promise<void>;
  onOpenSession: (sessionID: string) => Promise<void>;
  onOpenExternal: (url: string) => Promise<void>;
  onRpc: (request: PluginGuiRpcRequest) => Promise<unknown>;
  onSessionGet: (request: { sessionID: string }) => Promise<unknown>;
  onHostCall?: (request: { instanceId: string; kind: string; payload: unknown }) => Promise<unknown>;
  hostEvents?: readonly PluginGuiHostEvent[];
  onRendered?: () => void;
};

/**
 * A bundle message may use either `{name}` or `{{name}}` placeholders. Both
 * forms are used by published GUI plugins, so the host formats both.
 */
export function formatPluginMessage(
  message: string,
  params?: Record<string, string | number | boolean>,
): string {
  let value = message;
  for (const [name, replacement] of Object.entries(params ?? {})) {
    const text = String(replacement);
    value = value.replaceAll(`{{${name}}}`, () => text).replaceAll(`{${name}}`, () => text);
  }
  return value;
}

/** Psychoscript RPC ids are namespaced by the manifest id. */
export function pluginRpcAllowed(manifestId: string, rpcID: string): boolean {
  return rpcID === manifestId || rpcID.startsWith(`${manifestId}.`);
}

/** The remembered GUI plugin when it is still available, otherwise the first one. */
export function activePluginGui(plugins: PluginGuiInfo[], preferredId?: string): PluginGuiInfo | undefined {
  return plugins.find((plugin) => plugin.id === preferredId) ?? plugins[0];
}

/** A plugin whose GUI can be attempted on this host. */
export function isPluginGui(plugin: RawPluginInfo): plugin is RawPluginInfo & { id: string } {
  return Boolean(
    plugin.id &&
      plugin.features?.gui &&
      plugin.state.status === 'active' &&
      plugin.source.type !== 'builtin',
  );
}

export function pluginGuiLabel(plugin: RawPluginInfo): string {
  if (plugin.source.type === 'local') return plugin.source.path;
  const name = plugin.id ?? (plugin.source.type === 'package' ? plugin.source.target : undefined);
  return name ? pluginDisplayName(name) : 'OpenCode plugin';
}
