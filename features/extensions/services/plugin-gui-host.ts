import { Linking } from 'react-native';

import type { PluginGuiHostScope, PluginGuiHostState, PluginGuiToastSpec } from '@/features/extensions/model/plugin-gui-host';
import { nowMs, pluginGuiDiagnostics } from '@/features/extensions/model/plugin-gui-diagnostics';
import { pluginGuiUi, type PluginGuiToast } from '@/features/extensions/services/plugin-gui-ui';
import { pluginGuiServerPair, pluginGuiServerRequest, pluginGuiServerRpc, resolvePluginGuiServerTarget } from '@/features/extensions/services/plugin-gui-server';
import type { AppCore } from '@/runtime/core';
import { getConnectionScope } from '@/shared/contracts/connection-scope';
import * as Clipboard from '@/shared/platform/clipboard';
import type { OpencodeEvent } from '@/shared/protocol/opencode/events';

export type PluginGuiHostRuntimeDeps = {
  core: AppCore;
  scope: PluginGuiHostScope;
  getState: () => PluginGuiHostState;
  emitEvent: (subscriptionId: string, event: unknown) => void;
  emitCallback: (handler: number, args: unknown[]) => void;
  openPanel?: (target: { pluginId: string; panelId: string; connectionId: string; directory?: string; sessionId?: string }) => void;
  closePanel?: () => void;
  openSettings?: (pageId?: string) => void;
  openDraft?: (directory: string, prompt?: string) => void;
  focusChat?: () => void;
};

function eventPayload(event: OpencodeEvent) {
  if (event.type === 'compatibility') {
    const payload = event.payload as { type: string; properties?: unknown };
    return { type: payload.type, data: payload.properties ?? payload, directory: event.location?.directory };
  }
  return {
    type: event.type,
    data: 'data' in event ? event.data : undefined,
    directory: event.location?.directory,
  };
}

function stringField(value: unknown, fallback = '') {
  return typeof value === 'string' ? value : fallback;
}

