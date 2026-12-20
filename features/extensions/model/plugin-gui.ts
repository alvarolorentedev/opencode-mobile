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

export class PluginGuiError extends Error {
  constructor(
    readonly code: PluginGuiDiagnosticCode,
    message: string,
  ) {
    super(message);
    this.name = 'PluginGuiError';
  }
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
  read(id: string, signal?: AbortSignal): Promise<PluginGuiBundle>;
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
