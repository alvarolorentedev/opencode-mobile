'use dom';

import { useEffect, useRef, useState } from 'react';
import type { DOMProps } from 'expo/dom';
import { PluginGuiError, type PluginGuiHostProps } from '@/features/extensions/model/plugin-gui';
import { createPluginHost } from '@/features/extensions/ui/plugin-gui-runtime';

type Props = PluginGuiHostProps & { dom?: DOMProps };

export default function PluginGuiDom(props: Props) {
  const host = useRef<HTMLDivElement>(null);
  const running = useRef<ReturnType<typeof createPluginHost> | undefined>(undefined);
  const callbacks = useRef(props);
  const [error, setError] = useState<string>();

  useEffect(() => {
    callbacks.current = props;
  }, [props]);

  useEffect(() => {
    const container = host.current;
    if (!container) return;
    let live = true;
    let created: ReturnType<typeof createPluginHost> | undefined;

    const report = (cause: unknown) => {
      const value = cause instanceof PluginGuiError
        ? cause
        : new PluginGuiError('runtime-initialization-failed', cause instanceof Error ? cause.message : String(cause));
      if (!live) return;
      setError(value.message);
      void callbacks.current.onError(value);
    };

    try {
      created = createPluginHost({
        ...callbacks.current,
        container,
        onError: async (cause) => {
          if (live) report(cause);
        },
        onEmpty: async () => {
          if (live) await callbacks.current.onEmpty();
        },
        onPanels: async (panels) => {
          if (live) await callbacks.current.onPanels(panels);
        },
        onClose: async () => {
          if (live) await callbacks.current.onClose();
        },
        onOpenSession: async (sessionID) => {
          if (live) await callbacks.current.onOpenSession(sessionID);
        },
        onOpenExternal: async (url) => {
          if (live) await callbacks.current.onOpenExternal(url);
        },
        onRpc: (request) => callbacks.current.onRpc(request),
        onSessionGet: (request) => callbacks.current.onSessionGet(request),
      });
      running.current = created;
    } catch (cause) {
      queueMicrotask(() => report(cause));
    }

    return () => {
      live = false;
      running.current = undefined;
      created?.dispose();
    };
  }, [props.bundle, props.pluginId, props.session.id, props.session.directory, props.theme.mode, props.theme.background, props.theme.tint, props.locale]);

  useEffect(() => {
    if (props.panelId) running.current?.selectPanel(props.panelId);
  }, [props.panelId]);

  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        overflow: 'hidden',
        position: 'relative',
        background: props.theme.background,
        color: props.theme.foreground,
      }}
    >
      <div ref={host} style={{ width: '100%', height: '100%', position: 'relative' }} />
      {error ? (
        <div
          role="alert"
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            padding: '8px 12px',
            background: props.theme.surface,
            borderTop: `1px solid ${props.theme.border}`,
            color: props.theme.foreground,
            fontSize: 12,
          }}
        >
          {error}
        </div>
      ) : null}
    </div>
  );
}