export function createPluginGuiHostRuntime(deps: PluginGuiHostRuntimeDeps) {
  const { core, scope } = deps;
  const subscriptions = new Map<string, () => void>();
  const ownedToasts = new Set<string>();
  const state = () => deps.getState();

  function findSession(sessionId: string, serverKey?: string) {
    const sessions = state().sessions;
    if (serverKey) {
      const key = serverKey === 'local' ? scope.serverKey : serverKey;
      return sessions.find((session) => session.id === sessionId && session.serverId === key);
    }
    return sessions.find((session) => session.id === sessionId);
  }

  function openToastActions(spec: Record<string, unknown>) {
    const actions = Array.isArray(spec.actions) ? spec.actions : [];
    return actions.slice(0, 4).flatMap((raw): PluginGuiToast['actions'] => {
      if (!raw || typeof raw !== 'object') return [];
      const action = raw as Record<string, unknown>;
      const label = stringField(action.label).trim().slice(0, 80);
      if (!label) return [];
      const run = action.run && typeof action.run === 'object' ? (action.run as { __handler?: unknown }).__handler : undefined;
      return [{
        label,
        ...(action.variant === 'secondary' ? { variant: 'secondary' as const } : {}),
        onPress: () => {
          if (typeof run === 'number') deps.emitCallback(run, []);
          else if (typeof action.openUrl === 'string' && /^(https?|mailto):/i.test(action.openUrl)) {
            void Linking.openURL(action.openUrl).catch(() => undefined);
          } else if (typeof action.revealPath === 'string') {
            void Clipboard.setStringAsync(action.revealPath).catch(() => undefined);
          }
        },
      }];
    });
  }

  function showToast(payload: Record<string, unknown>, update: boolean) {
    const id = stringField(payload.id);
    const spec = payload.spec;
    if (!id || !spec || typeof spec !== 'object' || typeof (spec as Record<string, unknown>).title !== 'string') return null;
    const record = spec as Record<string, unknown>;
    const variant: PluginGuiToastSpec['variant'] = record.variant === 'success' || record.variant === 'error' || record.variant === 'default' ? record.variant : undefined;
    const normalized: PluginGuiToastSpec = {
      title: stringField(record.title).slice(0, 160),
      ...(typeof record.description === 'string' ? { description: record.description.slice(0, 600) } : {}),
      ...(variant ? { variant } : {}),
      ...(typeof record.duration === 'number' && Number.isFinite(record.duration) ? { duration: record.duration } : {}),
      ...(record.persistent === true ? { persistent: true } : {}),
    };
    ownedToasts.add(id);
    if (update) pluginGuiUi.updateToast(id, normalized, openToastActions(record));
    else pluginGuiUi.showToast(id, normalized, openToastActions(record));
    return null;
  }

  async function openSession(serverKey: string, sessionId: string, directory?: string) {
    const key = serverKey === 'local' ? scope.serverKey : serverKey;
    if (scope.half === 'app' && key !== scope.connectionId) throw new Error('This session belongs to another server.');
    const record = core.store.getState().registry.connections.find((entry) => entry.id === key);
    if (!record || !record.enabled) throw new Error('The server is not connected.');
    const session = findSession(sessionId, key);
    const path = directory || session?.directory || scope.directory || '';
    await core.commands.connection.openSessionInProject(path, sessionId, getConnectionScope(record.settings));
    deps.focusChat?.();
    return null;
  }

  function subscribe(subscriptionId: string, payload: Record<string, unknown>) {
    subscriptions.get(subscriptionId)?.();
    subscriptions.delete(subscriptionId);
    const topic = stringField(payload.topic);
    if (topic !== 'server-event') {
      subscriptions.set(subscriptionId, () => undefined);
      return;
    }
    const params = payload.params && typeof payload.params === 'object' ? payload.params as Record<string, unknown> : {};
    const prefix = stringField(params.prefix);
    const options = params.options && typeof params.options === 'object' ? params.options as Record<string, unknown> : {};
    const requested = options.server;
    const all = options.allServers === true || requested === '*';
    const records = core.store.getState().registry.connections.filter((entry) => entry.enabled);
    let targets: string[];
    if (scope.half === 'app') {
      if (typeof requested === 'string' && requested !== '*' && requested !== 'local' && requested !== scope.connectionId) {
        throw new Error('An application half can only observe its own server.');
      }
      targets = [scope.connectionId];
    } else if (all) {
      targets = records.map((entry) => entry.id);
    } else {
      const requestedKey = typeof requested === 'string' && requested.trim() ? requested.trim() : (state().current ?? scope.serverKey);
      targets = [requestedKey === 'local' ? (state().current ?? scope.serverKey) : requestedKey];
    }
    const stops: (() => void)[] = [];
    for (const connectionId of targets) {
      const entry = records.find((record) => record.id === connectionId);
      if (!entry) {
        if (targets.length === 1 && scope.half !== 'app') throw new Error('The server is not connected.');
        continue;
      }
      const manager = core.connections.get(connectionId);
      if (!manager) continue;
      const stop = manager.events.observe((event) => {
        const normalized = eventPayload(event);
        if (!normalized.type.startsWith(prefix)) return;
        const serverId = connectionId;
        deps.emitEvent(subscriptionId, {
          type: normalized.type,
          data: normalized.data,
          serverId,
          server: serverId,
          ...(normalized.directory ? { directory: normalized.directory } : {}),
        });
      });
      if (typeof stop === 'function') stops.push(stop);
    }
    subscriptions.set(subscriptionId, () => { for (const stop of stops) stop(); });
  }

  function unsubscribe(subscriptionId: string) {
    subscriptions.get(subscriptionId)?.();
    subscriptions.delete(subscriptionId);
  }

  async function handleCall(kind: string, rawPayload: unknown): Promise<unknown> {
    const payload = rawPayload && typeof rawPayload === 'object' ? rawPayload as Record<string, unknown> : {};
    if (kind === 'subscribe') {
      const subscriptionId = stringField(payload.subscriptionId);
      if (!subscriptionId) throw new Error('A host subscription requires an id.');
      subscribe(subscriptionId, payload);
      return null;
    }
    if (kind === 'unsubscribe') {
      unsubscribe(stringField(payload.subscriptionId));
      return null;
    }
    if (kind === 'server-request') {
      if (typeof payload.method === 'string' && !/^(GET|HEAD)$/i.test(payload.method) && !scope.capabilities.includes('server-write')) {
        throw new Error('This plugin did not declare the server-write capability.');
      }
      return pluginGuiServerRequest(core, scope, state(), payload);
    }
    if (kind === 'server-rpc') {
      if (!scope.capabilities.includes('server-rpc') && !scope.capabilities.includes('server-write')) {
        throw new Error('This plugin did not declare the server-rpc capability.');
      }
      const started = nowMs();
      pluginGuiDiagnostics.increment('rpcRequests');
      try {
        return await pluginGuiServerRpc(core, scope, state(), payload);
      } finally {
        pluginGuiDiagnostics.observe('rpcMs', nowMs() - started);
      }
    }
    if (kind === 'server-pair') {
      if (!scope.capabilities.includes('server-write')) throw new Error('This plugin did not declare the server-write capability.');
      return pluginGuiServerPair(core, scope, state(), payload);
    }
    if (kind === 'servers-connect') {
      if (!scope.capabilities.includes('servers')) throw new Error('This plugin did not declare the servers capability.');
      const key = stringField(payload.key);
      if (scope.half === 'app' && key !== scope.connectionId) throw new Error('An application half can only connect its own server.');
      const entry = core.store.getState().registry.connections.find((record) => record.id === key && record.enabled);
      if (!entry) throw new Error('The server is not available.');
      if (core.connections.getLifecycle(key)?.connection.status !== 'connected') {
        await core.commands.connection.connect(key);
      }
      return null;
    }
    if (kind === 'sessions-set-owner') {
      const sessionId = stringField(payload.sessionId);
      if (!sessionId) throw new Error('Session ownership requires a session id.');
      const found = findSession(sessionId);
      const connectionId = found?.serverId ?? scope.connectionId;
      if (scope.half === 'app' && connectionId !== scope.connectionId) throw new Error('This session belongs to another server.');
      const rawSpec = payload.spec;
      const spec = rawSpec === null || rawSpec === undefined ? null : rawSpec && typeof rawSpec === 'object' ? rawSpec as Record<string, unknown> : null;
      if (rawSpec !== null && rawSpec !== undefined && !spec) throw new Error('Invalid session ownership specification.');
      core.store.getState().setPluginSessionOwner(connectionId, sessionId, scope.pluginId, spec ? {
        ...(typeof spec.badge === 'string' ? { badge: spec.badge } : {}),
        ...(spec.hideFromList === true ? { hideFromList: true } : {}),
        ...(typeof spec.icon === 'string' ? { icon: spec.icon } : {}),
      } : null);
      return null;
    }
    if (kind === 'toast-show') return showToast(payload, false);
    if (kind === 'toast-update') return showToast(payload, true);
    if (kind === 'toast-dismiss') {
      const id = stringField(payload.id);
      ownedToasts.delete(id);
      pluginGuiUi.dismissToast(id);
      return null;
    }
    if (kind === 'dialog') {
      if (typeof payload.title !== 'string' || !payload.title.trim()) throw new Error('A dialog requires a title.');
      const type = payload.kind;
      if (type === 'confirm') {
        return pluginGuiUi.requestDialog({
          kind: 'confirm',
          title: stringField(payload.title).slice(0, 200),
          ...(typeof payload.body === 'string' ? { body: payload.body.slice(0, 4000) } : {}),
          ...(typeof payload.confirmLabel === 'string' ? { confirmLabel: payload.confirmLabel.slice(0, 80) } : {}),
          ...(typeof payload.cancelLabel === 'string' ? { cancelLabel: payload.cancelLabel.slice(0, 80) } : {}),
          ...(payload.destructive === true ? { destructive: true } : {}),
        }, scope.instanceId);
      }
      if (type === 'alert') {
        return pluginGuiUi.requestDialog({
          kind: 'alert',
          title: stringField(payload.title).slice(0, 200),
          ...(typeof payload.body === 'string' ? { body: payload.body.slice(0, 4000) } : {}),
          ...(typeof payload.okLabel === 'string' ? { okLabel: payload.okLabel.slice(0, 80) } : {}),
        }, scope.instanceId);
      }
      if (type === 'prompt') {
        return pluginGuiUi.requestDialog({
          kind: 'prompt',
          title: stringField(payload.title).slice(0, 200),
          ...(typeof payload.body === 'string' ? { body: payload.body.slice(0, 4000) } : {}),
          ...(typeof payload.initial === 'string' ? { initial: payload.initial.slice(0, 4000) } : {}),
          ...(typeof payload.placeholder === 'string' ? { placeholder: payload.placeholder.slice(0, 200) } : {}),
          ...(typeof payload.confirmLabel === 'string' ? { confirmLabel: payload.confirmLabel.slice(0, 80) } : {}),
          ...(typeof payload.cancelLabel === 'string' ? { cancelLabel: payload.cancelLabel.slice(0, 80) } : {}),
          ...(payload.secret === true ? { secret: true } : {}),
        }, scope.instanceId);
      }
      if (type === 'select') {
        const options = Array.isArray(payload.options) ? payload.options.slice(0, 200).flatMap((raw) => {
          if (!raw || typeof raw !== 'object') return [];
          const option = raw as Record<string, unknown>;
          if (typeof option.value !== 'string' || typeof option.label !== 'string') return [];
          return [{
            value: option.value.slice(0, 400),
            label: option.label.slice(0, 200),
            ...(typeof option.description === 'string' ? { description: option.description.slice(0, 400) } : {}),
            ...(typeof option.group === 'string' ? { group: option.group.slice(0, 120) } : {}),
          }];
        }) : [];
        return pluginGuiUi.requestDialog({
          kind: 'select',
          title: stringField(payload.title).slice(0, 200),
          ...(typeof payload.body === 'string' ? { body: payload.body.slice(0, 4000) } : {}),
          options,
          ...(typeof payload.value === 'string' ? { value: payload.value } : {}),
          ...(typeof payload.placeholder === 'string' ? { placeholder: payload.placeholder.slice(0, 200) } : {}),
        }, scope.instanceId);
      }
      throw new Error('Unsupported plugin dialog type.');
    }
    if (kind === 'notification-notify') {
      const title = stringField(payload.title).trim().slice(0, 120);
      if (!title) throw new Error('A notification requires a title.');
      const body = stringField(payload.body).trim().slice(0, 400);
      const target = resolvePluginGuiServerTarget(core, scope, state(), payload.server);
      const connectionId = target.connectionId;
      const record = core.store.getState().registry.connections.find((entry) => entry.id === connectionId);
      const connectionScope = record ? getConnectionScope(record.settings) : scope.connectionScope;
      const sessionId = typeof payload.sessionId === 'string' && payload.sessionId.trim() ? payload.sessionId.trim() : undefined;
      const session = sessionId ? findSession(sessionId, connectionId) : undefined;
      const callback = payload.onClick && typeof payload.onClick === 'object' ? (payload.onClick as { __handler?: unknown }).__handler : undefined;
      const { notifyPlugin } = await import('@/features/notifications/runtime');
      return notifyPlugin({
        connectionScope,
        pluginId: scope.pluginId,
        ...(typeof payload.id === 'string' && payload.id.trim() ? { id: payload.id.trim().slice(0, 160) } : {}),
        title,
        ...(body ? { body } : {}),
        ...(sessionId ? { sessionId } : {}),
        ...(session?.directory ?? scope.directory ? { projectPath: session?.directory ?? scope.directory } : {}),
        variant: payload.variant === 'error' ? 'error' : 'default',
        ...(typeof payload.sound === 'boolean' ? { sound: payload.sound } : {}),
        sessions: state().sessions,
        policies: core.store.getState().shell.sessionNotificationPolicies,
        ...(typeof callback === 'number' ? { onClick: () => deps.emitCallback(callback, []) } : {}),
      });
    }
    if (kind === 'system-open-external') {
      const url = stringField(payload.url);
      if (!/^(https?|mailto):/i.test(url) || url.length > 4096) throw new Error('Unsupported external URL.');
      void Linking.openURL(url).catch(() => undefined);
      return null;
    }
    if (kind === 'system-copy-text') {
      const text = stringField(payload.text);
      if (text.length > 1024 * 1024) throw new Error('Clipboard text is too large.');
      await Clipboard.setStringAsync(text);
      return null;
    }
    if (kind === 'system-clipboard-text') {
      if (!scope.capabilities.includes('clipboard-read')) throw new Error('This plugin did not declare the clipboard-read capability.');
      const text = await Clipboard.getStringAsync();
      return text ? text.slice(0, 4 * 1024 * 1024) : null;
    }
    if (kind === 'console-write') {
      const level = payload.level === 'error' ? 'error' : payload.level === 'warn' ? 'warn' : 'info';
      const message = stringField(payload.message).slice(0, 4000);
      const line = `[plugin:${scope.pluginId}] ${message}`;
      if (level === 'error') console.error(line);
      else if (level === 'warn') console.warn(line);
      else console.log(line);
      return null;
    }
    if (kind === 'contribution') {
      const contribution = stringField(payload.kind, 'contribution');
      console.warn(`[plugin:${scope.pluginId}] ${contribution} is not supported by the mobile host.`);
      return null;
    }
    if (kind === 'layout-open-panel') {
      const rawPanel = stringField(payload.panelId);
      if (!rawPanel) throw new Error('A panel id is required.');
      const separator = rawPanel.indexOf(':');
      const pluginId = separator > 0 ? rawPanel.slice(0, separator) : scope.pluginId;
      const panelId = separator > 0 ? rawPanel.slice(separator + 1) : rawPanel;
      const options = payload.options && typeof payload.options === 'object' ? payload.options as Record<string, unknown> : {};
      const sessionId = typeof options.sessionId === 'string' && options.sessionId ? options.sessionId : undefined;
      const session = sessionId ? findSession(sessionId) : undefined;
      let connectionId = session?.serverId ?? scope.connectionId;
      if (scope.half === 'app' && connectionId !== scope.connectionId) connectionId = scope.connectionId;
      const directory = typeof options.directory === 'string' && options.directory
        ? options.directory : session?.directory ?? scope.directory;
      if (!deps.openPanel) throw new Error('Opening plugin panels is unavailable.');
      deps.openPanel({ pluginId, panelId, connectionId, ...(directory ? { directory } : {}), ...(sessionId ? { sessionId } : {}) });
      return null;
    }
    if (kind === 'layout-close-panel') {
      deps.closePanel?.();
      return null;
    }
    if (kind === 'layout-open-settings') {
      if (!deps.openSettings) throw new Error('Opening settings is unavailable.');
      deps.openSettings(typeof payload.pageId === 'string' ? payload.pageId : undefined);
      return null;
    }
    if (kind === 'layout-open-draft') {
      if (!deps.openDraft) throw new Error('Opening drafts is unavailable on this host.');
      const directory = stringField(payload.directory);
      deps.openDraft(directory, typeof payload.prompt === 'string' ? payload.prompt : undefined);
      return null;
    }
    if (kind === 'tabs-open') {
      const sessionId = stringField(payload.sessionId);
      if (!sessionId) throw new Error('Opening a draft tab is unavailable on this host.');
      const serverKey = stringField(payload.server) || scope.serverKey;
      return openSession(serverKey, sessionId, typeof payload.directory === 'string' ? payload.directory : undefined);
    }
    throw new Error(`The mobile host does not support plugin service request "${kind}".`);
  }

  return {
    handleCall,
    subscribe,
    unsubscribe,
    async dispose(reason: string = 'disable') {
      for (const cleanup of subscriptions.values()) cleanup();
      subscriptions.clear();
      for (const id of ownedToasts) pluginGuiUi.dismissToast(id);
      ownedToasts.clear();
      pluginGuiUi.cancelOwner(scope.instanceId);
      const { clearPluginNotificationCallbacks } = await import('@/features/notifications/runtime');
      clearPluginNotificationCallbacks(scope.connectionScope, scope.pluginId);
      core.store.getState().clearPluginSessionOwners(scope.connectionId, scope.pluginId);
      void reason;
    },
  };
}
