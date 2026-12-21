import { transform, type Transform } from 'sucrase';
import {
  PluginGuiError,
  pluginGuiStage,
  pluginRpcAllowed,
  sanitizePluginDiagnostic,
  type PluginGuiBundle,
  type PluginGuiDiagnostic,
  type PluginGuiFile,
  type PluginGuiHostProps,
  type PluginGuiPanel,
  type PluginGuiTheme,
} from '@/features/extensions/model/plugin-gui';
import type { PluginGuiHostEvent } from '@/features/extensions/model/plugin-gui-host';
import { nowMs, pluginGuiDiagnostics } from '@/features/extensions/model/plugin-gui-diagnostics';
import { createPsychoscriptDocument } from '@/features/extensions/ui/plugin-gui-document';
import { renderPluginGui, unmountPluginGui } from '@/features/extensions/ui/plugin-gui-renderer';

const hostCss = (theme: PluginGuiTheme) => `
:host {
  --background: ${theme.background};
  --foreground: ${theme.foreground};
  --border: ${theme.border};
  --primary: ${theme.tint};
  --surface: ${theme.surface};
  color: ${theme.foreground};
  background: ${theme.background};
  font-family: system-ui, -apple-system, sans-serif;
  font-size: 13px;
  line-height: 1.45;
}
* { box-sizing: border-box; }
button, input, select, textarea { font: inherit; }
.plugin-root { height: 100%; width: 100%; overflow: auto; }
`;

export type PluginHost = {
  title: string;
  panels: PluginGuiPanel[];
  selectPanel(panelId: string): void;
  pushState(state: unknown): void;
  pushEvents(events: readonly PluginGuiHostEvent[]): void;
  dispose(): void;
};

type SandboxMessage = Record<string, unknown> & { type?: string };

function moduleTransforms(file: PluginGuiFile): Transform[] {
  const path = file.path.toLowerCase();
  const transforms: Transform[] = ['imports'];
  if (path.endsWith('.ts') || path.endsWith('.tsx')) transforms.push('typescript');
  if (path.endsWith('.tsx') || path.endsWith('.jsx')) transforms.push('jsx');
  return transforms;
}

const SOURCE_MODULE = /\.(js|jsx|ts|tsx|cjs|mjs)$/;

const MAX_COMPILED_PACKAGES = 16;
const compiledPackages = new Map<string, Record<string, string>>();
const parsedTranslations = new Map<string, Record<string, Record<string, string>>>();

function packageFingerprint(files: PluginGuiFile[]) {
  let hash = 2166136261;
  let length = 0;
  for (const file of files) {
    const value = `${file.path}\0${file.content}\0`;
    length += value.length;
    for (let index = 0; index < value.length; index += 1) {
      hash ^= value.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
  }
  return `${files.length}:${length}:${hash >>> 0}`;
}

function lruGet<T>(cache: Map<string, T>, key: string) {
  const value = cache.get(key);
  if (value === undefined) return undefined;
  cache.delete(key);
  cache.set(key, value);
  return value;
}

function lruSet<T>(cache: Map<string, T>, key: string, value: T, limit: number, field: 'moduleCacheEvictions') {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > limit) {
    const oldest = cache.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    cache.delete(oldest);
    pluginGuiDiagnostics.increment(field);
  }
}

export function compilePluginModules(files: PluginGuiFile[], cacheKey?: string): Record<string, string> {
  const key = packageFingerprint(files);
  const fullKey = cacheKey ? `${cacheKey}:${key}` : key;
  const cached = lruGet(compiledPackages, fullKey);
  if (cached) {
    pluginGuiDiagnostics.increment('moduleCacheHits');
    return cached;
  }
  const started = nowMs();
  const modules: Record<string, string> = {};
  for (const file of files) {
    const lower = file.path.toLowerCase();
    if (!SOURCE_MODULE.test(lower)) continue;
    try {
      modules[file.path] = transform(file.content, {
        transforms: moduleTransforms(file),
        filePath: file.path,
        jsxPragma: 'ui.el',
        jsxFragmentPragma: 'ui.fragment',
        production: true,
      }).code;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      throw new PluginGuiError('runtime-initialization-failed', `Could not compile ${file.path}: ${message}`);
    }
  }
  pluginGuiDiagnostics.increment('moduleCompilations');
  pluginGuiDiagnostics.observe('moduleCompileMs', nowMs() - started);
  lruSet(compiledPackages, fullKey, modules, MAX_COMPILED_PACKAGES, 'moduleCacheEvictions');
  return modules;
}

