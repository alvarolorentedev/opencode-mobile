import type { PluginGuiAppInstanceConfig, PluginGuiHostEvent, PluginGuiHostState } from '@/features/extensions/model/plugin-gui-host';
import { formatPluginDiagnostic, PluginGuiError, pluginGuiStage, sanitizePluginDiagnostic, type PluginGuiDiagnostic, type PluginGuiInitializationStage } from '@/features/extensions/model/plugin-gui';
import { pluginGuiDiagnostics } from '@/features/extensions/model/plugin-gui-diagnostics';
import { createPsychoscriptDocument } from '@/features/extensions/ui/plugin-gui-document';
import { compilePluginModules, parsePluginTranslations } from '@/features/extensions/ui/plugin-gui-runtime';

type Instance = {
  config: PluginGuiAppInstanceConfig;
  signature: string;
  iframe: HTMLIFrameElement;
  ready: boolean;
  lastSeq: number;
  state?: PluginGuiHostState;
  lastSentStateSig: string | null;
};

export type PluginGuiAppDomInput = {
  container: HTMLElement;
  instances: readonly PluginGuiAppInstanceConfig[];
  states: Record<string, PluginGuiHostState | undefined>;
  events: readonly PluginGuiHostEvent[];
  onHostCall: (request: { instanceId: string; kind: string; payload: unknown }) => Promise<unknown>;
  onError: (instanceId: string, code: string, message: string) => void;
};

function signature(config: PluginGuiAppInstanceConfig) {
  return JSON.stringify([
    config.pluginId, config.revision, config.contract, config.app, config.entry,
    config.capabilities, config.options, config.files.length,
  ]);
}

