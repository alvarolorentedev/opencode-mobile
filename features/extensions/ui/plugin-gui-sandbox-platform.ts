// Serialized into the sandbox iframe alongside psychoscriptSandbox. It must not
// close over module imports; every host interaction arrives through env.
export function psychoscriptSandboxPlatform(cfg: any, env: any) {
  const state = env.state;
  function interpolate(template: string, params?: Record<string, unknown>) {
    let value = template;
    for (const [key, replacement] of Object.entries(params ?? {})) {
      value = value.replaceAll(`{{${key}}}`, () => String(replacement)).replaceAll(`{${key}}`, () => String(replacement));
    }
    return value;
  }
  function translation(language: string) {
    const base = language.split('-')[0];
    return cfg.translations[language] ?? cfg.translations[base] ?? cfg.translations.en ?? {};
  }


  const server = {
    RequestAsync(method: string, path: string, body?: unknown, options?: unknown) {
      if (!/^(GET|HEAD)$/i.test(String(method)) && !cfg.capabilities.includes('server-write')) {
        return Promise.reject(new Error('This plugin did not declare the server-write capability.'));
      }
      return env.callHost('server-request', { method, path, body, options });
    },
    RpcAsync(rpcId: string, method: string, input?: unknown, options?: unknown) {
      if (!cfg.capabilities.includes('server-rpc') && !cfg.capabilities.includes('server-write')) {
        return Promise.reject(new Error('This plugin did not declare the server-rpc capability.'));
      }
      if (rpcId !== cfg.pluginId && !rpcId.startsWith(`${cfg.pluginId}.`)) {
        return Promise.reject(new Error(`This plugin cannot call the "${rpcId}" RPC.`));
      }
      return env.callHost('server-rpc', { rpcId, method, input, options });
    },
    OnEvent(prefix: string, options?: any) { return env.makeSignal('server-event', { prefix, options: options ?? {} }); },
    EncodeUri(text: string) { return encodeURIComponent(String(text)); },
    Version() { return state.version ?? null; },
    IsLocal() { return Boolean(cfg.server?.isLocal); },
    IsLive() { return state.connected !== false; },
    CanWrite() { return true; },
    Connected: null as any,
    PairAsync(options?: unknown) {
      if (!cfg.capabilities.includes('server-write')) return Promise.reject(new Error('This plugin did not declare the server-write capability.'));
      return env.callHost('server-pair', { options });
    },
  };
  server.Connected = env.makeSignal('server-connected');

  const servers = {
    List() { return Array.isArray(state.servers) ? state.servers.map((item: any) => ({ ...item })) : []; },
    Current() { return state.current ?? null; },
    Health(key: string) { const item = servers.List().find((entry: any) => entry.key === key); return item ? { healthy: item.state === 'ready', ...(item.version ? { version: item.version } : {}) } : null; },
    Connect(key: string) {
      if (!cfg.capabilities.includes('servers')) { env.report(new Error('This plugin did not declare the servers capability.')); return; }
      env.onceHost('servers-connect', { key });
    },
    Endpoint(key?: string) {
      const item = servers.List().find((entry: any) => entry.key === (key ?? state.current));
      return item ? { key: item.key, url: item.url ?? '', sameMachine: false } : null;
    },
    Changed: null as any,
  };
  servers.Changed = env.makeSignal('servers-changed');

  const sessionList = (options?: any) => {
    const list = Array.isArray(state.sessions) ? state.sessions : [];
    const requested = options?.server;
    const scope = state.current ?? cfg.server?.key ?? cfg.server?.id;
    return list.filter((item: any) => {
      const serverMatch = requested === '*' ? true : requested ? item.serverId === resolveServerKey(requested) : item.serverId === scope;
      return serverMatch && (!options?.directory || item.directory === options.directory);
    }).map((item: any) => ({ ...item }));
  };
  function resolveServerKey(key: string) { return key === 'local' ? (state.current ?? cfg.server?.key ?? cfg.server?.id) : key; }
  function findSession(sessionId: string, server?: string) {
    const list = Array.isArray(state.sessions) ? state.sessions : [];
    return list.find((item: any) => item.id === sessionId && (!server || item.serverId === resolveServerKey(server)))
      ?? (state.routed?.id === sessionId && (!server || state.routed.serverId === resolveServerKey(server)) ? state.routed : undefined) ?? null;
  }
  const sessions = {
    Get(sessionId: string, server?: string) { const found = findSession(sessionId, server); return found ? { ...found } : null; },
    List(options?: any) { return sessionList(options); },
    Routed() { return state.routed ? { ...state.routed } : null; },
    Open() { return state.routed ? [{ ...state.routed }] : []; },
    SetOwner(sessionId: string, spec?: unknown) {
      env.onceHost('sessions-set-owner', { sessionId, spec: spec ?? null });
    },
    Changed: null as any,
    RoutedChanged: null as any,
  };
  sessions.Changed = env.makeSignal('sessions-changed');
  sessions.RoutedChanged = env.makeSignal('sessions-routed-changed');

  const toast = {
    Show(spec: any) {
      const id = `toast-${cfg.instanceId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
      void env.callHost('toast-show', { id, spec }).catch((error: unknown) => env.report(error));
      return {
        Dismiss() { env.onceHost('toast-dismiss', { id }); },
        Update(next: any) { env.onceHost('toast-update', { id, spec: next }); },
      };
    },
    Info(title: string, description?: string) { return toast.Show({ title, description, variant: 'default' }); },
    Success(title: string, description?: string) { return toast.Show({ title, description, variant: 'success' }); },
    Error(title: string, description?: string) { return toast.Show({ title, description, variant: 'error', persistent: true }); },
  };
  const dialog = {
    Open() { env.fail('unsupported-component', 'Plugin modal dialogs are not supported by the mobile host.'); },
    Close() { env.fail('unsupported-component', 'Plugin modal dialogs are not supported by the mobile host.'); },
    IsOpen() { return false; },
    AnyOpen() { return false; },
    ConfirmAsync(opts: any) { return env.callHost('dialog', { kind: 'confirm', ...opts }); },
    AlertAsync(opts: any) { return env.callHost('dialog', { kind: 'alert', ...opts }); },
    PromptAsync(opts: any) { return env.callHost('dialog', { kind: 'prompt', ...opts }); },
    SelectAsync(opts: any) { return env.callHost('dialog', { kind: 'select', ...opts }); },
  };
  const system = {
    CopyText(text: string) { env.onceHost('system-copy-text', { text: String(text) }); },
    OpenExternal(url: string) {
      if (!/^(https?|mailto):/i.test(String(url))) { env.report(new Error('Unsupported external URL scheme.')); return; }
      env.onceHost('system-open-external', { url: String(url) });
    },
    Now() { return Date.now(); },
    UtcOffset(ms: number) { return -new Date(ms).getTimezoneOffset() * 60; },
    RandomId() { return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`; },
    ClipboardTextAsync() {
      if (!cfg.capabilities.includes('clipboard-read')) return Promise.reject(new Error('This plugin did not declare the clipboard-read capability.'));
      return env.callHost('system-clipboard-text', {});
    },
    Reveal() { env.fail('unsupported-component', 'System.Reveal is unavailable on mobile.'); },
    OpenPath() { env.fail('unsupported-component', 'System.OpenPath is unavailable on mobile.'); },
    FreePort() { return null; },
  };
  const consoleLines: any[] = [];
  function consoleWrite(level: string, args: unknown[]) {
    const message = args.map((value) => typeof value === 'string' ? value : (() => { try { return JSON.stringify(value); } catch { return String(value); } })()).join(' ');
    const last = consoleLines.at(-1);
    if (last && last.level === level && last.message === message && last.plugin === cfg.pluginId) last.count += 1;
    else consoleLines.push({ plugin: cfg.pluginId, level, message, count: 1 });
    if (consoleLines.length > 500) consoleLines.shift();
    env.onceHost('console-write', { level, message });
  }
  const consoleService = {
    Log(...args: unknown[]) { consoleWrite('info', args); },
    Warn(...args: unknown[]) { consoleWrite('warn', args); },
    Error(...args: unknown[]) { consoleWrite('error', args); },
    Lines() { return consoleLines.map((line) => ({ ...line })); },
    Clear() { consoleLines.length = 0; },
    Eval() { env.fail('unsupported-component', 'Console.Eval is unavailable on the mobile host.'); },
  };
  const notifications = {
    Notify(spec: any) {
      if (!spec || typeof spec !== 'object' || typeof spec.title !== 'string' || !spec.title.trim()) { env.report(new Error('A notification requires a title.')); return; }
      env.onceHost('notification-notify', spec);
    },
  };
  const app = {
    Version: cfg.appVersion ?? '',
    Channel: 'prod',
    Platform: cfg.platform ?? 'linux',
    Locale: () => state.locale ?? cfg.locale,
    Arg: () => null,
    LogsDir: () => null,
    DownloadsDir: () => null,
    ReducedMotion: () => false,
    Announce: () => undefined,
    LocaleChanged: env.makeSignal('app-locale-changed'),
    RouteChanged: env.makeSignal('app-route-changed'),
    VisibilityChanged: env.makeSignal('app-visibility-changed'),
    Route: () => ({ ...(state.route ?? { kind: 'home' }) }),
    PluginOptions: () => ({ ...cfg.options }),
    PluginDataDir: () => { env.fail('unsupported-component', 'App.PluginDataDir is unavailable on mobile.'); },
    TempDir: () => { env.fail('unsupported-component', 'App.TempDir is unavailable on mobile.'); },
    SetBadge: () => undefined,
  };
  const tabs = {
    List() {
      if (!state.routed) return [];
      return [{ id: state.routed.id, kind: 'session', title: state.routed.title ?? '', server: state.routed.serverId, directory: state.routed.directory ?? '', sessionId: state.routed.id, active: true }];
    },
    Open(spec?: any) {
      if (!spec || typeof spec !== 'object' || !spec.sessionId) return null;
      const found = findSession(spec.sessionId, spec.server);
      const target = found ?? { id: spec.sessionId, directory: spec.directory ?? '' };
      env.onceHost('tabs-open', { server: spec.server ?? target.serverId ?? resolveServerKey(spec.server ?? ''), sessionId: spec.sessionId, directory: spec.directory ?? target.directory, focus: spec.focus !== false });
      return spec.sessionId;
    },
    Focus() { env.fail('unsupported-component', 'Tabs.Focus is unavailable on mobile.'); },
    Close() { env.fail('unsupported-component', 'Tabs.Close is unavailable on mobile.'); },
    Move() { env.fail('unsupported-component', 'Tabs.Move is unavailable on mobile.'); },
    Changed: env.makeSignal('tabs-changed'),
  };
  const layout = {
    OpenPanel(panelId: string, options?: unknown) { env.onceHost('layout-open-panel', { panelId, options }); },
    TogglePanel(panelId: string, options?: unknown) { env.onceHost('layout-open-panel', { panelId, options }); },
    ClosePanel(panelId: string, options?: unknown) { env.onceHost('layout-close-panel', { panelId, options }); },
    HidePanel() { env.fail('unsupported-component', 'Layout.HidePanel is unavailable on mobile.'); },
    PanelState() { return 'closed'; },
    SideWidth() { return 0; },
    ResizeSide() { env.fail('unsupported-component', 'Layout.ResizeSide is unavailable on mobile.'); },
    SetPanelCompact() { env.fail('unsupported-component', 'Layout.SetPanelCompact is unavailable on mobile.'); },
    StoredPanels() { return []; },
    ScrollGet() { return null; },
    ScrollSet() {},
    OpenSettings(pageId?: string) { env.onceHost('layout-open-settings', { pageId }); },
    NewDraft(directory: string, prompt?: string) { env.onceHost('layout-open-draft', { directory, prompt }); },
    OpenDraft(spec: any) { env.onceHost('layout-open-draft', spec); },
    OpenProject() { env.fail('unsupported-component', 'Layout.OpenProject is unavailable on mobile.'); },
    Narrow() { return true; },
    RegionOpen() { return false; },
    RegionFocused() { return false; },
    Focus() { env.fail('unsupported-component', 'Layout.Focus is unavailable on mobile.'); },
  };
  const composer = {
    Active() { return state.route?.kind === 'session' || state.route?.kind === 'draft'; },
    Directory() { return state.route?.directory ?? state.routed?.directory ?? cfg.session?.directory ?? ''; },
    IsEmpty() { return true; },
    Agent: () => undefined,
  };
  const qr = {
    // shortcut: Qr.Encode returns the icon token consumed by the renderer; populate modules when a plugin reads them directly.
    Encode(text: string) {
      const value = String(text);
      return { size: 0, modules: [], icon: `qr:${encodeURIComponent(value)}` };
    },
  };
  const i18n = {
    T(key: string, args?: Record<string, any>) {
      const catalog = translation(state.locale ?? cfg.locale);
      let template = catalog[key] ?? translation('en')[key] ?? key;
      if (args && typeof args.count === 'number') {
        try {
          const category = new Intl.PluralRules(state.locale ?? cfg.locale).select(args.count);
          template = catalog[`${key}.${category}`] ?? catalog[`${key}.other`] ?? catalog[key] ?? translation('en')[`${key}.${category}`] ?? translation('en')[`${key}.other`] ?? translation('en')[key] ?? key;
        } catch { /* fall back to the base key */ }
      }
      return interpolate(template, args);
    },
    Has(key: string) { return key in translation(state.locale ?? cfg.locale) || key in translation('en'); },
    Locale: () => ({ code: state.locale ?? cfg.locale, language: state.locale ?? cfg.locale }),
    Direction: () => /^(ar|he|fa|ur)\b/i.test(state.locale ?? cfg.locale) ? 'rtl' : 'ltr',
    Plural: (count: number) => { try { return new Intl.PluralRules(state.locale ?? cfg.locale).select(count); } catch { return count === 1 ? 'one' : 'other'; } },
    Changed: env.makeSignal('app-locale-changed'),
    Number: (value: number, format?: any) => { try { return new Intl.NumberFormat(state.locale ?? cfg.locale, format ?? {}).format(value); } catch { return String(value); } },
  };
  // shortcut: Store values are runtime-local; add SQLite backing when cross-half/restart persistence is required.
  const memory = new Map<string, Map<string, unknown>>();
  function makeStoreValue(name: string, initial: unknown) {
    let value = initial, version = 0;
    const changed = env.makeSignal();
    if (!memory.has(name)) memory.set(name, new Map());
    const map = memory.get(name)!;
    if (map.has(name)) value = map.get(name);
    return {
      Get: () => value,
      Set: (next: unknown) => { if (JSON.stringify(next) === JSON.stringify(value)) return; value = next; map.set(name, next); version += 1; changed.Fire(next); },
      Version: () => version,
      Changed: changed,
    };
  }
  const store = {
    Value: (name: string, initial: unknown) => makeStoreValue(name, initial),
    SessionValue: (name: string, initial: unknown) => {
      const map = new Map<string, unknown>();
      const changed = env.makeSignal();
      let version = 0;
      return {
        Get: (id: string) => map.has(id) ? map.get(id) : initial,
        Set: (id: string, value: unknown) => { if (JSON.stringify(map.get(id)) === JSON.stringify(value)) return; map.set(id, value); version += 1; changed.Fire(id, value); },
        Version: () => version,
        Changed: changed,
      };
    },
    Memory: (name: string, initial: unknown) => makeStoreValue(`memory:${name}`, initial),
  };
  const services: Record<string, any> = {
    Server: server, Servers: servers, Sessions: sessions, Toast: toast, Dialog: dialog, System: system,
    Console: consoleService, Notifications: notifications, App: app, Tabs: tabs, Layout: layout,
    Composer: composer, Qr: qr, I18n: i18n, Store: store,
  };
  const windowServices = new Set(['Server', 'Servers', 'Sessions', 'Toast', 'Dialog', 'System', 'Console', 'Notifications', 'App', 'Tabs', 'Layout', 'Composer', 'Qr', 'I18n', 'Store', 'Theme', 'Models', 'Commands', 'Links', 'Menu', 'Popover', 'Clipboard']);
  const appServices = new Set(['Server', 'Servers', 'Sessions', 'Toast', 'System', 'Console', 'Notifications', 'App', 'Qr', 'I18n', 'Store', 'Contracts', 'Http', 'Process']);

  const uiBase: Record<string, (...args: any[]) => unknown> = {
    text(content: unknown, ...args: unknown[]) {
      const styled = args[0] && typeof args[0] === 'object';
      const props = styled ? args[0] : {};
      const values = styled ? args.slice(1) : args;
      let text = String(content);
      values.forEach((value, index) => { text = text.split(`{${index + 1}}`).join(String(value)); });
      return { kind: 'text', props: props && typeof props === 'object' ? props : {}, children: [], text };
    },
    rich(items: unknown, props?: unknown) { return { kind: 'rich', props: props && typeof props === 'object' ? props : {}, children: [], text: JSON.stringify(items ?? []) }; },
    box: (...args: unknown[]) => makeNode('box', args), row: (...args: unknown[]) => makeNode('row', args),
    col: (...args: unknown[]) => makeNode('col', args), frame: (...args: unknown[]) => makeNode('frame', args),
    spacer: (props?: unknown) => ({ kind: 'spacer', props: propsOf(props), children: [] }),
    divider: (props?: unknown) => ({ kind: 'divider', props: propsOf(props), children: [] }),
    badge: (props?: unknown) => ({ kind: 'badge', props: propsOf(props), children: [] }),
    button: (props?: unknown) => ({ kind: 'button', props: propsOf(props), children: [] }),
    iconButton: (props?: unknown) => ({ kind: 'iconButton', props: propsOf(props), children: [] }),
    icon: (name: unknown, props?: unknown) => ({ kind: 'icon', props: { ...propsOf(props), name }, children: [] }),
    field: (rawProps?: unknown) => makeField(rawProps),
    switch: (props?: unknown) => ({ kind: 'switch', props: propsOf(props), children: [] }),
    checkbox: (props?: unknown) => ({ kind: 'checkbox', props: propsOf(props), children: [] }),
    radio: (props?: unknown) => ({ kind: 'radio', props: propsOf(props), children: [] }),
    progressBar: (props?: unknown) => ({ kind: 'progressBar', props: propsOf(props), children: [] }),
    loader: (props?: unknown) => ({ kind: 'loader', props: propsOf(props), children: [] }),
    keybind: (props?: unknown) => ({ kind: 'keybind', props: propsOf(props), children: [] }),
    pill: (props?: unknown) => ({ kind: 'pill', props: propsOf(props), children: [] }),
    image: (props?: unknown, fallback?: unknown) => ({ kind: 'image', props: propsOf(props), children: fallback === undefined ? [] : [fallback] }),
    markdown: (content: unknown, props?: unknown) => {
      const base = typeof content === 'string' ? { ...propsOf(props), source: content } : propsOf(content);
      return { kind: 'markdown', props: base, children: [], text: typeof base.source === 'string' ? base.source : '' };
    },
    code: (content: unknown, props?: unknown) => {
      const base = typeof content === 'string' ? { ...propsOf(props), content } : propsOf(content);
      return { kind: 'code', props: base, children: [], text: String(typeof content === 'string' ? content : base.content ?? '') };
    },
    canvas: (...args: unknown[]) => makeNode('canvas', args),
    tabs: (props?: unknown) => ({ kind: 'tabs', props: propsOf(props), children: [] }),
    segmented: (props?: unknown) => ({ kind: 'segmented', props: propsOf(props), children: [] }),
    select: (props?: unknown) => ({ kind: 'select', props: propsOf(props), children: [] }),
    collapsible: (...args: unknown[]) => makeNode('collapsible', args),
    listbox: (...args: unknown[]) => makeNode('listbox', args),
    option: (...args: unknown[]) => makeNode('option', args),
    metric: (props?: unknown) => ({ kind: 'metric', props: propsOf(props), children: [] }),
    table: (props?: unknown) => ({ kind: 'table', props: propsOf(props), children: [] }),
    tree: (props?: unknown) => ({ kind: 'tree', props: propsOf(props), children: [] }),
    slider: (props?: unknown) => ({ kind: 'slider', props: propsOf(props), children: [] }),
    chart: (props?: unknown) => ({ kind: 'chart', props: propsOf(props), children: [] }),
    virtualList: (props?: unknown) => makeVirtualList(propsOf(props)),
    settingsRow: (props?: unknown, control?: unknown) => ({ kind: 'settingsRow', props: propsOf(props), children: control === undefined ? [] : [control] }),
    settingsList: (props?: unknown, rows?: unknown) => ({ kind: 'settingsList', props: propsOf(props), children: Array.isArray(rows) ? rows : [] }),
    dialogHeader: (props?: unknown) => ({ kind: 'dialogHeader', props: propsOf(props), children: [] }),
    flyoutRow: (props?: unknown) => ({ kind: 'flyoutRow', props: propsOf(props), children: [] }),
    tooltip: (props: unknown, children: unknown[]) => ({ kind: 'tooltip', props: propsOf(props), children: Array.isArray(children) ? children : [] }),
    hex: (value: string) => value,
    fragment: (...children: unknown[]) => ({ kind: 'fragment', props: {}, children: children.flat(Infinity).filter((item) => item !== null && item !== undefined && item !== false) }),
    el: (tag: string, props?: unknown, ...children: unknown[]) => ({ kind: String(tag).toLowerCase(), props: propsOf(props), children: children.flat(Infinity) }),
  };
  function propsOf(value: unknown): any { return value && typeof value === 'object' ? value : {}; }
  function makeNode(kind: string, args: unknown[]) {
    const props = propsOf(args[0]);
    const children: unknown[] = [];
    for (const arg of args.slice(1)) flatten(arg, children);
    return { kind, props, children };
  }
  function flatten(value: unknown, output: unknown[]) {
    if (Array.isArray(value)) for (const item of value) flatten(item, output);
    else if (value !== null && value !== undefined && value !== false) output.push(value);
  }
  function makeEditor(initial?: string) {
    let text = initial ?? '', version = 0, focused = false;
    const selection = { start: 0, stop: 0 };
    const changed = env.makeSignal(), submitted = env.makeSignal(), focusChanged = env.makeSignal(), keyPressed = env.makeSignal();
    const editor: any = {
      __editor: true,
      Text: () => text,
      SetText(next: string) { text = String(next ?? ''); selection.start = selection.stop = text.length; version += 1; changed.Fire(text); env.scheduleRender(); },
      _input(next: string) { text = String(next ?? ''); selection.start = selection.stop = text.length; version += 1; if (changed.subscriptions.size > 0) changed.Fire(text); },
      Version: () => version,
      Focus() { if (!focused) { focused = true; focusChanged.Fire(true); } },
      Blur() { if (focused) { focused = false; focusChanged.Fire(false); } },
      SelectAll() { selection.start = 0; selection.stop = text.length; },
      Focused: () => focused,
      Selection: () => ({ ...selection }),
      SetSelection(start: number, stop: number) { selection.start = start; selection.stop = stop; },
      SelectionUtf16: () => ({ ...selection }),
      SetSelectionUtf16(start: number, stop: number) { selection.start = start; selection.stop = stop; return true; },
      Insert(value: string) { const start = Math.min(selection.start, text.length), stop = Math.min(selection.stop, text.length); text = text.slice(0, start) + value + text.slice(stop); selection.start = selection.stop = start + value.length; version += 1; changed.Fire(text); env.scheduleRender(); },
      Undo() {}, Redo() {},
      Changed: changed, Submitted: submitted, FocusChanged: focusChanged, KeyPressed: keyPressed,
    };
    editor.__editorId = env.nextHandlerId();
    env.handlers.set(editor.__editorId, editor);
    env.markEditor?.(editor.__editorId);
    return editor;
  }
  function makeField(raw: unknown) {
    const source = propsOf(raw);
    const props: any = { ...source };
    const editor = source.editor;
    if (editor && editor.__editor) {
      props.value = editor.Text();
      props.secure = Boolean(props.secure);
      delete props.editor;
      let id = editor.__fieldHandlerId;
      if (typeof id !== 'number') {
        id = env.addHandler((event: any) => {
          const text = event && typeof event.text === 'string' ? event.text : '';
          if (event?.kind === 'submit') editor.Submitted.Fire(text);
          else editor._input(text);
        });
        editor.__fieldHandlerId = id;
      }
      props.onInput = { __handler: id };
    }
    return { kind: 'field', props, children: [] };
  }
  function makeVirtualList(props: any) {
    const count = Math.max(0, Math.min(Number(props.count) || 0, 2000));
    const renderRow = props.renderRow;
    if (typeof renderRow !== 'function') env.fail('plugin-execution-failed', 'A plugin registered an invalid virtual list.');
    const visible = Math.min(count, 40);
    const children = [];
    for (let index = 0; index < visible; index += 1) {
      try { children.push(env.serializeNode(renderRow(index))); } catch (error) { env.report(error); break; }
    }
    return { kind: 'virtualList', props: { ...props, renderRow: undefined, count }, children: children.filter((child) => child !== null) };
  }
  const ui = new Proxy(uiBase, { get(target, property) { if (typeof property !== 'string') return undefined; if (property in target) return target[property]; return () => ({ kind: 'unsupported', props: { component: property }, children: [] }); } });
  return { ui, services, windowServices, appServices, makeEditor };
}
