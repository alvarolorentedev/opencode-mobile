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
import {
  formatPluginDiagnostic,
  PluginGuiError,
  type PluginGuiBundle,
  type PluginGuiInitializationStage,
  type PluginGuiPanel,
  type PluginGuiTheme,
} from '@/features/extensions/model/plugin-gui';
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

/** One attempt's explicit lifecycle: package, runtime, panel, terminal state. */
type Phase = 'downloading' | 'initializing' | 'rendering' | 'ready' | 'empty' | 'failed';

const INIT_TIMEOUT_MS = 12_000;

/** The bundle loader, panel switcher and WebView shared by the chat overlay and the deep-link route. */
export function PluginGuiView(props: Props) {
  const { t } = useTranslation();
  const [attempt, setAttempt] = useState(0);
  if (Platform.OS === 'web') {
    return <FieldDescription>{t('settings:extensions.gui.unavailable')}</FieldDescription>;
  }
  // Each attempt (and each plugin) is a fresh component instance: the previous
  // renderer is disposed and its callbacks can no longer touch the new one.
  return (
    <PluginGuiAttempt
      key={`${props.pluginId}:${attempt}`}
      {...props}
      onRetry={() => setAttempt((value) => value + 1)}
    />
  );
}

function PluginGuiAttempt({ pluginId, target, session, onClose, onOpenSession, onRetry }: Props & { onRetry: () => void }) {
  const { t, i18n } = useTranslation();
  const { extensions } = useExtensions(target);
  const { settings } = useConnection(target);
  const { connections, focus } = useWorkspaces();
  const connectionId = target?.connectionId ?? focus?.connectionId ?? connections?.[0]?.id ?? '';
  const server = connections?.find((entry) => entry.id === connectionId);
  const directory = session.directory ?? target?.projectPath ?? settings.directory ?? '';
  const packageScope = `${connectionId}:${target?.projectPath ?? settings.directory ?? ''}`;
  const { scheme } = useAppearance();
  const palette = usePalette();
  const appVersion = Constants.expoConfig?.version ?? '0.0.0';
  const [bundle, setBundle] = useState<PluginGuiBundle>();
  const [panels, setPanels] = useState<PluginGuiPanel[]>([]);
  const [selectedPanel, setSelectedPanel] = useState<string>();
  const [phase, setPhase] = useState<Phase>('downloading');
  const [stage, setStage] = useState<PluginGuiInitializationStage>('package-retrieval');
  const [error, setError] = useState<PluginGuiError>();
  const [refreshing, setRefreshing] = useState(false);
  const errorRef = useRef<PluginGuiError | undefined>(undefined);
  const renderedRef = useRef(false);

  const plugin = extensions.pluginGui.plugins.find((entry) => entry.id === pluginId);
  const read = extensions.pluginGui.read;
  const readRef = useRef(read);
  useEffect(() => { readRef.current = read; }, [read]);

  const stageRef = useRef(stage);
  useEffect(() => { stageRef.current = stage; }, [stage]);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    const controller = new AbortController();
    let live = true;
    renderedRef.current = false;
    queueMicrotask(() => {
      if (!live) return;
      setBundle(undefined);
      setPanels([]);
      setSelectedPanel(undefined);
      setPhase('downloading');
      setStage('package-retrieval');
      setRefreshing(false);
      errorRef.current = undefined;
      setError(undefined);
    });
    const applyBundle = (value: PluginGuiBundle) => {
      setBundle((current) => {
        if (current && current.pluginId === value.pluginId && current.revision === value.revision
          && JSON.stringify(current.options) === JSON.stringify(value.options)) return current;
        renderedRef.current = false;
        return value;
      });
      setPhase((current) => current === 'empty' || current === 'failed' ? 'initializing' : current === 'downloading' ? 'initializing' : current);
      setStage((current) => current === 'package-retrieval' ? 'sandbox-bootstrap' : current);
    };
    const failRead = (cause: unknown) => {
      if (!live) return;
      const message = getErrorMessage(cause);
      const failure = cause instanceof PluginGuiError ? cause : new PluginGuiError('file-transfer-failed', message, {
        pluginId, stage: 'package-retrieval', name: cause instanceof Error ? cause.name : undefined,
        message, stack: cause instanceof Error ? cause.stack : undefined, appVersion,
      });
      errorRef.current = failure;
      setError(failure);
      setPhase('failed');
    };
    void readRef.current(pluginId, controller.signal, { preferCache: true }).then(
      (value) => {
        if (!live) return;
        const fromCache = Boolean(value.cached);
        applyBundle(value);
        if (!fromCache) return;
        // A cached package renders immediately; revision validation continues in
        // the background without ever replacing functioning content with a spinner.
        setRefreshing(true);
        void readRef.current(pluginId, controller.signal).then(
          (fresh) => {
            if (!live) return;
            setRefreshing(false);
            const changed = fresh.revision !== value.revision
              || JSON.stringify(fresh.options) !== JSON.stringify(value.options)
              || fresh.manifest.app !== value.manifest.app;
            if (changed) applyBundle(fresh);
          },
          (cause: unknown) => {
            if (!live) return;
            setRefreshing(false);
            if (cause instanceof Error && cause.name === 'AbortError') return;
            // Keep the last valid cached package; the next explicit reopen retries validation.
          },
        );
      },
      failRead,
    );
    return () => {
      live = false;
      controller.abort();
    };
  }, [appVersion, packageScope, pluginId]);

  useEffect(() => {
    if (!bundle || Platform.OS === 'web') return;
    if (phase !== 'initializing' && phase !== 'rendering') return;
    const timer = setTimeout(() => {
      if (errorRef.current) return;
      const current = stageRef.current;
      const failedStage: PluginGuiInitializationStage = phase === 'rendering' || current === 'first-render' || current === 'panel-registration'
        ? (current === 'panel-registration' ? 'panel-registration' : 'first-render')
        : current;
      const message = failedStage === 'first-render'
        ? t('settings:extensions.gui.renderTimeout')
        : failedStage === 'panel-registration'
          ? t('settings:extensions.gui.registrationTimeout')
          : t('settings:extensions.gui.bootstrapTimeout');
      const failure = new PluginGuiError('runtime-initialization-failed', message, {
        pluginId, revision: bundle.revision, half: 'window', stage: failedStage,
        name: 'TimeoutError', message, appVersion,
      });
      errorRef.current = failure;
      setError(failure);
      setPhase('failed');
    }, INIT_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [appVersion, bundle, phase, pluginId, t]);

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

  function onRendered() {
    if (errorRef.current) return;
    renderedRef.current = true;
    setPhase('ready');
  }

  function onStage(next: PluginGuiInitializationStage) {
    setStage(next);
  }

  function onPanels(value: PluginGuiPanel[]) {
    setPanels(value);
    if (!value.length) setPhase('empty');
    else setPhase((current) => current === 'ready' ? current : 'rendering');
  }

  function onError(cause: PluginGuiError) {
    // A runtime error after a successful render is reported in the DOM banner;
    // never tear down a functioning interface for a transient bridge failure.
    if (renderedRef.current) return;
    errorRef.current = cause;
    setError(cause);
    setPhase('failed');
  }

  function onEmpty() {
    setPhase('empty');
  }

  const rpc = useCallback(async (request: { rpcID: string; method: string; input?: unknown; directory?: string }) => {
    return extensions.pluginGui.rpc({ ...request, directory: session.directory });
  }, [extensions.pluginGui, session.directory]);

  const sessionGet = useCallback(async (request: { sessionID: string }) => {
    if (request.sessionID !== session.id) throw new Error('This plugin can only read the current session.');
    return extensions.pluginGui.sessionGet(request);
  }, [extensions.pluginGui, session.id]);

  const selected = panels.find((panel) => panel.id === selectedPanel) ?? panels[0];
  const activeBundle = bundle?.pluginId === pluginId ? bundle : undefined;
  const mounted = Boolean(activeBundle) && phase !== 'failed' && phase !== 'empty';
  const busy = phase === 'initializing' || phase === 'rendering';

  if (Platform.OS === 'web') {
    return <FieldDescription>{t('settings:extensions.gui.unavailable')}</FieldDescription>;
  }

  const actions = (
    <View className="flex-row gap-2">
      <Button variant="outline" onPress={onRetry}><Text>{t('common:actions.retry')}</Text></Button>
      <Button variant="outline" onPress={onClose}><Text>{t('common:actions.close')}</Text></Button>
    </View>
  );
  const diagnostic = error?.diagnostic ? formatPluginDiagnostic(error.diagnostic) : error?.message;

  return (
    <View className="flex-1">
      {mounted && panels.length > 1 ? (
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
      {mounted && activeBundle ? (
        <PluginGuiDom
          bundle={activeBundle}
          instanceId={host.instanceId}
          hostState={host.state}
          hostEvents={host.events}
          onHostCall={host.onHostCall}
          onRendered={onRendered}
          onStage={onStage}
          pluginId={pluginId}
          label={plugin?.label ?? pluginId}
          session={{ id: session.id, directory, title: session.title }}
          server={{ id: connectionId || server?.id || 'sidecar', name: server?.name ?? 'OpenCode', url: settings.serverUrl, builtin: !target }}
          theme={theme}
          locale={i18n.language}
          appVersion={appVersion}
          panelId={selectedPanel}
          onPanels={async (value) => onPanels(value)}
          onError={async (cause) => onError(cause)}
          onEmpty={async () => onEmpty()}
          onClose={async () => onClose()}
          onOpenSession={async (sessionID) => {
            try {
              await onOpenSession(sessionID);
            } catch (cause) {
              onError(cause instanceof PluginGuiError ? cause : new PluginGuiError('plugin-execution-failed', getErrorMessage(cause), {
                pluginId, revision: activeBundle.revision, half: 'window', stage: 'host-service-invocation',
                message: getErrorMessage(cause), appVersion,
              }));
            }
          }}
          onOpenExternal={async (url) => openExternal(url)}
          onRpc={rpc}
          onSessionGet={sessionGet}
          dom={{ style: { flex: 1 }, scrollEnabled: true, keyboardDisplayRequiresUserAction: true }}
        />
      ) : null}
      {busy && activeBundle ? (
        <View pointerEvents="none" className="absolute inset-0 items-center justify-center gap-3 bg-background/80 p-6">
          <Spinner />
          <FieldDescription>{t('settings:extensions.gui.loading')}</FieldDescription>
        </View>
      ) : null}
      {refreshing && phase === 'ready' ? (
        <View pointerEvents="none" className="absolute right-2 top-2" accessibilityLabel={t('settings:extensions.gui.loading')}>
          <Spinner size="small" />
        </View>
      ) : null}
      {phase === 'downloading' ? (
        <View className="flex-1 items-center justify-center gap-3 p-6">
          <Spinner />
          <FieldDescription>{t('settings:extensions.gui.loading')}</FieldDescription>
        </View>
      ) : null}
      {phase === 'empty' ? (
        <View className="flex-1 items-center justify-center gap-3 p-6">
          <Text variant="label" className="text-center">{t('settings:extensions.gui.noPanel')}</Text>
          {actions}
        </View>
      ) : null}
      {phase === 'failed' ? (
        <View className="flex-1 items-center justify-center gap-3 p-6">
          <Text variant="label" className="text-center">{t('settings:extensions.gui.failed', { message: diagnostic ?? '' })}</Text>
          {error?.diagnostic ? (
            <FieldDescription className="text-center">
              {[error.diagnostic.stage, error.diagnostic.half ? `${error.diagnostic.half} half` : undefined, error.diagnostic.revision ? `revision ${error.diagnostic.revision.slice(0, 12)}` : undefined].filter(Boolean).join(' · ')}
            </FieldDescription>
          ) : null}
          {actions}
        </View>
      ) : null}
    </View>
  );
}
