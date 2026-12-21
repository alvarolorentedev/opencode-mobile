import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import * as ExpoRouter from 'expo-router';
import { useTranslation } from 'react-i18next';

import type { PluginGuiHostEvent, PluginGuiHostScope, PluginGuiHostState, PluginGuiRoute } from '@/features/extensions/model/plugin-gui-host';
import { createPluginGuiHostRuntime } from '@/features/extensions/services/plugin-gui-host';
import { readPluginGuiHostState } from '@/features/extensions/services/plugin-gui-state';
import { useAppCore, useAppStore } from '@/runtime/core';
import type { PluginGuiBundle } from '@/features/extensions/model/plugin-gui';

function useVisibility() {
  const [visible, setVisible] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state: string) => setVisible(state === 'active'));
    return () => subscription.remove();
  }, []);
  return visible;
}

const EMPTY_LIFECYCLES = new Map();
const noSubscription = () => () => undefined;

function makeInstanceId(pluginId: string, revision: string) {
  return `${pluginId}:${revision}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 7)}`;
}

export function usePluginGuiWindowHost(input: {
  bundle?: PluginGuiBundle;
  pluginId: string;
  label: string;
  connectionId: string;
  connectionScope: string;
  directory?: string;
  session: { id: string; directory?: string; title?: string };
  locale: string;
  onClose?: () => void;
}) {
  const core = useAppCore();
  const pathname = ExpoRouter.usePathname();
  const { i18n } = useTranslation();
  const locale = i18n.language || input.locale;
  // Tabs and stack screens stay mounted; a hidden plugin must not keep
  // receiving host-state updates or scheduling renders.
  const appVisible = useVisibility();
  const focused = ExpoRouter.useIsFocused();
  const visible = appVisible && focused;
  const connections = useAppStore((state) => state.registry.connections);
  const catalogs = useAppStore((state) => state.catalogs);
  const selection = useAppStore((state) => state.selection);
  const focus = useAppStore((state) => state.registry.focus);
  const subscribeState = core.connections.subscribeState ?? noSubscription;
  const getLifecycles = core.connections.getLifecycles ?? (() => EMPTY_LIFECYCLES);
  const lifecycles = useSyncExternalStore(subscribeState, getLifecycles, getLifecycles);
  const bundleRevision = input.bundle?.revision ?? '';
  const [instanceId] = useState(() => makeInstanceId(input.pluginId, bundleRevision || 'none'));
  const [initialLocale] = useState(locale);
  const capabilitiesKey = (input.bundle?.manifest.capabilities ?? []).join('\u0000');
  const capabilities = useMemo(
    () => input.bundle?.manifest.capabilities ?? [],
    // Revision-stable capabilities; object identity changes do not restart the runtime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [capabilitiesKey],
  );
  const session = useMemo(() => ({
    id: input.session.id,
    directory: input.session.directory ?? input.directory ?? '',
    ...(input.session.title ? { title: input.session.title } : {}),
  }), [input.session.id, input.session.directory, input.session.title, input.directory]);

  const routeDirectory = useMemo(() => {
    if (session.directory) return session.directory;
    if (input.directory) return input.directory;
    const key = JSON.stringify([input.connectionId, focus?.connectionId === input.connectionId ? (focus.projectPath ?? '') : '']);
    return selection[key]?.activeProjectPath ?? focus?.projectPath ?? '';
  }, [focus, input.connectionId, input.directory, selection, session.directory]);

  const route = useMemo<PluginGuiRoute>(() => {
    if (pathname === '/settings') return { kind: 'settings', server: input.connectionId, ...(routeDirectory ? { directory: routeDirectory } : {}) };
    if (session.id || pathname.startsWith('/session/')) {
      return { kind: 'session', server: input.connectionId, ...(session.id ? { sessionId: session.id } : {}), ...(routeDirectory ? { directory: routeDirectory } : {}) };
    }
    return { kind: 'home', server: input.connectionId, ...(routeDirectory ? { directory: routeDirectory } : {}) };
  }, [input.connectionId, pathname, routeDirectory, session.id]);

  const state = useMemo<PluginGuiHostState>(() => {
    const scope: PluginGuiHostScope = {
      instanceId, pluginId: input.pluginId, half: 'window', capabilities,
      connectionId: input.connectionId, connectionScope: input.connectionScope, serverKey: input.connectionId,
      ...(routeDirectory ? { directory: routeDirectory } : {}),
      ...(session.id ? { session } : {}),
      locale,
    };
    void connections; void catalogs; void selection; void lifecycles; void focus;
    return readPluginGuiHostState(core, scope, { route, visible, locale });
  }, [capabilities, catalogs, connections, core, focus, input.connectionId, input.connectionScope, input.pluginId, instanceId, lifecycles, locale, route, routeDirectory, selection, session, visible]);

  const stateRef = useRef(state);
  useEffect(() => { stateRef.current = state; }, [state]);

  const sequence = useRef(0);
  const [events, setEvents] = useState<PluginGuiHostEvent[]>([]);
  const pushEvent = useCallback((entry: Omit<PluginGuiHostEvent, 'seq' | 'instanceId'>) => {
    const next = { ...entry, seq: ++sequence.current, instanceId } as PluginGuiHostEvent;
    setEvents((current) => [...current.slice(-127), next]);
  }, [instanceId]);

  const runtimeDirectory = session.directory || input.directory || '';
  const runtimeScope = useMemo<PluginGuiHostScope>(() => ({
    instanceId, pluginId: input.pluginId, half: 'window', capabilities,
    connectionId: input.connectionId, connectionScope: input.connectionScope, serverKey: input.connectionId,
    ...(runtimeDirectory ? { directory: runtimeDirectory } : {}),
    locale: initialLocale,
  }), [capabilities, initialLocale, input.connectionId, input.connectionScope, input.pluginId, instanceId, runtimeDirectory]);

  const hasBundle = input.bundle !== undefined;
  const runtime = useRef<ReturnType<typeof createPluginGuiHostRuntime> | undefined>(undefined);
  const onCloseRef = useRef(input.onClose);
  useEffect(() => { onCloseRef.current = input.onClose; }, [input.onClose]);
  useEffect(() => {
    if (!hasBundle) return;
    const created = createPluginGuiHostRuntime({
      core,
      scope: runtimeScope,
      getState: () => stateRef.current,
      emitEvent: (subscriptionId, event) => pushEvent({ subscriptionId, event }),
      emitCallback: (handler, args) => pushEvent({ callback: { handler, args } }),
      openPanel: (target) => {
        void import('expo-router').then((module) => {
          const router = (module as unknown as { router?: { push: (options: unknown) => void } }).router;
          router?.push({
            pathname: '/plugin',
            params: {
              id: target.pluginId,
              ...(target.sessionId ? { session: target.sessionId } : {}),
              ...(target.directory ? { project: target.directory } : {}),
              connection: target.connectionId,
            },
          });
        }).catch(() => undefined);
      },
      closePanel: () => onCloseRef.current?.(),
      openSettings: () => {
        void import('expo-router').then((module) => {
          (module as unknown as { router?: { push: (path: string) => void } }).router?.push('/settings');
        }).catch(() => undefined);
      },
      focusChat: () => {
        void import('expo-router').then((module) => {
          (module as unknown as { router?: { navigate: (path: string) => void } }).router?.navigate('/');
        }).catch(() => undefined);
      },
    });
    runtime.current = created;
    return () => {
      runtime.current = undefined;
      void created.dispose('window-close');
      setEvents([]);
    };
  }, [bundleRevision, core, hasBundle, pushEvent, runtimeScope]);

  const onHostCall = useCallback(async (request: { instanceId: string; kind: string; payload: unknown }) => {
    const current = runtime.current;
    if (!current) throw new Error('The plugin host is not ready.');
    return current.handleCall(request.kind, request.payload);
  }, []);

  return { instanceId, state, events, onHostCall };
}
