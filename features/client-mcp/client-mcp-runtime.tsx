import { connectClientMcp } from '@opencode/client/mcp';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentRef, type PropsWithChildren } from 'react';
import { Platform, View, useWindowDimensions } from 'react-native';
import { usePathname } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { ClientMcpStatusProvider } from '@/features/client-mcp/context';
import { ClientMcpApprovalSheet } from '@/features/client-mcp/ui/client-mcp-approval-sheet';
import { clientMcpBaseUrl, screenshotEligible, supportsClientMcp, type ClientMcpStatus } from '@/features/client-mcp/model/client-mcp';
import { createScreenshotApprovalRequester, type ScreenshotApproval } from '@/features/client-mcp/services/screenshot-approval';
import { createClientMcpTools } from '@/features/client-mcp/services/tools';
import { captureClientMcpScreenshot } from '@/features/client-mcp/services/screenshot';
import { getSpeechPlayback } from '@/shared/platform/voice/speech-config';
import { speakText } from '@/shared/platform/voice/speech-output';
import { getRequestHeaders, withOidcAuthorizationObject } from '@/shared/protocol/opencode/client';
import { openOpenCodeWebSocket } from '@/shared/platform/websocket';
import { notifyMobileAgent } from '@/features/notifications/runtime';
import { useAppCore, useAppStore, useConnectionLifecycle, useProjectScope } from '@/runtime/core';
import { useQueryForeground } from '@/shared/server-data/client';
import { DEFAULT_CLIENT_MCP_SETTINGS, parseClientMcpSettings } from '@/shared/contracts/client-mcp';

const MAX_SCREENSHOT_EDGE = 1280;
const MAX_SCREENSHOT_BYTES = 512 * 1024;
const MCP_HANDSHAKE_TIMEOUT_MS = 35_000;
const SPEECH_START_TIMEOUT_MS = 15_000;

type HeaderState = { settings: object; ready: boolean; headers?: Record<string, string>; failed?: boolean; token?: string };

function useClientMcpHeaders(settings: ReturnType<typeof useProjectScope>['settings']) {
  const [state, setState] = useState<HeaderState>();
  const staticHeaders = useMemo<HeaderState>(() => ({ settings, ready: true, headers: getRequestHeaders(settings), failed: false }), [settings]);
  const pendingHeaders = useMemo<HeaderState>(() => ({ settings, ready: false, failed: false }), [settings]);
  useEffect(() => {
    let active = true;
    if (!settings.oidc) return () => { active = false; };
    const oidc = settings.oidc;
    const baseHeaders = getRequestHeaders(settings);
    let unsubscribe: (() => void) | undefined;
    void import('@/shared/auth/oidc/session').then((auth) => {
      if (!active) return;
      const readToken = () => {
        void auth.getOidcAccessToken(settings, oidc).then((token) => {
          if (!active) return;
          setState((previous) => previous?.settings === settings && previous.token === token ? previous : {
            settings, ready: true, token, headers: withOidcAuthorizationObject(baseHeaders, token, oidc),
          });
        }, () => { if (active) setState({ settings, ready: true, failed: true }); });
      };
      unsubscribe = auth.subscribeOidcSession(readToken);
      readToken();
    }).catch(() => { if (active) setState({ settings, ready: true, failed: true }); });
    return () => { active = false; unsubscribe?.(); };
  }, [settings]);

  if (!settings.oidc) return staticHeaders;
  return state?.settings === settings ? state : pendingHeaders;
}

function sessionTitle(catalog: unknown, sessionID?: string) {
  if (!sessionID || !catalog || typeof catalog !== 'object') return sessionID || '';
  const sessions = (catalog as { sessions?: { id: string; title: string }[] }).sessions ?? [];
  return sessions.find((session) => session.id === sessionID)?.title || sessionID;
}

function decodeBase64Bytes(data: string) {
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  return Math.floor(data.length * 3 / 4) - padding;
}