export function createPluginGuiAppDomHost(input: PluginGuiAppDomInput) {
  const instances = new Map<string, Instance>();
  const recentEvents: PluginGuiHostEvent[] = [];
  const removalTimers = new Set<ReturnType<typeof setTimeout>>();
  let disposed = false;

  function send(instance: Instance, message: unknown) {
    if (!disposed && instance.iframe.contentWindow) instance.iframe.contentWindow.postMessage(message, '*');
  }

  function sendState(instance: Instance, state: PluginGuiHostState | undefined) {
    if (!state) return;
    const signature = JSON.stringify(state);
    if (signature === instance.lastSentStateSig) {
      pluginGuiDiagnostics.increment('hostStateMessagesSuppressed');
      return;
    }
    instance.lastSentStateSig = signature;
    pluginGuiDiagnostics.increment('hostStateMessagesSent');
    send(instance, { type: 'host-state', state });
  }

  function report(instanceId: string, error: unknown, code = 'runtime-initialization-failed', stage: PluginGuiInitializationStage = 'sandbox-bootstrap', known?: PluginGuiAppInstanceConfig) {
    const config = known ?? instances.get(instanceId)?.config;
    const value = error instanceof PluginGuiError
      ? error
      : new PluginGuiError(code as PluginGuiError['code'], error instanceof Error ? error.message : String(error));
    const diagnostic = sanitizePluginDiagnostic(value.diagnostic ?? {
      pluginId: config?.pluginId ?? instanceId,
      revision: config?.revision,
      half: 'app',
      stage,
      name: error instanceof Error ? error.name : value.name,
      message: value.message,
      stack: error instanceof Error ? error.stack : value.stack,
      appVersion: config?.appVersion,
    });
    if (!disposed) input.onError(instanceId, value.code, formatPluginDiagnostic(diagnostic));
  }

  function deliver(instance: Instance, entry: PluginGuiHostEvent) {
    if (entry.seq <= instance.lastSeq || entry.instanceId !== instance.config.instanceId) return;
    instance.lastSeq = entry.seq;
    if ('callback' in entry) send(instance, { type: 'host-callback', handler: entry.callback.handler, args: entry.callback.args });
    else send(instance, { type: 'host-event', subscriptionId: entry.subscriptionId, event: entry.event });
  }

  function disposeInstance(instance: Instance, reason: string) {
    instance.iframe.contentWindow?.postMessage({ type: 'dispose', reason }, '*');
    instance.iframe.style.display = 'none';
    pluginGuiDiagnostics.increment('appHostsDisposed');
    pluginGuiDiagnostics.increment('sandboxDisposed');
    const timer = setTimeout(() => {
      removalTimers.delete(timer);
      instance.iframe.remove();
    }, 100);
    removalTimers.add(timer);
  }

  function createInstance(config: PluginGuiAppInstanceConfig) {
    const cacheKey = `${config.pluginId}:${config.revision}`;
    let modules: Record<string, string>;
    let translations: Record<string, Record<string, string>>;
    try {
      modules = compilePluginModules(config.files, cacheKey);
      translations = parsePluginTranslations(config.files, cacheKey);
    } catch (error) {
      report(config.instanceId, error, 'runtime-initialization-failed', 'module-transformation', config);
      return;
    }
    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.tabIndex = -1;
    Object.assign(iframe.style, { width: '1px', height: '1px', opacity: '0', pointerEvents: 'none', border: '0', position: 'absolute' });
    const state = input.states[config.instanceId] ?? config.state;
    const instance: Instance = {
      config, signature: signature(config), iframe, ready: false, lastSeq: 0, state,
      lastSentStateSig: JSON.stringify(state ?? null),
    };
    pluginGuiDiagnostics.increment('appHostsCreated');
    instances.set(config.instanceId, instance);
    input.container.appendChild(iframe);
    iframe.srcdoc = createPsychoscriptDocument({
      instanceId: config.instanceId,
      pluginId: config.pluginId,
      revision: config.revision,
      half: 'app',
      contract: config.contract,
      capabilities: config.capabilities,
      entry: config.entry,
      app: config.app,
      options: config.options,
      modules,
      locale: config.locale,
      translations,
      appVersion: config.appVersion,
      platform: config.platform,
      server: undefined,
      state: instance.state,
      dark: false,
    });
  }

  function onMessage(event: MessageEvent) {
    if (disposed) return;
    let instance: Instance | undefined;
    for (const candidate of instances.values()) {
      if (candidate.iframe.contentWindow === event.source) { instance = candidate; break; }
    }
    if (!instance) return;
    const message = event.data as Record<string, unknown> | undefined;
    if (!message || typeof message !== 'object') return;
    if (message.type === 'ready') {
      instance.ready = true;
      pluginGuiDiagnostics.increment('sandboxReady');
      const setupMs = Number(message.setupMs);
      if (Number.isFinite(setupMs) && setupMs >= 0) pluginGuiDiagnostics.observe('sandboxSetupMs', setupMs);
      const latest = input.states[instance.config.instanceId] ?? instance.state;
      if (latest) sendState(instance, latest);
      for (const entry of recentEvents) deliver(instance, entry);
    } else if (message.type === 'error') {
      const code = typeof message.code === 'string' ? message.code : 'plugin-execution-failed';
      const text = typeof message.message === 'string' ? message.message : 'The plugin app half failed.';
      const diagnostic = sanitizePluginDiagnostic({
        pluginId: instance.config.pluginId,
        revision: instance.config.revision,
        half: 'app',
        stage: pluginGuiStage(message.stage),
        name: typeof message.name === 'string' ? message.name : undefined,
        message: text,
        stack: typeof message.stack === 'string' ? message.stack : undefined,
        appVersion: instance.config.appVersion,
        ...(message.missingImport && typeof message.missingImport === 'object' ? {
          missingImport: message.missingImport as PluginGuiDiagnostic['missingImport'],
        } : {}),
      });
      input.onError(instance.config.instanceId, code, formatPluginDiagnostic(diagnostic));
    } else if (message.type === 'host') {
      const id = Number(message.id);
      const kind = String(message.kind ?? '');
      const payload = message.payload ?? {};
      void Promise.resolve().then(() => input.onHostCall({ instanceId: instance!.config.instanceId, kind, payload })).then(
        (value) => send(instance!, { type: 'host-result', id, ok: true, value }),
        (cause: unknown) => send(instance!, { type: 'host-result', id, ok: false, error: cause instanceof Error ? cause.message : String(cause) }),
      );
    }
  }
  window.addEventListener('message', onMessage);

  function sync(next: readonly PluginGuiAppInstanceConfig[]) {
    if (disposed) return;
    const wanted = new Set(next.map((config) => config.instanceId));
    for (const [id, instance] of [...instances]) {
      if (!wanted.has(id)) {
        instances.delete(id);
        disposeInstance(instance, 'disable');
      }
    }
    for (const config of next) {
      const existing = instances.get(config.instanceId);
      const nextSignature = signature(config);
      if (existing && existing.signature === nextSignature) {
        existing.config = config;
        continue;
      }
      if (existing) {
        instances.delete(config.instanceId);
        disposeInstance(existing, 'reload');
      }
      createInstance(config);
    }
  }

  function pushStates(states: Record<string, PluginGuiHostState | undefined>) {
    for (const instance of instances.values()) {
      const next = states[instance.config.instanceId];
      if (!next) continue;
      instance.state = next;
      if (instance.ready) sendState(instance, next);
    }
  }

  function pushEvents(events: readonly PluginGuiHostEvent[]) {
    for (const entry of events) {
      if (recentEvents.some((item) => item.seq === entry.seq)) continue;
      recentEvents.push(entry);
      if (recentEvents.length > 128) recentEvents.shift();
      for (const instance of instances.values()) deliver(instance, entry);
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    window.removeEventListener('message', onMessage);
    for (const instance of instances.values()) disposeInstance(instance, 'quit');
    instances.clear();
    for (const timer of removalTimers) clearTimeout(timer);
    removalTimers.clear();
  }

  return { sync, pushStates, pushEvents, dispose };
}