export function parsePluginTranslations(files: PluginGuiFile[], cacheKey?: string): Record<string, Record<string, string>> {
  const fingerprint = packageFingerprint(files);
  const key = cacheKey ? `${cacheKey}:${fingerprint}` : fingerprint;
  const cached = lruGet(parsedTranslations, key);
  if (cached) return cached;
  const translations: Record<string, Record<string, string>> = {};
  for (const file of files) {
    if (!/^locales\/[^/]+\.json$/i.test(file.path)) continue;
    const locale = file.path.slice('locales/'.length, -'.json'.length);
    try {
      const parsed = JSON.parse(file.content) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      const catalog: Record<string, string> = {};
      for (const [key, value] of Object.entries(parsed)) {
        if (typeof value === 'string') catalog[key] = value;
      }
      translations[locale] = catalog;
    } catch {
      throw new PluginGuiError('manifest-invalid', `The plugin locale ${file.path} is not valid JSON.`);
    }
  }
  lruSet(parsedTranslations, key, translations, MAX_COMPILED_PACKAGES, 'moduleCacheEvictions');
  return translations;
}

function capabilityError(bundle: PluginGuiBundle, capability: string) {
  return new PluginGuiError(
    'unsupported-capability',
    `${bundle.manifest.name} did not declare the "${capability}" capability.`,
  );
}

