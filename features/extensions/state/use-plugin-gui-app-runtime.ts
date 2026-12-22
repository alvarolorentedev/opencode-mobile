import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';
import { router, usePathname } from 'expo-router';
import { useQueries } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Constants from 'expo-constants';

import type { PluginGuiAppInstanceConfig, PluginGuiHostEvent, PluginGuiHostScope, PluginGuiHostState, PluginGuiRoute } from '@/features/extensions/model/plugin-gui-host';
import type { PluginGuiBundle } from '@/features/extensions/model/plugin-gui';
import { isPluginGui } from '@/features/extensions/model/plugin-gui';
import { readPluginGui } from '@/features/extensions/services/plugin-gui-service';
import { createPluginGuiHostRuntime } from '@/features/extensions/services/plugin-gui-host';
import { pluginGuiUi } from '@/features/extensions/services/plugin-gui-ui';
import { readPluginGuiHostState } from '@/features/extensions/services/plugin-gui-state';
import { pluginsOptions } from '@/features/extensions/services/queries/extensions';
import { useAppCore, useAppStore } from '@/runtime/core';
import { buildClient, type ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import { getConnectionScope } from '@/shared/contracts/connection-scope';
import type { QueryIdentity } from '@/shared/server-data/keys';

type BundleRecord = {
  connectionId: string;
  authRevision: number;
  connectionScope: string;
  identity: QueryIdentity;
  client: ScopedOpencodeClient;
  bundle: PluginGuiBundle;
};

function useVisibility() {
  const [visible, setVisible] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state: string) => setVisible(state === 'active'));
    return () => subscription.remove();
  }, []);
  return visible;
}

function routeAt(pathname: string, locale: string): PluginGuiRoute {
  void locale;
  if (pathname === '/settings') return { kind: 'settings' };
  const match = pathname.match(/^\/session\/([^/]+)/);
  if (match) return { kind: 'session', sessionId: decodeURIComponent(match[1]) };
  return { kind: 'home' };
}

