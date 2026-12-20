/**
 * Runs inside a sandboxed iframe. It must not close over host modules: the
 * function is serialized into the iframe document and has no network or DOM
 * access to the trusted renderer.
 */
export function psychoscriptSandbox(cfg: {
  pluginId: string;
  contract: string;
  capabilities: string[];
  entry: string;
  options: Record<string, unknown>;
  modules: Record<string, string>;
  locale: string;
  translations: Record<string, Record<string, string>>;
  session: { id: string; directory: string; title?: string };
  panelId?: string;
  dark: boolean;
}) {
  const post = (message: unknown) => window.parent.postMessage(message, '*');
  const host = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  let hostId = 0;

  function callHost(kind: string, payload: unknown) {
    return new Promise((resolve, reject) => {
      const id = ++hostId;
      host.set(id, { resolve, reject });
      post({ type: 'host', id, kind, payload });
    });
  }
  const handlers = new Map<number, (event: unknown) => unknown>();
  let handlerId = 0;
  const signals = new Set<{ version: () => number; subscriptions: Set<() => void> }>();
  let scheduleRender = () => {};

  function fail(code: string, message: string): never {
    const error = new Error(message) as Error & { pluginGuiCode?: string };
    error.pluginGuiCode = code;
    throw error;
  }
  function report(error: unknown, code = 'plugin-execution-failed') {
    const message = error instanceof Error ? error.message : String(error);
    const errorCode = (error as { pluginGuiCode?: string } | undefined)?.pluginGuiCode ?? code;
    post({ type: 'error', code: errorCode, message });
  }
  function flatten(value: unknown, output: unknown[]) {
    if (Array.isArray(value)) {
      for (const item of value) flatten(item, output);
    } else if (value !== null && value !== undefined && value !== false) {
      output.push(value);
    }
  }
  function propsOf(args: unknown[]) {
    const first = args[0] && typeof args[0] === 'object' ? (args[0] as Record<string, unknown>) : {};
    return first;
  }
  function node(kind: string, props: unknown, children?: unknown, text?: string) {
    return {
      kind,
      props: props && typeof props === 'object' ? props : {},
      children: children === undefined ? [] : children,
      ...(text === undefined ? {} : { text }),
    };
  }

  function withChildren(args: unknown[]) {
    const children: unknown[] = [];
    for (const arg of args.slice(1)) flatten(arg, children);
    return children;
  }

  const uiBase: Record<string, (...args: any[]) => unknown> = {
    text(content: unknown, ...args: unknown[]) {
      let text = String(content);
      const styled = args[0] && typeof args[0] === 'object';
      const props = styled ? args[0] : {};
      const values = styled ? args.slice(1) : args;
      values.forEach((value, index) => {
        text = text.split(`{${index + 1}}`).join(String(value));
      });
      return node('text', propsOf([props]), [], text);
    },
    rich(items: unknown, props?: unknown) {
      return node('rich', propsOf([props]), [], JSON.stringify(items ?? []));
    },
    box: (...args: unknown[]) => node('box', propsOf(args), withChildren(args)),
    row: (...args: unknown[]) => node('row', propsOf(args), withChildren(args)),
    col: (...args: unknown[]) => node('col', propsOf(args), withChildren(args)),
    frame: (...args: unknown[]) => node('frame', propsOf(args), withChildren(args)),
    spacer: (props?: unknown) => node('spacer', propsOf([props]), []),
    divider: (props?: unknown) => node('divider', propsOf([props]), []),
    badge: (props?: unknown) => node('badge', propsOf([props]), []),
    button: (props?: unknown) => node('button', propsOf([props]), []),
    iconButton: (props?: unknown) => node('iconButton', propsOf([props]), []),
    icon: (name: unknown, props?: unknown) => node('icon', { ...propsOf([props]), name }, []),
    field: (props?: unknown) => node('field', propsOf([props]), []),
    switch: (props?: unknown) => node('switch', propsOf([props]), []),
    checkbox: (props?: unknown) => node('checkbox', propsOf([props]), []),
    radio: (props?: unknown) => node('radio', propsOf([props]), []),
    progressBar: (props?: unknown) => node('progressBar', propsOf([props]), []),
    loader: (props?: unknown) => node('loader', propsOf([props]), []),
    keybind: (props?: unknown) => node('keybind', propsOf([props]), []),
    pill: (props?: unknown) => node('pill', propsOf([props]), []),
    image: (props?: unknown, fallback?: unknown) => node('image', propsOf([props]), fallback === undefined ? [] : [fallback]),
    markdown: (content: unknown, props?: unknown, ...args: unknown[]) => node('markdown', propsOf([props]), [], String(content)),
    code: (content: unknown, props?: unknown) => node('code', propsOf([props]), [], String(content ?? '')),
    canvas: (...args: unknown[]) => node('canvas', propsOf(args), withChildren(args)),
    tabs: (props?: unknown) => node('tabs', propsOf([props]), []),
    segmented: (props?: unknown) => node('segmented', propsOf([props]), []),
    select: (props?: unknown) => node('select', propsOf([props]), []),
    collapsible: (...args: unknown[]) => node('collapsible', propsOf(args), withChildren(args)),
    listbox: (...args: unknown[]) => node('listbox', propsOf(args), withChildren(args)),
    option: (...args: unknown[]) => node('option', propsOf(args), withChildren(args)),
    metric: (props?: unknown) => node('metric', propsOf([props]), []),
    table: (props?: unknown) => node('table', propsOf([props]), []),
    tree: (props?: unknown) => node('tree', propsOf([props]), []),
    slider: (props?: unknown) => node('slider', propsOf([props]), []),
    chart: (props?: unknown) => node('chart', propsOf([props]), []),
    hex: (value: string) => value,
    fragment: (...children: unknown[]) => node('fragment', {}, withChildren([null, ...children])),
    el: (tag: string, props?: unknown, ...children: unknown[]) =>
      node(tag.toLowerCase(), propsOf([props]), withChildren([null, ...children])),
  };
  const ui = new Proxy(uiBase, {
    get(target, property) {
      if (typeof property !== 'string') return undefined;
      if (property in target) return target[property];
      return () => node('unsupported', { component: property }, []);
    },
  });

  const plugin = {
    contract: cfg.contract,
    defineWindow(setup: (ctx: unknown) => void) {
      return { __pluginHalf: 'window', setup };
    },
    defineApp() {
      fail('unsupported-component', 'Plugin app halves are not supported by the mobile host.');
    },
  };

  function makeSignal() {
    const subscriptions = new Set<() => void>();
    let version = 0;
    const signal = {
      version: () => version,
      subscriptions,
      Connect(callback: () => void) {
        subscriptions.add(callback);
        return { Dispose: () => subscriptions.delete(callback), dispose: () => subscriptions.delete(callback) };
      },
      Once(callback: () => void) {
        const connection = signal.Connect(() => {
          connection.dispose();
          callback();
        });
        return connection;
      },
      Wait() {
        return new Promise((resolve) => signal.Once(() => resolve(undefined)));
      },
      Fire() {
        version += 1;
        for (const callback of subscriptions) {
          try {
            callback();
          } catch (error) {
            report(error);
          }
        }
        scheduleRender();
      },
      Version: () => version,
    };
    signals.add(signal);
    return signal;
  }

  function interpolate(template: string, params?: Record<string, unknown>) {
    let value = template;
    for (const [key, replacement] of Object.entries(params ?? {})) {
      value = value.replaceAll(`{{${key}}}`, () => String(replacement)).replaceAll(`{${key}}`, () => String(replacement));
    }
    return value;
  }

  function translation(language: string) {
    const locale = language.split('-')[0];
    return cfg.translations[language] ?? cfg.translations[locale] ?? cfg.translations.en ?? {};
  }

  const server = {
    RpcAsync(rpcID: string, method: string, input?: unknown) {
      if (!cfg.capabilities.includes('server-rpc') && !cfg.capabilities.includes('server-write')) {
        return Promise.reject(new Error('This plugin did not declare the server-rpc capability.'));
      }
      return callHost('rpc', { rpcID, method, input }).then(
        (value) => ({ ok: true, json: value }),
        (error: unknown) => ({ ok: false, error: error instanceof Error ? error.message : String(error) }),
      );
    },
    RequestAsync() {
      return Promise.reject(new Error('Server.RequestAsync is not available in the mobile plugin host.'));
    },
    IsLive() {
      return true;
    },
  };

  const sessions = {
    List: (input?: unknown) => callHost('sessions-list', input),
    Get: (sessionID: string) => callHost('sessions-get', { sessionID }),
    Current: () => cfg.session,
  };

  const i18n = {
    T(key: string, params?: Record<string, unknown>) {
      const catalog = translation(cfg.locale);
      return interpolate(catalog[key] ?? key, params);
    },
    get Language() {
      return cfg.locale;
    },
  };

  const memoryStores = new Map<string, Map<string, unknown>>();
  const store = {
    Value(name: string) {
      let map = memoryStores.get(name);
      if (!map) {
        map = new Map();
        memoryStores.set(name, map);
      }
      return {
        Get: (key: string) => map!.get(key),
        Set: (key: string, value: unknown) => {
          map!.set(key, value);
        },
        Delete: (key: string) => {
          map!.delete(key);
        },
      };
    },
    Memory(name: string) {
      return store.Value(name);
    },
  };

  const services: Record<string, unknown> = { Server: server, Sessions: sessions, I18n: i18n, Store: store };
  function unsupportedService(name: string): unknown {
    const unavailable = () =>
      fail('unsupported-component', `The mobile host does not provide the "${name}" service.`);
    return new Proxy(unavailable, { get: () => unsupportedService(name) });
  }
  function getService(name: string) {
    return services[name] ?? unsupportedService(name);
  }

  const panels: { id: string; title: string; render: (view: unknown, props: unknown) => unknown; spec: any }[] = [];
  const contributions = () => ({ Dispose() {}, Withdraw() {}, Release() {} });
  const ctx: Record<string, unknown> = {
    id: cfg.pluginId,
    half: 'window',
    contract: cfg.contract,
    options: Object.freeze({ ...cfg.options }),
    services: new Proxy({}, { get: (_, name) => getService(String(name)) }),
    GetService: getService,
    CreateSignal: makeSignal,
    BindHotState() {},
    AddPanel(spec: any) {
      if (!spec || typeof spec.id !== 'string' || typeof spec.title !== 'string' || typeof spec.render !== 'function') {
        fail('plugin-execution-failed', 'A plugin registered an invalid panel.');
      }
      panels.push({
        id: spec.id,
        title: spec.mobile?.title ?? spec.title,
        render: spec.render,
        spec,
      });
      return contributions();
    },
    AddCommand: contributions,
    AddSetting: contributions,
    AddSettingsPage: contributions,
    AddMenuItem: contributions,
    AddMenubarItem: contributions,
    AddTitlebarItem: contributions,
    AddComposerPill: contributions,
    AddSlot: contributions,
    AddDialog: contributions,
    AddPopover: contributions,
    AddWindow: contributions,
    AddCodeBlock: contributions,
    AddCodeBlockAction: contributions,
    AddFileViewer: contributions,
    AddLinkHandler: contributions,
    AddTheme: contributions,
    AddMentionProvider: contributions,
    AddServerSource: contributions,
    AddMcpTool: contributions,
  };

  const task = {
    spawn(callback: () => unknown) {
      Promise.resolve()
        .then(callback)
        .catch((error) => report(error));
      return { cancel() {} };
    },
    defer(callback: () => unknown) {
      return task.spawn(callback);
    },
    delay(callback: () => unknown, milliseconds = 0) {
      const timer = setTimeout(() => {
        Promise.resolve(callback()).catch((error) => report(error));
      }, milliseconds);
      return { cancel: () => clearTimeout(timer) };
    },
    wait(milliseconds = 0) {
      return new Promise((resolve) => setTimeout(resolve, milliseconds));
    },
  };

  (window as unknown as { task: unknown }).task = task;

  const modules = new Map<string, { exports: unknown }>();
  function normalize(base: string, request: string) {
    const parts = (base.includes('/') ? base.slice(0, base.lastIndexOf('/') + 1) : '').split('/');
    parts.pop();
    for (const part of request.split('/')) {
      if (!part || part === '.') continue;
      if (part === '..') {
        if (parts.length === 0) fail('unsupported-component', `The plugin imports a path outside its package: ${request}`);
        parts.pop();
      } else parts.push(part);
    }
    return parts.join('/');
  }
  function findModule(path: string) {
    const candidates = [path, `${path}.ts`, `${path}.tsx`, `${path}.js`, `${path}.jsx`, `${path}/index.ts`, `${path}/index.tsx`, `${path}/index.js`, `${path}/index.jsx`];
    return candidates.find((candidate) => Object.prototype.hasOwnProperty.call(cfg.modules, candidate));
  }
  function requireFrom(from: string) {
    return (request: string) => {
      if (request === '@opencode/plugin') return { __esModule: true, default: plugin };
      if (request === '@opencode/ui') return { __esModule: true, default: ui };
      if (request === '@rune/signal') {
        return { __esModule: true, default: { new: makeSignal } };
      }
      if (!request.startsWith('.')) {
        fail('unsupported-component', `The plugin imports a module the mobile host does not provide: ${request}`);
      }
      const path = findModule(normalize(from, request));
      if (!path) fail('plugin-execution-failed', `The plugin imports a missing file: ${request}`);
      return loadModule(path);
    };
  }
  function loadModule(path: string) {
    const existing = modules.get(path);
    if (existing) return existing.exports;
    const module = { exports: {} };
    modules.set(path, module);
    try {
      const factory = new Function('require', 'module', 'exports', 'ui', 'plugin', cfg.modules[path]);
      factory(requireFrom(path), module, module.exports, ui, plugin);
    } catch (error) {
      modules.delete(path);
      throw error;
    }
    return module.exports;
  }

  function serializeValue(value: unknown, seen = new WeakSet<object>()): unknown {
    if (typeof value === 'function') {
      const id = ++handlerId;
      handlers.set(id, value as (event: unknown) => unknown);
      return { __handler: id };
    }
    if (value === null || typeof value !== 'object') {
      return typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean' ? value : null;
    }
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
    const candidate = value as { kind?: unknown; props?: unknown; children?: unknown; text?: unknown };
    if (typeof candidate.kind !== 'string') return null;
    const serialized: Record<string, unknown> = {
      kind: candidate.kind,
      props: serializeValue(candidate.props ?? {}, new WeakSet()),
      children: [],
    };
    if (typeof candidate.text === 'string') serialized.text = candidate.text;
    if (Array.isArray(candidate.children)) {
      serialized.children = candidate.children.map((child) => serializeNode(child, seen)).filter((child) => child !== null);
    }
    return serialized;
  }

  let selectedPanelId: string | undefined = cfg.panelId;
  function selectedPanel() {
    return panels.find((panel) => panel.id === selectedPanelId) ?? panels[0];
  }
  let renderVersion = 0;
  function renderCurrent() {
    const panel = selectedPanel();
    if (!panel) return;
    const version = ++renderVersion;
    const memo = new Map<string, { version: unknown; node: unknown }>();
    const view = {
      dark: cfg.dark,
      reducedMotion: false,
      Handler(callback: (event: unknown) => unknown) {
        return callback;
      },
      Memo(key: string, value: unknown, build: () => unknown) {
        const cached = memo.get(key);
        if (cached && cached.version === value) return cached.node;
        const built = build();
        memo.set(key, { version: value, node: built });
        return built;
      },
    };
    try {
      const props = {
        sessionId: cfg.session.id,
        directory: cfg.session.directory,
        active: true,
        placement: 'mobile',
        width: 390,
        height: 640,
      };
      const tree = serializeNode(panel.render(view, props));
      if (version !== renderVersion) return;
      post({ type: 'render', panelId: panel.id, title: panel.title, tree });
    } catch (error) {
      report(error);
    }
  }
  scheduleRender = () => queueMicrotask(renderCurrent);

  window.addEventListener('message', (event) => {
    if (event.source !== window.parent) return;
    const message = event.data as Record<string, any> | undefined;
    if (!message || typeof message !== 'object') return;
    if (message.type === 'host-result') {
      const pending = host.get(message.id);
      if (!pending) return;
      host.delete(message.id);
      if (message.ok) pending.resolve(message.value);
      else pending.reject(new Error(String(message.error ?? 'Host request failed.')));
    } else if (message.type === 'event') {
      const handler = handlers.get(message.id);
      if (!handler) return;
      try {
        Promise.resolve(handler(message.event))
          .catch((error) => report(error))
          .finally(() => queueMicrotask(renderCurrent));
      } catch (error) {
        report(error);
      }
    } else if (message.type === 'select-panel') {
      selectedPanelId = String(message.panelId);
      renderCurrent();
    } else if (message.type === 'dispose') {
      handlers.clear();
      for (const signal of signals) signal.subscriptions.clear();
    }
  });

  try {
    const entryModule = loadModule(cfg.entry);
    const half = (entryModule as { default?: any }).default ?? entryModule;
    if (!half || half.__pluginHalf !== 'window' || typeof half.setup !== 'function') {
      fail('plugin-execution-failed', 'The GUI entry must export plugin.defineWindow(...).');
    }
    half.setup(ctx);
    post({
      type: 'ready',
      panels: panels.map((panel) => ({ id: panel.id, title: panel.title })),
    });
    if (panels.length === 0) post({ type: 'empty' });
    else renderCurrent();
  } catch (error) {
    report(error, 'runtime-initialization-failed');
  }
}


