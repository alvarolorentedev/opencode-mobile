import { pluginDisplayName } from '@/shared/protocol/opencode/extensions/jsonc';
import type { RawPluginInfo, RawPluginSource } from '@/shared/protocol/opencode/extensions/types';

/** The GUI API profile this host implements. Plugins may declare a higher number and are then refused. */
export const MOBILE_GUI_API = 1;

export type PluginGuiInfo = {
  id: string;
  label: string;
  version?: string;
  source: RawPluginSource;
};

export type PluginGuiBundle = {
  code: string;
  revision: string;
  options: Record<string, unknown>;
};

export type PluginGuiRpcRequest = {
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

export type PluginGuiSession = {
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
  code: string;
  pluginId: string;
  label: string;
  options: Record<string, unknown>;
  session: PluginGuiSession;
  server: PluginGuiServer;
  theme: PluginGuiTheme;
  locale: string;
  appVersion: string;
  panelId?: string;
  onReady: (title: string) => Promise<void>;
  onPanels: (panels: PluginGuiPanel[]) => Promise<void>;
  onError: (message: string) => Promise<void>;
  onEmpty: () => Promise<void>;
  onClose: () => Promise<void>;
  onOpenSession: (sessionID: string) => Promise<void>;
  onOpenExternal: (url: string) => Promise<void>;
  onRpc: (request: PluginGuiRpcRequest) => Promise<unknown>;
  onSessionGet: (request: { sessionID: string }) => Promise<unknown>;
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

/**
 * A plugin may call an RPC whose id is built from its own words. The server
 * exposes the quota plugin as `@slkiser/opencode-quota.server` while its RPC
 * id is `slkiser.opencode-quota`, so contiguous substring matching rejected a
 * legitimate call. Words from the package source are included, but another
 * plugin's id still does not match.
 */
export function pluginRpcAllowed(pluginId: string, rpcID: string, source?: string): boolean {
  const words = (value: string) => value.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const allowed = new Set([...words(pluginId), ...words(source ?? '')]);
  const rpc = words(rpcID);
  return rpc.length > 0 && rpc.every((word) => allowed.has(word));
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
