/**
 * Runs inside a sandboxed iframe. It must not close over host modules: the
 * function is serialized into the iframe document and has no network or DOM
 * access to the trusted renderer.
 */
export function psychoscriptSandbox(cfg: {
  instanceId: string;
  pluginId: string;
  half: 'app' | 'window';
  contract: string;
  capabilities: string[];
  entry: string;
  app?: string;
  options: Record<string, unknown>;
  modules: Record<string, string>;
  appVersion?: string;
  platform?: string;
  locale: string;
  translations: Record<string, Record<string, string>>;
  session?: { id: string; directory: string; title?: string };
  server?: { id: string; name: string; url: string; builtin: boolean; key?: string; isLocal?: boolean };
  state?: Record<string, any>;
  localeName?: string;
  panelId?: string;
  dark: boolean;
}, platformFactory: (cfg: any, env: any) => any) {
  cfg.half = cfg.half ?? 'window';
  const post = (message: unknown) => window.parent.postMessage(message, '*');
  let currentStage = 'sandbox-bootstrap';
  function stage(next: string) {
    currentStage = next;
    (window as any).__opencodePsychoscriptStage = next;
    post({ type: 'stage', stage: next, half: cfg.half });
  }
  stage('sandbox-bootstrap');
  const nativeSetTimeout = window.setTimeout.bind(window);
  const nativeClearTimeout = window.clearTimeout.bind(window);
  const nativeSetInterval = window.setInterval.bind(window);
  const nativeClearInterval = window.clearInterval.bind(window);
  const host = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  const handlers = new Map<number, (...args: unknown[]) => unknown>();
  const signals = new Set<any>();
  const timers = new Map<number, { id: number; interval: boolean; callback: () => unknown; delay: number; args: unknown[]; native?: number; running: boolean; startedAt: number; remaining: number }>();
  let hostId = 0, handlerId = 0, timerId = 0, disposed = false, setupDone = false, scheduleRender = () => {};
  let hidden = false;
  const state: Record<string, any> = {
    servers: [], current: null, sessions: [], routed: null, route: { kind: 'home' }, connected: true, visible: true, locale: cfg.locale,
    ...(cfg.state ?? {}),
  };
  hidden = state.visible === false;
  if (cfg.server && !state.servers?.length) {
    state.servers = [{ ...cfg.server, key: cfg.server.key ?? cfg.server.id, state: 'ready', isLocal: Boolean(cfg.server.isLocal), current: true }];
    state.current = cfg.server.key ?? cfg.server.id;
  }
  if (!state.routed && cfg.session?.id) state.routed = { id: cfg.session.id, serverId: cfg.server?.key ?? cfg.server?.id ?? '', directory: cfg.session.directory, title: cfg.session.title, busy: false };
  let sessionView = cfg.session ?? { id: '', directory: '' };
  let lastServerSig = JSON.stringify({ servers: state.servers, current: state.current, connected: state.connected });
  let lastSessions = JSON.stringify(state.sessions), lastRouted = JSON.stringify(state.routed);
  let lastRoute = JSON.stringify(state.route), lastVisible = state.visible;

  function fail(code: string, message: string): never {
    const error = new Error(message) as Error & { pluginGuiCode?: string };
    error.pluginGuiCode = code;
    throw error;
  }
  function report(error: unknown, code = 'plugin-execution-failed') {
    if (disposed) return;
    const typed = error as { pluginGuiCode?: string; pluginGuiStage?: string } | undefined;
    const message = error instanceof Error ? error.message : String(error);
    post({
      type: 'error',
      code: typed?.pluginGuiCode ?? code,
      stage: typed?.pluginGuiStage ?? currentStage,
      name: error instanceof Error ? error.name : undefined,
      message,
      stack: error instanceof Error && typeof error.stack === 'string' ? error.stack : undefined,
      half: cfg.half,
      pluginId: cfg.pluginId,
    });
  }
  window.addEventListener('unhandledrejection', (event) => report(event.reason));
  function encode(value: unknown, seen = new WeakSet<object>()): unknown {
    if (typeof value === 'function') {
      const id = ++handlerId;
      handlers.set(id, value as (...args: unknown[]) => unknown);
      return { __handler: id };
    }
    if (value === null || typeof value !== 'object') {
      return typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean' ? value : null;
    }
    if (seen.has(value)) return null;
    seen.add(value);
    if (Array.isArray(value)) return value.map((entry) => encode(entry, seen));
    const output: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) output[key] = encode(entry, seen);
    return output;
  }
  function callHost(kind: string, payload: unknown) {
    return new Promise<unknown>((resolve, reject) => {
      if (disposed) { reject(new Error('The plugin half was disposed.')); return; }
      const id = ++hostId;
      host.set(id, { resolve, reject });
      post({ type: 'host', id, kind, payload: encode(payload) });
    });
  }
  function onceHost(kind: string, payload: unknown) {
    void callHost(kind, payload).catch((error) => report(error));
  }

  function makeSignal(topic?: string, params?: unknown) {
    const subscriptions = new Set<(...args: unknown[]) => void>();
    const signal: any = { subscriptions, __topic: topic, __subscriptionId: undefined };
    let version = 0;
    function disconnectListener(callback: () => void) {
      subscriptions.delete(callback);
      if (topic === 'server-event' && signal.__subscriptionId && subscriptions.size === 0) {
        const id = signal.__subscriptionId;
        signal.__subscriptionId = undefined;
        onceHost('unsubscribe', { subscriptionId: id });
      }
    }
    function connect(callback: (...args: unknown[]) => void) {
      subscriptions.add(callback);
      if (topic === 'server-event' && !signal.__subscriptionId && !disposed) {
        signal.__subscriptionId = `${cfg.instanceId}:${++hostId}`;
        onceHost('subscribe', { subscriptionId: signal.__subscriptionId, topic, params });
      }
      const connection = { Connected: true, Disconnect() { if (!connection.Connected) return; connection.Connected = false; disconnectListener(callback); }, dispose() { connection.Disconnect(); } };
      return connection;
    }
    function emit(args: unknown[]) {
      version += 1;
      for (const callback of [...subscriptions]) {
        try { Promise.resolve(callback(...args)).catch((error) => report(error)); } catch (error) { report(error); }
      }
      scheduleRender();
    }
    signal.Connect = connect;
    signal.Once = (callback: (...args: unknown[]) => void) => {
      const connection = connect((...args: unknown[]) => { connection.Disconnect(); callback(...args); });
      return connection;
    };
    signal.Wait = () => new Promise((resolve) => signal.Once((...args: unknown[]) => resolve(args.length <= 1 ? args[0] : args)));
    signal.Version = () => version;
    signal.Fire = (...args: unknown[]) => emit(args);
    signal.__deliver = (value: unknown) => emit([value]);
    signal.__dispose = () => { subscriptions.clear(); if (signal.__subscriptionId) { onceHost('unsubscribe', { subscriptionId: signal.__subscriptionId }); signal.__subscriptionId = undefined; } };
    signals.add(signal);
    return signal;
  }

  function serializeValue(value: unknown, seen = new WeakSet<object>()): unknown {
    if (typeof value === 'function') { const id = ++handlerId; handlers.set(id, value as (...args: unknown[]) => unknown); return { __handler: id }; }
    if (value === null || typeof value !== 'object') return typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean' ? value : null;
    if (seen.has(value)) return null;
    seen.add(value);
    if (Array.isArray(value)) return value.map((entry) => serializeValue(entry, seen));
    const output: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) output[key] = serializeValue(entry, seen);
    return output;
  }
  function serializeNode(value: unknown, seen = new WeakSet<object>()): unknown {
    if (value === null || value === undefined) return null;
    if (typeof value === 'string' || typeof value === 'number') return value;
    if (typeof value !== 'object') return null;
    if (seen.has(value)) return null;
    seen.add(value);
    const candidate = value as any;
    if (typeof candidate.kind !== 'string') return null;
    const serialized: Record<string, unknown> = { kind: candidate.kind, props: serializeValue(candidate.props ?? {}, new WeakSet()), children: [] };
    if (typeof candidate.text === 'string') serialized.text = candidate.text;
    if (Array.isArray(candidate.children)) serialized.children = candidate.children.map((child: unknown) => typeof child === 'object' && child && typeof (child as any).kind === 'string' ? serializeNode(child, seen) : typeof child === 'string' || typeof child === 'number' ? child : null).filter((child: unknown) => child !== null);
    return serialized;
  }

  const env: any = { state, fail, report, callHost, onceHost, makeSignal, handlers, serializeNode, nextHandlerId: () => ++handlerId, scheduleRender: () => {} };
  const platform = platformFactory(cfg, env);
  stage('runtime-initialization');
  const { ui, services, windowServices, appServices, makeEditor } = platform;
  function getService(name: string) {
    const service = services[name];
    if (service) return service;
    fail('unsupported-component', `The mobile host does not provide the "${name}" service.`);
  }
  const i18n = services.I18n;
  const plugin = {
    contract: cfg.contract,
    defineWindow(setup: (ctx: unknown) => void) { return { __pluginHalf: 'window', setup }; },
    defineApp(setup: (ctx: unknown) => void) { return { __pluginHalf: 'app', setup }; },
  };
  const task = {
    spawn(callback: (...args: unknown[]) => unknown, ...args: unknown[]) {
      task.defer(callback, ...args);
      return { cancel() {} };
    },
    defer(callback: (...args: unknown[]) => unknown, ...args: unknown[]) {
      const handle = { cancelled: false, cancel() { handle.cancelled = true; } };
      Promise.resolve().then(() => { if (!handle.cancelled && !disposed) return callback(...args); }).catch((error) => report(error));
      return handle;
    },
    delay(seconds: number, callback: (...args: unknown[]) => unknown, ...args: unknown[]) {
      const id = scheduleTimeout(() => Promise.resolve(callback(...args)).catch((error) => report(error)), Math.max(0, Number(seconds) || 0) * 1000);
      return { cancel: () => clearTimer(id) };
    },
    wait(seconds = 0) {
      return new Promise<number>((resolve) => scheduleTimeout(() => resolve(Math.max(0, Number(seconds) || 0)), Math.max(0, Number(seconds) || 0) * 1000));
    },
  };
  (window as any).task = task;
  function scheduleTimeout(callback: () => unknown, delay: number) {
    const id = ++timerId;
    const record = { id, interval: false, callback, delay, args: [], running: true, startedAt: Date.now(), remaining: delay } as any;
    timers.set(id, record);
    if (!hidden) arm(record);
    return id;
  }
  function arm(record: any) {
    record.running = true;
    record.startedAt = Date.now();
    if (record.interval) record.native = nativeSetInterval(() => { try { Promise.resolve(record.callback(...record.args)).catch((error) => report(error)); } catch (error) { report(error); } finally { scheduleRender(); } }, record.delay);
    else record.native = nativeSetTimeout(() => { if (!timers.has(record.id)) return; timers.delete(record.id); try { Promise.resolve(record.callback()).catch((error) => report(error)); } catch (error) { report(error); } finally { scheduleRender(); } }, record.remaining);
  }
  function clearTimer(id: number) { const record = timers.get(id); if (!record) return; if (record.native !== undefined) { if (record.interval) nativeClearInterval(record.native); else nativeClearTimeout(record.native); } timers.delete(id); }
  const originalSetTimeout = window.setTimeout, originalClearTimeout = window.clearTimeout, originalSetInterval = window.setInterval, originalClearInterval = window.clearInterval;
  window.setTimeout = ((callback: any, delay?: number, ...args: any[]) => {
    const id = ++timerId; const ms = Number(delay) || 0;
    const record: any = { id, interval: false, callback: () => callback(...args), delay: ms, args, running: true, startedAt: Date.now(), remaining: ms };
    timers.set(id, record); if (!hidden) arm(record); return id as any;
  }) as any;
  window.clearTimeout = ((id: any) => clearTimer(Number(id))) as any;
  window.setInterval = ((callback: any, delay?: number, ...args: any[]) => {
    const id = ++timerId; const ms = Math.max(1, Number(delay) || 1);
    const record: any = { id, interval: true, callback: () => callback(...args), delay: ms, args, running: true, startedAt: Date.now(), remaining: ms };
    timers.set(id, record); if (!hidden) arm(record); return id as any;
  }) as any;
  window.clearInterval = ((id: any) => clearTimer(Number(id))) as any;
  void originalSetTimeout; void originalClearTimeout; void originalSetInterval; void originalClearInterval;

  function pauseTimers() {
    if (hidden || disposed) return;
    hidden = true;
    for (const record of timers.values()) {
      if (record.native === undefined) continue;
      if (record.interval) { nativeClearInterval(record.native); record.native = undefined; }
      else { nativeClearTimeout(record.native); record.native = undefined; record.remaining = Math.max(0, record.remaining - (Date.now() - record.startedAt)); }
    }
  }
  function resumeTimers() {
    if (!hidden || disposed) return;
    hidden = false;
    for (const record of timers.values()) {
      if (record.native !== undefined) continue;
      if (record.interval) {
        arm(record);
        nativeSetTimeout(() => { if (!disposed && timers.has(record.id)) { try { Promise.resolve(record.callback()).catch((error) => report(error)); } catch (error) { report(error); } } }, 0);
      } else arm(record);
    }
  }

  const panels: any[] = [];
  let selectedPanelId = cfg.panelId;
  function contribution(onWithdraw?: () => void) {
    let withdrawn = false;
    return {
      Withdraw() { if (withdrawn) return; withdrawn = true; onWithdraw?.(); scheduleRender(); },
      Refresh() { scheduleRender(); },
      dispose() { this.Withdraw(); },
    };
  }
  function warnContribution(kind: string) {
    onceHost('contribution', { kind });
    return contribution();
  }
  const ctx: any = {
    id: cfg.pluginId,
    half: cfg.half,
    contract: cfg.contract,
    options: Object.freeze({ ...cfg.options }),
    services: new Proxy({}, { get: (_, name) => getService(String(name)) }),
    GetService: (name: string) => {
      const allowed = cfg.half === 'app' ? appServices : windowServices;
      if (!allowed.has(name)) fail('unsupported-component', `The ${cfg.half} half cannot use the "${name}" service.`);
      return getService(name);
    },
    CreateSignal: () => makeSignal(),
    CreateEditor: (initial?: string) => makeEditor(initial),
    BindHotState() {},
    Disposing: makeSignal(),
    FocusChanged: makeSignal(),
    AddPanel(spec: any) {
      if (cfg.half !== 'window') fail('unsupported-component', 'AddPanel is available to window halves only.');
      if (!spec || typeof spec.id !== 'string' || typeof spec.title !== 'string' || typeof spec.render !== 'function') fail('plugin-execution-failed', 'A plugin registered an invalid panel.');
      const panel = { id: spec.id, title: spec.mobile?.title ?? spec.title, render: spec.render, spec };
      panels.push(panel);
      return contribution(() => { const index = panels.indexOf(panel); if (index >= 0) panels.splice(index, 1); });
    },
    AddCommand(spec: any) { return warnContribution('AddCommand'); },
    AddSetting(spec: any) { return warnContribution('AddSetting'); },
    AddSettingsPage(spec: any) { return warnContribution('AddSettingsPage'); },
    AddMenuItem(spec: any) { return warnContribution('AddMenuItem'); },
    AddMenubarItem(spec: any) { return warnContribution('AddMenubarItem'); },
    AddTitlebarItem(spec: any) { return warnContribution('AddTitlebarItem'); },
    AddComposerPill(spec: any) { return warnContribution('AddComposerPill'); },
    AddSlot(spec: any) { return warnContribution('AddSlot'); },
    AddDialog(spec: any) { return warnContribution('AddDialog'); },
    AddPopover(spec: any) { return warnContribution('AddPopover'); },
    AddWindow(spec: any) { return warnContribution('AddWindow'); },
    AddCodeBlock(spec: any) { return warnContribution('AddCodeBlock'); },
    AddCodeBlockAction(spec: any) { return warnContribution('AddCodeBlockAction'); },
    AddFileViewer(spec: any) { return warnContribution('AddFileViewer'); },
    AddLinkHandler(spec: any) { return warnContribution('AddLinkHandler'); },
    AddTheme(spec: any) { return warnContribution('AddTheme'); },
    AddMentionProvider(spec: any) { return warnContribution('AddMentionProvider'); },
    AddServerSource(spec: any) { warnContribution('AddServerSource'); return { SetEntries() {}, Withdraw() {} }; },
    AddMcpTool(spec: any) { return warnContribution('AddMcpTool'); },
  };
  const mods = new Map<string, { exports: any }>();
  function normalize(base: string, request: string) {
    const parts = (base.includes('/') ? base.slice(0, base.lastIndexOf('/') + 1) : '').split('/');
    parts.pop();
    for (const part of request.split('/')) {
      if (!part || part === '.') continue;
      if (part === '..') { if (parts.length === 0) fail('unsupported-component', `The plugin imports a path outside its package: ${request}`); parts.pop(); }
      else parts.push(part);
    }
    return parts.join('/');
  }
  function findModule(path: string) {
    const stem = path.replace(/\.(js|jsx|cjs|mjs)$/i, '');
    const candidates = [
      path,
      `${stem}.ts`, `${stem}.tsx`, `${stem}.js`, `${stem}.jsx`, `${stem}.cjs`, `${stem}.mjs`,
      `${path}.ts`, `${path}.tsx`, `${path}.js`, `${path}.jsx`, `${path}.cjs`, `${path}.mjs`,
      `${path}/index.ts`, `${path}/index.tsx`, `${path}/index.js`, `${path}/index.jsx`, `${path}/index.cjs`, `${path}/index.mjs`,
    ];
    return candidates.find((candidate) => Object.prototype.hasOwnProperty.call(cfg.modules, candidate));
  }
  const pluginModule = { ...plugin, __esModule: true, default: plugin };
  const uiModule = { ...ui, __esModule: true, default: ui };
  const signalNew = () => makeSignal();
  const signalModule = { __esModule: true, new: signalNew, default: { new: signalNew } };
  function requireFrom(from: string) {
    return (request: string) => {
      if (request === '@opencode/plugin') return pluginModule;
      if (request === '@opencode/ui') return uiModule;
      if (request === '@rune/signal') return signalModule;
      if (!request.startsWith('.')) fail('unsupported-component', `The plugin imports a module the mobile host does not provide: ${request}`);
      const path = findModule(normalize(from, request));
      if (!path) fail('plugin-execution-failed', `The plugin imports a missing file: ${request}`);
      return loadModule(path);
    };
  }
  function loadModule(path: string) {
    const existing = mods.get(path);
    if (existing) return existing.exports;
    const mod = { exports: {} as any };
    mods.set(path, mod);
    try {
      const factory = new Function('require', 'module', 'exports', cfg.modules[path]);
      factory(requireFrom(path), mod, mod.exports);
    } catch (error) { mods.delete(path); throw error; }
    return mod.exports;
  }

  function selectedPanel() { return panels.find((panel) => panel.id === selectedPanelId) ?? panels[0]; }
  let renderVersion = 0;
  let firstRender = true;
  function renderCurrent() {
    if (cfg.half !== 'window' || disposed) return;
    const panel = selectedPanel();
    if (!panel) return;
    if (firstRender) { firstRender = false; stage('first-render'); }
    const version = ++renderVersion;
    const memo = new Map<string, { version: unknown; node: unknown }>();
    const view = {
      dark: cfg.dark,
      reducedMotion: false,
      Handler(callback: (event: unknown) => unknown) { return callback; },
      Memo(key: string, value: unknown, build: () => unknown) {
        const cached = memo.get(key);
        if (cached && cached.version === value) return cached.node;
        const built = build();
        memo.set(key, { version: value, node: built });
        return built;
      },
    };
    try {
      const tree = serializeNode(panel.render(view, {
        sessionId: sessionView.id, directory: sessionView.directory, active: true, placement: 'mobile', width: 390, height: 640,
      }));
      if (version !== renderVersion) return;
      post({ type: 'render', panelId: panel.id, title: panel.title, tree });
    } catch (error) { report(error); }
  }
  scheduleRender = () => { if (!disposed) queueMicrotask(renderCurrent); };
  env.scheduleRender = scheduleRender;

  window.addEventListener('message', (event) => {
    if (event.source !== window.parent) return;
    const message = event.data as any;
    if (!message || typeof message !== 'object') return;
    if (message.type === 'host-result') {
      const pending = host.get(message.id);
      if (!pending) return;
      host.delete(message.id);
      if (message.ok) pending.resolve(message.value);
      else pending.reject(Object.assign(new Error(String(message.error ?? 'Host request failed.')), { pluginGuiStage: 'host-service-invocation' }));
    } else if (message.type === 'host-event') {
      const signal = [...signals].find((item: any) => item.__subscriptionId === message.subscriptionId);
      if (signal) signal.__deliver(message.event);
    } else if (message.type === 'host-callback') {
      const handler = handlers.get(Number(message.handler));
      if (!handler) return;
      try { Promise.resolve(handler(...(Array.isArray(message.args) ? message.args : []))).catch((error) => report(error)).finally(scheduleRender); } catch (error) { report(error); }
    } else if (message.type === 'event') {
      const handler = handlers.get(Number(message.id));
      if (!handler) return;
      try { Promise.resolve(handler(message.event)).catch((error) => report(error)); } catch (error) { report(error); }
    } else if (message.type === 'host-state') {
      const next = message.state && typeof message.state === 'object' ? message.state : {};
      const previous = { ...state };
      Object.assign(state, next);
      if (!setupDone) return;
      const serverSig = JSON.stringify({ servers: state.servers, current: state.current, connected: state.connected });
      if (serverSig !== lastServerSig) {
        const previousServers = lastServerSig; lastServerSig = serverSig;
        for (const signal of signals) if (signal.__topic === 'servers-changed') signal.__deliver(undefined);
        if (previous.connected !== state.connected) for (const signal of signals) if (signal.__topic === 'server-connected') signal.__deliver(Boolean(state.connected));
        void previousServers;
      }
      const sessionsSig = JSON.stringify(state.sessions);
      if (sessionsSig !== lastSessions) {
        let previousSessions: any[] = [];
        try { previousSessions = JSON.parse(lastSessions || '[]'); } catch { previousSessions = []; }
        const before = new Map(previousSessions.map((item) => [item.id, JSON.stringify(item)]));
        for (const session of Array.isArray(state.sessions) ? state.sessions : []) {
          if (before.get(session.id) === JSON.stringify(session)) continue;
          for (const signal of signals) if (signal.__topic === 'sessions-changed') signal.__deliver(session);
        }
        lastSessions = sessionsSig;
      }
      const routedSig = JSON.stringify(state.routed);
      if (routedSig !== lastRouted) {
        lastRouted = routedSig;
        for (const signal of signals) if (signal.__topic === 'sessions-routed-changed') signal.__deliver(state.routed);
        for (const signal of signals) if (signal.__topic === 'tabs-changed') signal.__deliver(undefined);
      }
      const routeSig = JSON.stringify(state.route);
      if (routeSig !== lastRoute) { lastRoute = routeSig; for (const signal of signals) if (signal.__topic === 'app-route-changed') signal.__deliver(state.route); }
      if (Boolean(state.visible) !== Boolean(lastVisible)) { lastVisible = Boolean(state.visible); for (const signal of signals) if (signal.__topic === 'app-visibility-changed') signal.__deliver(Boolean(state.visible)); ctx.FocusChanged.Fire(Boolean(state.visible)); }
      if (state.locale && state.locale !== previous.locale) { for (const signal of signals) if (signal.__topic === 'app-locale-changed') signal.__deliver(state.locale); i18n.Changed.Fire({ code: state.locale, language: state.locale }); scheduleRender(); }
      if (state.visible === false) pauseTimers(); else if (previous.visible === false) resumeTimers();
      scheduleRender();
    } else if (message.type === 'select-panel') {
      selectedPanelId = String(message.panelId);
      renderCurrent();
    } else if (message.type === 'dispose') {
      if (disposed) return;
      try { ctx.Disposing.Fire(typeof message.reason === 'string' ? message.reason : 'window-close'); } catch (error) { report(error); }
      disposed = true;
      host.clear();
      for (const signal of signals) signal.__dispose?.();
      signals.clear();
      for (const id of [...timers.keys()]) clearTimer(id);
      handlers.clear();
      mods.clear();
      window.setTimeout = originalSetTimeout; window.clearTimeout = originalClearTimeout;
      window.setInterval = originalSetInterval; window.clearInterval = originalClearInterval;
    }
  });

  try {
    stage(cfg.half === 'app' ? 'application-half-initialization' : 'window-half-initialization');
    const entryModule = loadModule(cfg.half === 'app' ? cfg.app ?? cfg.entry : cfg.entry);
    const half = (entryModule as any).default ?? entryModule;
    if (!half || half.__pluginHalf !== cfg.half || typeof half.setup !== 'function') {
      fail('plugin-execution-failed', `The ${cfg.half} entry must export plugin.define${cfg.half === 'app' ? 'App' : 'Window'}(...).`);
    }
    half.setup(ctx);
    setupDone = true;
    if (cfg.half === 'window') stage('panel-registration');
    post({ type: 'ready', half: cfg.half, panels: panels.map((panel) => ({ id: panel.id, title: panel.title })) });
    if (cfg.half === 'app') post({ type: 'rendered' });
    else if (panels.length === 0) post({ type: 'empty' });
    else renderCurrent();
  } catch (error) {
    report(error, 'runtime-initialization-failed');
  }
}
