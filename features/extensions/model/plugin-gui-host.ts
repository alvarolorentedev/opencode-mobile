import type { PluginGuiServer } from '@/features/extensions/model/plugin-gui';

export type PluginGuiHalf = 'app' | 'window';

export type PluginGuiMessage = {
  type: string;
  panels?: unknown;
  panelId?: unknown;
  title?: unknown;
  tree?: unknown;
  code?: unknown;
  message?: unknown;
  id?: unknown;
  kind?: unknown;
  payload?: unknown;
  subscriptionId?: unknown;
  event?: unknown;
  callback?: unknown;
  reason?: unknown;
  active?: unknown;
};

export type PluginGuiHostRequest = {
  instanceId: string;
  pluginId: string;
  half: PluginGuiHalf;
  kind: string;
  payload: unknown;
};

export type PluginGuiHostEvent =
  | {
    seq: number;
    instanceId: string;
    subscriptionId: string;
    event: unknown;
  }
  | {
    seq: number;
    instanceId: string;
    callback: { handler: number; args: unknown[] };
  };

export type PluginGuiHostScope = {
  instanceId: string;
  pluginId: string;
  half: PluginGuiHalf;
  capabilities: readonly string[];
  connectionId: string;
  connectionScope: string;
  serverKey: string;
  directory?: string;
  session?: { id: string; directory: string; title?: string };
  locale: string;
};

export type PluginGuiServerView = PluginGuiServer & {
  key: string;
  state: 'stopped' | 'starting' | 'auth' | 'ready' | 'failed' | 'incompatible';
  isLocal: boolean;
  current: boolean;
  version?: string;
};

export type PluginGuiSessionView = {
  id: string;
  serverId: string;
  directory: string;
  title: string;
  parentId?: string;
  projectId?: string;
  agent?: string;
  busy: boolean;
  status?: string;
  version: number;
  updated: number;
  created?: number;
};

export type PluginGuiRoute = {
  kind: 'home' | 'draft' | 'session' | 'automations' | 'settings' | string;
  server?: string;
  sessionId?: string;
  directory?: string;
  settingsPage?: string;
};

export type PluginGuiHostState = {
  servers: PluginGuiServerView[];
  current: string | null;
  sessions: PluginGuiSessionView[];
  routed: PluginGuiSessionView | null;
  route: PluginGuiRoute;
  connected: boolean;
  visible: boolean;
  locale: string;
};

export type PluginGuiAppInstanceConfig = {
  instanceId: string;
  pluginId: string;
  revision: string;
  contract: string;
  capabilities: string[];
  entry: string;
  app: string;
  options: Record<string, unknown>;
  files: import('@/features/extensions/model/plugin-gui').PluginGuiFile[];
  locale: string;
  appVersion: string;
  platform: 'linux' | 'macos' | 'web';
  state?: PluginGuiHostState;
};

export type PluginGuiHostHandle = {
  call(kind: string, payload: unknown): Promise<unknown>;
  subscribe(subscriptionId: string, topic: string, params: unknown): Promise<void>;
  unsubscribe(subscriptionId: string): Promise<void>;
  dispose(): void;
};

export type PluginGuiToastAction = {
  label: string;
  run?: { __handler: number };
  revealPath?: string;
  openUrl?: string;
  variant?: 'primary' | 'secondary';
};

export type PluginGuiToastSpec = {
  title: string;
  description?: string;
  variant?: 'default' | 'success' | 'error';
  icon?: string;
  duration?: number;
  persistent?: boolean;
  actions?: PluginGuiToastAction[];
};

export type PluginGuiNotificationSpec = {
  id?: string;
  title: string;
  body?: string;
  sessionId?: string;
  server?: string;
  variant?: 'default' | 'error';
  sound?: boolean;
  onClick?: { __handler: number };
};

export type PluginGuiDialogConfirm = {
  kind: 'confirm';
  title: string;
  body?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
};

export type PluginGuiDialogAlert = {
  kind: 'alert';
  title: string;
  body?: string;
  okLabel?: string;
};

export type PluginGuiDialogPrompt = {
  kind: 'prompt';
  title: string;
  body?: string;
  initial?: string;
  placeholder?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  secret?: boolean;
};

export type PluginGuiDialogSelect = {
  kind: 'select';
  title: string;
  body?: string;
  options: { value: string; label: string; description?: string; group?: string }[];
  value?: string;
  placeholder?: string;
};

export type PluginGuiDialogSpec =
  | PluginGuiDialogConfirm
  | PluginGuiDialogAlert
  | PluginGuiDialogPrompt
  | PluginGuiDialogSelect;
