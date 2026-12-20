'use dom';

import { useEffect, useRef } from 'react';
import type { DOMProps } from 'expo/dom';
import type { PluginGuiAppInstanceConfig, PluginGuiHostEvent, PluginGuiHostState } from '@/features/extensions/model/plugin-gui-host';
import { createPluginGuiAppDomHost } from '@/features/extensions/ui/plugin-gui-app-dom-runtime';

type Props = {
  instances: readonly PluginGuiAppInstanceConfig[];
  states: Record<string, PluginGuiHostState | undefined>;
  events: readonly PluginGuiHostEvent[];
  onHostCall: (request: { instanceId: string; kind: string; payload: unknown }) => Promise<unknown>;
  onError: (instanceId: string, code: string, message: string) => void;
  dom?: DOMProps;
};

export default function PluginGuiAppDom(props: Props) {
  const host = useRef<HTMLDivElement>(null);
  const runtime = useRef<ReturnType<typeof createPluginGuiAppDomHost> | undefined>(undefined);
  const callbacks = useRef(props);
  useEffect(() => { callbacks.current = props; }, [props]);

  useEffect(() => {
    const container = host.current;
    if (!container) return;
    const created = createPluginGuiAppDomHost({
      container,
      instances: callbacks.current.instances,
      states: callbacks.current.states,
      events: callbacks.current.events,
      onHostCall: (request) => callbacks.current.onHostCall(request),
      onError: (instanceId, code, message) => callbacks.current.onError(instanceId, code, message),
    });
    runtime.current = created;
    created.sync(callbacks.current.instances);
    created.pushStates(callbacks.current.states);
    created.pushEvents(callbacks.current.events);
    return () => {
      runtime.current = undefined;
      created.dispose();
    };
  }, []);

  useEffect(() => {
    runtime.current?.sync(props.instances);
  }, [props.instances]);

  useEffect(() => {
    runtime.current?.pushStates(props.states);
  }, [props.states]);

  useEffect(() => {
    runtime.current?.pushEvents(props.events);
  }, [props.events]);

  return <div ref={host} style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', opacity: 0, pointerEvents: 'none' }} />;
}
