import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Platform, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import Constants from 'expo-constants';
import { useExtensions } from '@/features/extensions/context';
import { useConnection } from '@/features/connections/context';
import { useAppearance } from '@/shared/ui/theme/appearance-context';
import { usePalette } from '@/shared/ui/theme/use-palette';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/shared/ui/select';
import { Button } from '@/shared/ui/button';
import { Spinner } from '@/shared/ui/spinner';
import { Text } from '@/shared/ui/text';
import { FieldDescription } from '@/shared/ui/text-field';
import { getErrorMessage } from '@/shared/utilities/error-message';
import type { PluginGuiBundle, PluginGuiPanel, PluginGuiTheme } from '@/features/extensions/model/plugin-gui';
import { getConnectionScope } from '@/shared/contracts/connection-scope';
import type { WorkspaceTarget } from '@/shared/contracts/workspace';
import { useWorkspaces } from '@/runtime/workspace';
import { usePluginGuiWindowHost } from '@/features/extensions/state/use-plugin-gui-host';
import PluginGuiDom from '@/features/extensions/ui/plugin-gui-dom';

type SessionView = {
  id: string;
  directory?: string;
  title?: string;
};

type Props = {
  pluginId: string;
  target?: WorkspaceTarget;
  session: SessionView;
  onClose: () => void;
  onOpenSession: (sessionID: string) => Promise<void>;
};

const INIT_TIMEOUT_MS = 12_000;