export function ClientMcpRuntime({ children }: PropsWithChildren) {
  const scope = useProjectScope();
  const { client, connected, directory, identity, isCurrentClient, settings: connectionSettings } = scope;
  const connectionId = identity.connectionId;
  const connectionScope = identity.connectionScope;
  const { store } = useAppCore();
  const pathname = usePathname();
  const foreground = useQueryForeground();
  const lifecycle = useConnectionLifecycle(connectionId);
  const entry = useAppStore((state) => state.registry.connections.find(({ id }) => id === connectionId));
  const headers = useClientMcpHeaders(connectionSettings);
  const { width, height } = useWindowDimensions();
  const pathnameRef = useRef(pathname);
  useLayoutEffect(() => { pathnameRef.current = pathname; }, [pathname]);
  const viewRef = useRef<ComponentRef<typeof View>>(null);
  const [status, setStatus] = useState<ClientMcpStatus>('off');
  const [approval, setApproval] = useState<ScreenshotApproval>();
  const { t } = useTranslation();
  const approvalRequester = useMemo(() => createScreenshotApprovalRequester(setApproval), []);
  const settings = useMemo(() => parseClientMcpSettings(entry?.clientMcp ?? DEFAULT_CLIENT_MCP_SETTINGS), [entry?.clientMcp]);
  const activeTools = settings.enabled && entry?.enabled ? settings.capabilities : DEFAULT_CLIENT_MCP_SETTINGS.capabilities;
  const hasTools = activeTools.screenshot || activeTools.speak || activeTools.notify;
  const versionSupport = supportsClientMcp(lifecycle.contract, lifecycle.connection.version);

  useEffect(() => () => approvalRequester.dispose(), [approvalRequester]);

  useEffect(() => {
    const abort = new AbortController();
    let active = true;
    let initialized = false;
    let connection: ReturnType<typeof connectClientMcp> | undefined;
    let handshakeTimer: ReturnType<typeof setTimeout> | undefined;
    const report = (next: ClientMcpStatus) => { if (active) setStatus(next); };
    const stopHandshakeTimer = () => { if (handshakeTimer) clearTimeout(handshakeTimer); handshakeTimer = undefined; };
    const armHandshakeTimer = () => {
      stopHandshakeTimer();
      handshakeTimer = setTimeout(() => {
        if (initialized || !active) return;
        report('unavailable');
        abort.abort();
        void connection?.close();
      }, MCP_HANDSHAKE_TIMEOUT_MS);
    };
    const current = (capability?: keyof typeof activeTools) => {
      const latest = store.getState().registry.connections.find(({ id }) => id === connectionId);
      const config = parseClientMcpSettings(latest?.clientMcp);
      return active && !abort.signal.aborted && latest?.enabled === true && config.enabled
        && (!capability || config.capabilities[capability]) && isCurrentClient(client);
    };

    if (Platform.OS === 'web') { report('unsupported'); return () => { active = false; abort.abort(); }; }
    if (!entry?.enabled || !settings.enabled || !hasTools) { report('off'); return () => { active = false; abort.abort(); }; }
    if (versionSupport === false) { report('unsupported'); return () => { active = false; abort.abort(); }; }
    if (versionSupport === undefined) { report('unknown'); return () => { active = false; abort.abort(); }; }
    if (!foreground || !connected) {
      report(lifecycle.connection.status === 'error' && (lifecycle.connection.kind === 'auth' || lifecycle.connection.kind === 'entitlement') ? 'auth-required' : 'offline');
      return () => { active = false; abort.abort(); };
    }
    if (headers.failed) { report('auth-required'); return () => { active = false; abort.abort(); }; }
    if (!headers.ready) { report('connecting'); return () => { active = false; abort.abort(); }; }

    report('connecting');
    armHandshakeTimer();
    const NativeSocket = function(url: string | URL, options?: { headers?: Record<string, string> }) {
      const socket = openOpenCodeWebSocket(String(url), { headers: options?.headers, rejectRedirects: true });
      socket.addEventListener('message', (event) => {
        if (!active || typeof event.data !== 'string') return;
        try {
          const value = JSON.parse(event.data) as { method?: unknown };
          if (value.method !== 'notifications/initialized') return;
          initialized = true;
          stopHandshakeTimer();
          report('available');
        } catch { /* the SDK owns MCP message parsing */ }
      });
      socket.addEventListener('open', () => { if (active && !initialized) report('connecting'); });
      socket.addEventListener('close', () => {
        if (!active) return;
        if (initialized) initialized = false;
        report('connecting');
      });
      return socket;
    } as unknown as typeof WebSocket;

    const tools = createClientMcpTools({
      signal: abort.signal,
      screenshot: async (sessionID) => {
        if (!current('screenshot')) throw new Error(t('settings:clientMcp.errors.unavailable'));
        if (!screenshotEligible(pathnameRef.current) || !viewRef.current) throw new Error(t('settings:clientMcp.errors.screenUnavailable'));
        const latestCatalog = store.getState().catalogs[connectionId]?.catalog;
        const title = sessionTitle(latestCatalog, sessionID) || t('settings:clientMcp.approval.unknownSession');
        if (!await approvalRequester.request({ sessionID, sessionTitle: title }, abort.signal)) throw new Error(t('settings:clientMcp.errors.rejected'));
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        if (!current('screenshot') || !screenshotEligible(pathnameRef.current) || !viewRef.current) throw new Error(t('settings:clientMcp.errors.unavailable'));
        const data = await captureClientMcpScreenshot(viewRef, width, height, MAX_SCREENSHOT_EDGE);
        if (!current('screenshot')) throw new Error(t('settings:clientMcp.errors.unavailable'));
        if (decodeBase64Bytes(data) > MAX_SCREENSHOT_BYTES) throw new Error(t('settings:clientMcp.errors.imageTooLarge'));
        return { data, mimeType: 'image/jpeg', text: t('settings:clientMcp.results.screenshot') };
      },
      speak: async (text, signal) => {
        if (!current('speak')) throw new Error(t('settings:clientMcp.errors.unavailable'));
        if (Object.values(store.getState().conversation).some((item) => item
          && (item.phase !== 'off' || item.readbackPhase !== 'idle'))) throw new Error(t('settings:clientMcp.errors.audioBusy'));
        const currentPreferences = store.getState().shell.chatPreferences;
        const controller = new AbortController();
        const cancel = () => controller.abort();
        signal.addEventListener('abort', cancel, { once: true });
        let timer: ReturnType<typeof setTimeout> | undefined;
        let started = false;
        try {
          await new Promise<void>((resolve, reject) => {
            const onAbort = () => reject(new Error(t('settings:clientMcp.errors.cancelled')));
            controller.signal.addEventListener('abort', onAbort, { once: true });
            timer = setTimeout(() => { controller.abort(); reject(new Error(t('settings:clientMcp.errors.speechTimeout'))); }, SPEECH_START_TIMEOUT_MS);
            void speakText({
              text, language: currentPreferences.speechLocale, rate: currentPreferences.speechRate,
              playback: getSpeechPlayback({
                ttsEngine: currentPreferences.ttsEngine, localTtsPackId: currentPreferences.localTtsPackId,
                localTtsSpeakerId: currentPreferences.localTtsSpeakerId, speechVoiceId: currentPreferences.speechVoiceId,
              }),
              maxChars: 500, interrupt: false, fallbackToSystem: false, signal: controller.signal,
              onStart: () => { started = true; resolve(); },
              onError: (error) => { if (!started) reject(error); },
            }).then((result) => { if (!result && !started) reject(new Error(t('settings:clientMcp.errors.speechUnavailable'))); }, reject);
          });
          return t('settings:clientMcp.results.speechStarted');
        } finally {
          if (timer) clearTimeout(timer);
          signal.removeEventListener('abort', cancel);
        }
      },
      notify: async (title, message, sessionID) => {
        if (!current('notify')) throw new Error(t('settings:clientMcp.errors.unavailable'));
        const state = store.getState();
        const sessions = state.catalogs[connectionId]?.catalog.sessions ?? [];
        await notifyMobileAgent({ title, message, connectionScope, sessionID, sessions, policies: state.shell.sessionNotificationPolicies, signal: abort.signal });
        return t('settings:clientMcp.results.notificationScheduled');
      },
    });
    const enabledTools = tools.filter((tool) => settings.capabilities[tool.name as keyof typeof settings.capabilities]);

    connection = connectClientMcp({
      url: clientMcpBaseUrl(connectionSettings.serverUrl), directory: directory || undefined,
      name: 'mobile', headers: headers.headers, tools: enabledTools, WebSocket: NativeSocket,
    });
    return () => {
      active = false;
      stopHandshakeTimer();
      abort.abort();
      approvalRequester.cancel();
      void connection?.close();
    };
  }, [approvalRequester, connectionId, connectionScope, entry?.enabled, foreground,
    hasTools, headers, lifecycle.connection.kind, lifecycle.connection.status, lifecycle.connection.version, lifecycle.contract,
    client, connected, connectionSettings.serverUrl, directory, identity.authRevision, isCurrentClient, settings,
    store, t, versionSupport, width, height]);

  const statusText = t(`settings:clientMcp.status.${status}`);
  return <ClientMcpStatusProvider value={{ connectionId, status }}>
    <View ref={viewRef} collapsable={false} style={{ flex: 1 }}>{children}</View>
    <ClientMcpApprovalSheet approval={approval} statusText={statusText}
      onApprove={() => approvalRequester.approve()} onReject={() => approvalRequester.reject()} />
  </ClientMcpStatusProvider>;
}