function makeHostId(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Runs a Psychoscript package in an opaque-origin iframe and mounts its declarative tree in trusted DOM. */
export function createPluginHost(input: PluginGuiHostProps & { container: HTMLElement }): PluginHost {
  const shadow = input.container.shadowRoot ?? input.container.attachShadow({ mode: 'open' });
  shadow.replaceChildren();
  const style = document.createElement('style');
  style.textContent = hostCss(input.theme);
  shadow.appendChild(style);
  const mount = document.createElement('div');
  mount.className = 'plugin-root';
  shadow.appendChild(mount);

  const cacheKey = `${input.bundle.manifest.id}:${input.bundle.revision}`;
  let modules: Record<string, string>;
  let translations: Record<string, Record<string, string>>;
  try {
    modules = compilePluginModules(input.bundle.files, cacheKey);
    translations = parsePluginTranslations(input.bundle.files, cacheKey);
  } catch (cause) {
    if (cause instanceof PluginGuiError) {
      throw new PluginGuiError(cause.code, cause.message, {
        pluginId: input.pluginId,
        revision: input.bundle.revision,
        half: 'window',
        stage: cause.code === 'manifest-invalid' ? 'manifest-validation' : 'module-transformation',
        name: cause.name,
        message: cause.message,
        stack: cause.stack,
        appVersion: input.appVersion,
      });
    }
    throw cause;
  }
  const instanceId = input.instanceId ?? makeHostId(input.pluginId);
  const iframe = document.createElement('iframe');
  iframe.setAttribute('sandbox', 'allow-scripts');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.tabIndex = -1;
  Object.assign(iframe.style, {
    position: 'absolute',
    width: '1px',
    height: '1px',
    opacity: '0',
    pointerEvents: 'none',
    border: '0',
  });
  shadow.appendChild(iframe);

  let disposed = false;
  let panels: PluginGuiPanel[] = [];
  let selectedPanelId = input.panelId;
  let title = input.label;
  let hostState: unknown = input.hostState;
  let lastSentStateSig = JSON.stringify(hostState ?? null);
  let pendingEvents: readonly PluginGuiHostEvent[] = [];
  let ready = false;
  let lastSeq = 0;
  let rendered = false;
  const createdAt = nowMs();
  pluginGuiDiagnostics.increment('windowHostsCreated');

  const fail = (code: PluginGuiError['code'], message: string, diagnostic?: PluginGuiDiagnostic) => {
    if (!disposed) void input.onError(new PluginGuiError(code, message, diagnostic));
  };
  const diagnosticOf = (message: SandboxMessage, stage: PluginGuiDiagnostic['stage']): PluginGuiDiagnostic => sanitizePluginDiagnostic({
    pluginId: input.pluginId,
    revision: input.bundle.revision,
    half: 'window',
    stage,
    name: typeof message.name === 'string' ? message.name : undefined,
    message: typeof message.message === 'string' ? message.message : 'The plugin failed.',
    stack: typeof message.stack === 'string' ? message.stack : undefined,
    appVersion: input.appVersion,
    ...(message.missingImport && typeof message.missingImport === 'object' ? {
      missingImport: message.missingImport as PluginGuiDiagnostic['missingImport'],
    } : {}),
  });
  const send = (message: unknown) => {
    if (!disposed) iframe.contentWindow?.postMessage(message, '*');
  };
  const sendState = (state: unknown) => {
    const signature = JSON.stringify(state ?? null);
    if (signature === lastSentStateSig) {
      pluginGuiDiagnostics.increment('hostStateMessagesSuppressed');
      return;
    }
    lastSentStateSig = signature;
    pluginGuiDiagnostics.increment('hostStateMessagesSent');
    send({ type: 'host-state', state });
  };
  const deliverEvents = (events: readonly PluginGuiHostEvent[]) => {
    if (!ready || disposed) return;
    for (const entry of events) {
      if (entry.seq <= lastSeq || entry.instanceId !== instanceId) continue;
      lastSeq = entry.seq;
      if ('callback' in entry) send({ type: 'host-callback', handler: entry.callback.handler, args: entry.callback.args });
      else send({ type: 'host-event', subscriptionId: entry.subscriptionId, event: entry.event });
    }
  };

  const onMessage = (event: MessageEvent) => {
    if (disposed || event.source !== iframe.contentWindow) return;
    const message = event.data as SandboxMessage | undefined;
    if (!message || typeof message !== 'object') return;

    if (message.type === 'stage') {
      input.onStage?.(pluginGuiStage(message.stage));
    } else if (message.type === 'ready') {
      ready = true;
      pluginGuiDiagnostics.increment('sandboxReady');
      const setupMs = Number(message.setupMs);
      if (Number.isFinite(setupMs) && setupMs >= 0) pluginGuiDiagnostics.observe('sandboxSetupMs', setupMs);
      const statsHandlers = message.stats && typeof message.stats === 'object'
        ? Number((message.stats as { handlers?: unknown }).handlers)
        : NaN;
      if (Number.isFinite(statsHandlers)) pluginGuiDiagnostics.maximize('maxHandlers', statsHandlers);
      panels = Array.isArray(message.panels)
        ? message.panels
            .filter((panel): panel is PluginGuiPanel =>
              Boolean(panel && typeof panel === 'object' && typeof (panel as PluginGuiPanel).id === 'string' && typeof (panel as PluginGuiPanel).title === 'string'),
            )
            .map((panel) => ({ id: panel.id, title: panel.title }))
        : [];
      sendState(hostState);
      void input.onPanels(panels);
      const selected = panels.find((panel) => panel.id === selectedPanelId) ?? panels[0];
      if (selected) {
        selectedPanelId = selected.id;
        title = selected.title;
        send({ type: 'select-panel', panelId: selected.id });
      }
      const queued = pendingEvents;
      pendingEvents = [];
      if (queued.length) deliverEvents(queued);
    } else if (message.type === 'render') {
      pluginGuiDiagnostics.increment('renderRequests');
      if (!ready) {
        fail('runtime-initialization-failed', 'The plugin rendered before it finished initializing.', diagnosticOf({ message: 'The plugin rendered before it finished initializing.' }, 'first-render'));
        return;
      }
      const panelId = typeof message.panelId === 'string' ? message.panelId : selectedPanelId;
      if (selectedPanelId && panelId !== selectedPanelId) return;
      const stats = message.stats && typeof message.stats === 'object' ? message.stats as { handlers?: unknown; suppressed?: unknown } : undefined;
      const handlers = Number(stats?.handlers);
      if (Number.isFinite(handlers)) pluginGuiDiagnostics.maximize('maxHandlers', handlers);
      if (Number.isFinite(Number(stats?.suppressed))) pluginGuiDiagnostics.increment('renderSuppressed', Number(stats?.suppressed));
      try {
        renderPluginGui(mount, message.tree, input.theme, (handler, payload) => {
          send({ type: 'event', id: handler, event: payload });
        });
        if (typeof message.title === 'string') title = message.title;
        if (!rendered) {
          rendered = true;
          pluginGuiDiagnostics.increment('firstRenders');
          pluginGuiDiagnostics.observe('firstRenderMs', nowMs() - createdAt);
          input.onRendered?.();
        }
      } catch (cause) {
        const error = cause instanceof PluginGuiError
          ? cause
          : new PluginGuiError('unsupported-component', cause instanceof Error ? cause.message : String(cause));
        void input.onError(error);
      }
    } else if (message.type === 'rendered' || message.type === 'empty') {
      if (!rendered) {
        rendered = true;
        pluginGuiDiagnostics.increment('firstRenders');
        pluginGuiDiagnostics.observe('firstRenderMs', nowMs() - createdAt);
        input.onRendered?.();
      }
      if (message.type === 'empty') void input.onEmpty();
    } else if (message.type === 'error') {
      const code = typeof message.code === 'string' ? message.code as PluginGuiError['code'] : 'plugin-execution-failed';
      const diagnostic = diagnosticOf(message, pluginGuiStage(message.stage));
      fail(code, diagnostic.message, diagnostic);
    } else if (message.type === 'host') {
      const id = Number(message.id);
      const kind = String(message.kind ?? '');
      const payload = (message.payload ?? {}) as Record<string, unknown>;
      const respond = (promise: Promise<unknown>) => {
        void promise.then(
          (value) => send({ type: 'host-result', id, ok: true, value }),
          (cause: unknown) => send({ type: 'host-result', id, ok: false, error: cause instanceof Error ? cause.message : String(cause) }),
        );
      };
      if (input.onHostCall) {
        respond(Promise.resolve().then(() => input.onHostCall!({ instanceId, kind, payload })));
      } else if (kind === 'rpc') {
        const rpcID = String(payload.rpcID ?? '');
        if (!input.bundle.manifest.capabilities.some((capability) => capability === 'server-rpc' || capability === 'server-write')) {
          respond(Promise.reject(capabilityError(input.bundle, 'server-rpc')));
        } else if (!pluginRpcAllowed(input.bundle.manifest.id, rpcID)) {
          respond(Promise.reject(new PluginGuiError('rpc-connection-failed', `This plugin cannot call the "${rpcID}" RPC.`)));
        } else {
          respond(input.onRpc({
            rpcID,
            method: String(payload.method ?? ''),
            input: payload.input,
            directory: input.session.directory,
          }));
        }
      } else if (kind === 'sessions-get') {
        const sessionID = String(payload.sessionID ?? '');
        if (sessionID !== input.session.id) {
          respond(Promise.reject(new PluginGuiError('unsupported-capability', 'This plugin can only read the current session.')));
        } else {
          respond(input.onSessionGet({ sessionID }));
        }
      } else if (kind === 'sessions-list') {
        respond(Promise.resolve([{
          id: input.session.id,
          directory: input.session.directory,
          title: input.session.title,
        }]));
      } else {
        respond(Promise.reject(new PluginGuiError('unsupported-component', 'The mobile plugin host does not provide that service.')));
      }
    }
  };

  window.addEventListener('message', onMessage);
  iframe.srcdoc = createPsychoscriptDocument({
    instanceId,
    pluginId: input.bundle.manifest.id,
    revision: input.bundle.revision,
    half: 'window',
    contract: input.bundle.manifest.contract,
    capabilities: input.bundle.manifest.capabilities,
    entry: input.bundle.manifest.entry,
    ...(input.bundle.manifest.app ? { app: input.bundle.manifest.app } : {}),
    options: input.bundle.options,
    modules,
    locale: input.locale,
    translations,
    appVersion: input.appVersion,
    session: input.session,
    server: { ...input.server, key: input.server.id, isLocal: false },
    state: hostState,
    panelId: selectedPanelId,
    dark: input.theme.mode === 'dark',
  });

  return {
    get title() {
      return title;
    },
    get panels() {
      return panels;
    },
    selectPanel(panelId: string) {
      if (!panels.some((panel) => panel.id === panelId)) return;
      selectedPanelId = panelId;
      send({ type: 'select-panel', panelId });
    },
    pushState(next: unknown) {
      hostState = next;
      if (ready) sendState(next);
    },
    pushEvents(events: readonly PluginGuiHostEvent[]) {
      if (disposed) return;
      if (!ready) {
        pendingEvents = events;
        return;
      }
      deliverEvents(events);
    },
    dispose() {
      if (disposed) return;
      send({ type: 'dispose', reason: 'window-close' });
      disposed = true;
      pluginGuiDiagnostics.increment('windowHostsDisposed');
      pluginGuiDiagnostics.increment('sandboxDisposed');
      window.removeEventListener('message', onMessage);
      unmountPluginGui(mount);
      mount.replaceChildren();
      style.remove();
      iframe.style.display = 'none';
      window.setTimeout(() => iframe.remove(), 100);
    },
  };
}