/** The bundle loader, panel switcher and WebView shared by the chat overlay and the deep-link route. */
export function PluginGuiView({ pluginId, target, session, onClose, onOpenSession }: Props) {
  const { t, i18n } = useTranslation();
  const { extensions } = useExtensions(target);
  const { settings } = useConnection(target);
  const { connections, focus } = useWorkspaces();
  const connectionId = target?.connectionId ?? focus?.connectionId ?? connections?.[0]?.id ?? '';
  const server = connections?.find((entry) => entry.id === connectionId);
  const directory = session.directory ?? target?.projectPath ?? settings.directory ?? '';
  const { scheme } = useAppearance();
  const palette = usePalette();
  const [bundle, setBundle] = useState<PluginGuiBundle>();
  const [panels, setPanels] = useState<PluginGuiPanel[]>([]);
  const [selectedPanel, setSelectedPanel] = useState<string>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [rendered, setRendered] = useState(false);

  const plugin = extensions.pluginGui.plugins.find((entry) => entry.id === pluginId);
  const read = extensions.pluginGui.read;
  const readRef = useRef(read);
  useEffect(() => { readRef.current = read; }, [read]);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    const controller = new AbortController();
    let live = true;
    queueMicrotask(() => {
      if (!live) return;
      setBundle(undefined);
      setPanels([]);
      setSelectedPanel(undefined);
      setLoading(true);
      setRendered(false);
      setError(undefined);
    });
    void readRef.current(pluginId, controller.signal).then(
      (value) => {
        if (!live) return;
        setBundle(value);
      },
      (cause: unknown) => {
        if (!live) return;
        setError(getErrorMessage(cause));
        setLoading(false);
      },
    );
    return () => {
      live = false;
      controller.abort();
    };
  }, [pluginId, attempt]);

  useEffect(() => {
    if (!bundle || rendered || error || Platform.OS === 'web') return;
    const timer = setTimeout(() => {
      setError(t('settings:extensions.gui.renderTimeout'));
      setLoading(false);
    }, INIT_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [bundle, error, rendered, t]);

  const theme = useMemo<PluginGuiTheme>(() => ({
    mode: scheme,
    background: palette.background,
    foreground: palette.text,
    border: palette.border,
    tint: palette.tint,
    surface: palette.surface,
  }), [palette.background, palette.border, palette.surface, palette.text, palette.tint, scheme]);

  const openExternal = useCallback((url: string) => {
    if (!/^(https?|mailto):/i.test(url)) return;
    void Linking.openURL(url).catch(() => undefined);
  }, []);

  const connectionScope = server ? getConnectionScope(server.settings) : '';
  const host = usePluginGuiWindowHost({
    bundle,
    pluginId,
    label: plugin?.label ?? pluginId,
    connectionId,
    connectionScope,
    directory,
    session: { id: session.id, directory, title: session.title },
    locale: i18n.language,
    onClose,
  });

  const onRendered = useCallback(() => {
    setRendered(true);
    setLoading(false);
  }, [setLoading, setRendered]);

  const rpc = useCallback(async (request: { rpcID: string; method: string; input?: unknown; directory?: string }) => {
    return extensions.pluginGui.rpc({ ...request, directory: session.directory });
  }, [extensions.pluginGui, session.directory]);

  const sessionGet = useCallback(async (request: { sessionID: string }) => {
    if (request.sessionID !== session.id) throw new Error('This plugin can only read the current session.');
    return extensions.pluginGui.sessionGet(request);
  }, [extensions.pluginGui, session.id]);

  const selected = panels.find((panel) => panel.id === selectedPanel) ?? panels[0];

  if (Platform.OS === 'web') {
    return <FieldDescription>{t('settings:extensions.gui.unavailable')}</FieldDescription>;
  }
  if (loading) {
    return (
      <View className="flex-1 items-center justify-center gap-3 p-6">
        <Spinner />
        <FieldDescription>{t('settings:extensions.gui.loading')}</FieldDescription>
      </View>
    );
  }
  if (error) {
    return (
      <View className="flex-1 items-center justify-center gap-3 p-6">
        <Text variant="label" className="text-center">{t('settings:extensions.gui.failed', { message: error })}</Text>
        <View className="flex-row gap-2">
          <Button variant="outline" onPress={() => setAttempt((value) => value + 1)}><Text>{t('common:actions.retry')}</Text></Button>
          <Button variant="outline" onPress={onClose}><Text>{t('common:actions.close')}</Text></Button>
        </View>
      </View>
    );
  }
  if (!bundle) return null;

  return (
    <View className="flex-1">
      {panels.length > 1 ? (
        <View className="border-b border-border px-3 py-2">
          <Select
            value={selected ? { value: selected.id, label: selected.title } : undefined}
            onValueChange={(option) => {
              if (option) setSelectedPanel(option.value);
            }}
          >
            <SelectTrigger accessibilityLabel={t('settings:extensions.gui.title')} className="w-full">
              <SelectValue placeholder={t('settings:extensions.gui.title')} />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {panels.map((panel) => (
                  <SelectItem key={panel.id} value={panel.id} label={panel.title} />
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </View>
      ) : null}
      <PluginGuiDom
        bundle={bundle}
        instanceId={host.instanceId}
        hostState={host.state}
        hostEvents={host.events}
        onHostCall={host.onHostCall}
        onRendered={onRendered}
        pluginId={pluginId}
        label={plugin?.label ?? pluginId}
        session={{ id: session.id, directory, title: session.title }}
        server={{ id: connectionId || server?.id || 'sidecar', name: server?.name ?? 'OpenCode', url: settings.serverUrl, builtin: !target }}
        theme={theme}
        locale={i18n.language}
        appVersion={Constants.expoConfig?.version ?? '0.0.0'}
        panelId={selectedPanel}
        onPanels={async (value) => {
          setPanels(value);
          if (!value.length) {
            setError(t('settings:extensions.gui.noPanel'));
            setLoading(false);
          }
        }}
        onError={async (cause) => { setError(cause.message); setLoading(false); }}
        onEmpty={async () => { setError(t('settings:extensions.gui.noPanel')); setLoading(false); }}
        onClose={async () => onClose()}
        onOpenSession={async (sessionID) => {
          try {
            await onOpenSession(sessionID);
          } catch (cause) {
            setError(getErrorMessage(cause));
          }
        }}
        onOpenExternal={async (url) => openExternal(url)}
        onRpc={rpc}
        onSessionGet={sessionGet}
        dom={{ style: { flex: 1 }, scrollEnabled: true, keyboardDisplayRequiresUserAction: true }}
      />
    </View>
  );
}