export function usePluginGuiAppRuntime() {
  const core = useAppCore();
  const pathname = usePathname();
  const { i18n } = useTranslation();
  const visible = useVisibility();
  const locale = i18n.language || 'en';
  const connections = useAppStore((state) => state.registry.connections);
  const catalogs = useAppStore((state) => state.catalogs);
  const lifecycles = useSyncExternalStore(core.connections.subscribeState, core.connections.getLifecycles, core.connections.getLifecycles);
  const enabled = Platform.OS !== 'web';

  const targets = useMemo(() => {
    if (!enabled) return [];
    return connections.flatMap((entry) => {
      const manager = core.connections.get(entry.id);
      const lifecycle = lifecycles.get(entry.id);
      if (!entry.enabled || !manager || lifecycle?.contract !== 'v2') return [];
      const connected = lifecycle?.connection.status === 'connected';
      const client = manager.getCatalogClient() ?? buildClient({ ...entry.settings, directory: '' }, 'v2');
      const identity: QueryIdentity = {
        connectionId: entry.id,
        connectionScope: getConnectionScope(entry.settings),
        authRevision: entry.authRevision ?? 0,
      };
      return [{ entry, identity, client, connected }];
    });
  }, [connections, core, enabled, lifecycles]);

  const pluginQueries = useQueries({
    queries: targets.map(({ identity, client, connected }) => ({ ...pluginsOptions(identity, client), enabled: connected })),
  });
  const pluginQueriesRef = useRef(pluginQueries);
  useEffect(() => { pluginQueriesRef.current = pluginQueries; }, [pluginQueries]);
  const querySignature = pluginQueries.map((query) => `${query.dataUpdatedAt}:${query.isSuccess ? 1 : 0}:${Array.isArray(query.data) ? query.data.map((plugin) => plugin.id).join(',') : ''}`).join('|');
  const targetsRef = useRef(targets);
  useEffect(() => { targetsRef.current = targets; }, [targets]);

  const [bundles, setBundles] = useState<Record<string, BundleRecord>>({});
  const controllers = useRef(new Map<string, AbortController>());
  const inFlightVersions = useRef(new Map<string, string>());
  const checked = useRef(new Map<string, string>());
  const bundlesRef = useRef(bundles);
  useEffect(() => { bundlesRef.current = bundles; }, [bundles]);
  const targetsKey = targets.map((target) => `${target.entry.id}:${target.identity.authRevision}:${target.identity.connectionScope}`).join('|');
  useEffect(() => {
    if (!enabled) return;
    const currentTargets = targetsRef.current;
    const latestQueries = pluginQueriesRef.current;
    const wanted = new Map<string, { target: typeof currentTargets[number]; pluginId: string; version: string }>();
    latestQueries.forEach((query, index) => {
      const target = currentTargets[index];
      if (!target || !query.isSuccess || !Array.isArray(query.data)) return;
      for (const plugin of query.data) {
        if (!isPluginGui(plugin)) continue;
        const key = `${target.entry.id}:${plugin.id}`;
        wanted.set(key, {
          target, pluginId: plugin.id,
          version: `${target.identity.authRevision}:${target.identity.connectionScope}:${query.dataUpdatedAt}`,
        });
      }
    });
    const targetById = new Map(currentTargets.map((target) => [target.entry.id, target]));
    const succeededConnections = new Set(latestQueries.flatMap((query, index) => query.isSuccess && currentTargets[index] ? [currentTargets[index].entry.id] : []));
    setBundles((current) => {
      let changed = false;
      const next: Record<string, BundleRecord> = {};
      for (const [key, record] of Object.entries(current)) {
        const target = targetById.get(record.connectionId);
        const stillListed = wanted.has(key) || !succeededConnections.has(record.connectionId);
        const staleAuth = !target || record.authRevision !== (target.entry.authRevision ?? 0) || record.connectionScope !== target.identity.connectionScope;
        if (staleAuth || !stillListed) { changed = true; continue; }
        next[key] = record;
      }
      return changed ? next : current;
    });
    for (const [key, controller] of [...controllers.current]) {
      if (!wanted.has(key)) {
        controller.abort();
        controllers.current.delete(key);
        inFlightVersions.current.delete(key);
      }
    }
    // Drop bookkeeping for plugins that are no longer listed; otherwise it
    // grows for every plugin/connection seen during the process lifetime.
    for (const key of [...checked.current.keys()]) if (!wanted.has(key)) checked.current.delete(key);
    for (const [key, { target, pluginId, version }] of wanted) {
      if (checked.current.get(key) === version || inFlightVersions.current.get(key) === version) continue;
      // A scope/auth/revision change supersedes the running read instead of
      // letting it install a bundle from the old identity.
      controllers.current.get(key)?.abort();
      controllers.current.delete(key);
      const controller = new AbortController();
      controllers.current.set(key, controller);
      inFlightVersions.current.set(key, version);
      void readPluginGui(target.client, pluginId, controller.signal).then((bundle) => {
        if (controller.signal.aborted) return;
        controllers.current.delete(key);
        inFlightVersions.current.delete(key);
        if (!bundle.manifest.app) {
          checked.current.set(key, version);
          setBundles((current) => {
            if (!(key in current)) return current;
            const next = { ...current };
            delete next[key];
            return next;
          });
          return;
        }
        checked.current.set(key, version);
        setBundles((current) => {
          const previous = current[key];
          if (previous && previous.bundle.revision === bundle.revision && previous.authRevision === (target.entry.authRevision ?? 0)
            && JSON.stringify(previous.bundle.options) === JSON.stringify(bundle.options)) return current;
          return {
            ...current,
            [key]: {
              connectionId: target.entry.id,
              authRevision: target.entry.authRevision ?? 0,
              connectionScope: target.identity.connectionScope,
              identity: target.identity,
              client: target.client,
              bundle,
            },
          };
        });
      }, (error: unknown) => {
        if (controller.signal.aborted) return;
        controllers.current.delete(key);
        inFlightVersions.current.delete(key);
        checked.current.delete(key);
        if (!(key in bundlesRef.current)) console.warn(`Could not load plugin app half ${key}.`, error);
      });
    }
  }, [enabled, querySignature, targetsKey]);

  useEffect(() => () => {
    for (const controller of controllers.current.values()) controller.abort();
    controllers.current.clear();
  }, []);

  const platform: PluginGuiAppInstanceConfig['platform'] = Platform.OS === 'ios' ? 'macos' : Platform.OS === 'web' ? 'web' : 'linux';
  const route = useMemo<PluginGuiRoute>(() => routeAt(pathname, locale), [locale, pathname]);

  const [initialLocale] = useState(locale);
  const scopes = useMemo(() => {
    const output: Record<string, PluginGuiHostScope> = {};
    for (const record of Object.values(bundles)) {
      const instanceId = `${record.connectionId}:${record.bundle.pluginId}`;
      output[instanceId] = {
        instanceId,
        pluginId: record.bundle.pluginId,
        half: 'app',
        capabilities: record.bundle.manifest.capabilities,
        connectionId: record.connectionId,
        connectionScope: record.connectionScope,
        serverKey: record.connectionId,
        locale: initialLocale,
      };
    }
    return output;
  }, [bundles, initialLocale]);

  const states = useMemo(() => {
    const output: Record<string, PluginGuiHostState> = {};
    for (const [instanceId, scope] of Object.entries(scopes)) {
      void catalogs; void connections; void lifecycles;
      output[instanceId] = readPluginGuiHostState(core, scope, { route, visible, locale });
    }
    return output;
  }, [catalogs, connections, core, lifecycles, locale, route, scopes, visible]);
  const statesRef = useRef(states);
  useEffect(() => { statesRef.current = states; }, [states]);

  const sequence = useRef(0);
  const [events, setEvents] = useState<PluginGuiHostEvent[]>([]);
  const pushEvent = useCallback((instanceId: string, entry: Omit<PluginGuiHostEvent, 'seq' | 'instanceId'>) => {
    const next = { ...entry, seq: ++sequence.current, instanceId } as PluginGuiHostEvent;
    setEvents((current) => [...current.slice(-127), next]);
  }, []);

  const runtimes = useRef(new Map<string, { runtime: ReturnType<typeof createPluginGuiHostRuntime>; key: string }>());
  useEffect(() => {
    if (!enabled) return;
    const active = new Set(Object.keys(scopes));
    for (const [instanceId, entry] of [...runtimes.current]) {
      const record = bundles[instanceId];
      const nextScope = scopes[instanceId];
      if (!active.has(instanceId) || !nextScope || !record) {
        runtimes.current.delete(instanceId);
        void entry.runtime.dispose(active.has(instanceId) ? 'reload' : 'disable');
        continue;
      }
      const nextKey = `${record.authRevision}:${record.bundle.revision}`;
      if (entry.key !== nextKey) {
        runtimes.current.delete(instanceId);
        void entry.runtime.dispose('reload');
        const created = createPluginGuiHostRuntime({
          core,
          scope: nextScope,
          getState: () => statesRef.current[instanceId],
          emitEvent: (subscriptionId, event) => pushEvent(instanceId, { subscriptionId, event }),
          emitCallback: (handler, args) => pushEvent(instanceId, { callback: { handler, args } }),
          openSettings: (pageId) => { void pageId; router.push('/settings' as never); },
          focusChat: () => { router.navigate('/' as never); },
        });
        runtimes.current.set(instanceId, { runtime: created, key: nextKey });
      }
    }
    for (const [instanceId, record] of Object.entries(bundles)) {
      if (!active.has(instanceId) || runtimes.current.has(instanceId)) continue;
      const scope = scopes[instanceId];
      if (!scope) continue;
      const nextKey = `${record.authRevision}:${record.bundle.revision}`;
      const created = createPluginGuiHostRuntime({
        core,
        scope,
        getState: () => statesRef.current[instanceId],
        emitEvent: (subscriptionId, event) => pushEvent(instanceId, { subscriptionId, event }),
        emitCallback: (handler, args) => pushEvent(instanceId, { callback: { handler, args } }),
        openSettings: (pageId) => { void pageId; router.push('/settings' as never); },
        focusChat: () => { router.navigate('/' as never); },
      });
      runtimes.current.set(instanceId, { runtime: created, key: nextKey });
    }
  }, [bundles, core, enabled, pushEvent, scopes]);

  useEffect(() => () => {
    const active = [...runtimes.current.values()];
    runtimes.current.clear();
    for (const entry of active) void entry.runtime.dispose('quit');
  }, []);

  const instances = useMemo<PluginGuiAppInstanceConfig[]>(() => Object.entries(bundles).flatMap(([instanceId, record]) => {
    const manifest = record.bundle.manifest;
    return [{
      instanceId,
      pluginId: manifest.id,
      revision: record.bundle.revision,
      contract: manifest.contract,
      capabilities: manifest.capabilities,
      entry: manifest.entry,
      app: manifest.app!,
      options: record.bundle.options,
      files: record.bundle.files,
      locale,
      appVersion: Constants.expoConfig?.version ?? '0.0.0',
      platform,
    }];
  }), [bundles, locale, platform]);

  const onHostCall = useCallback(async (request: { instanceId: string; kind: string; payload: unknown }) => {
    const runtime = runtimes.current.get(request.instanceId)?.runtime;
    if (!runtime) throw new Error('The plugin app half is not running.');
    return runtime.handleCall(request.kind, request.payload);
  }, []);

  const onError = useCallback((instanceId: string, code: string, message: string) => {
    console.error(`[plugin:${instanceId}] ${code}: ${message}`);
    pluginGuiUi.showToast(`app-error:${instanceId}`, {
      title: `${instanceId.slice(instanceId.lastIndexOf(':') + 1) || instanceId} could not start`,
      description: `${code}: ${message}`,
      variant: 'error',
      persistent: true,
    });
  }, []);

  return { instances, states, events, onHostCall, onError };
}
