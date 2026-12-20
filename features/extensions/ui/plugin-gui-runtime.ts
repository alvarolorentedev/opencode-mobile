import { transform, type Transform } from 'sucrase';
import {
  PluginGuiError,
  pluginRpcAllowed,
  type PluginGuiBundle,
  type PluginGuiFile,
  type PluginGuiHostProps,
  type PluginGuiPanel,
  type PluginGuiTheme,
} from '@/features/extensions/model/plugin-gui';
import { createPsychoscriptDocument } from '@/features/extensions/ui/plugin-gui-document';
import { renderPluginGui } from '@/features/extensions/ui/plugin-gui-renderer';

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
button, input, select { font: inherit; }
.plugin-root { height: 100%; width: 100%; overflow: auto; }
`;

export type PluginHost = {
  title: string;
  panels: PluginGuiPanel[];
  selectPanel(panelId: string): void;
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

function compileModules(files: PluginGuiFile[]): Record<string, string> {
  const modules: Record<string, string> = {};
  for (const file of files) {
    const lower = file.path.toLowerCase();
    if (!/\.(js|jsx|ts|tsx)$/.test(lower)) continue;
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
  return modules;
}

function parseTranslations(files: PluginGuiFile[]): Record<string, Record<string, string>> {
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
  return translations;
}

function capabilityError(bundle: PluginGuiBundle, capability: string) {
  return new PluginGuiError(
    'unsupported-capability',
    `${bundle.manifest.name} did not declare the "${capability}" capability.`,
  );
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

  const modules = compileModules(input.bundle.files);
  const translations = parseTranslations(input.bundle.files);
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

  const fail = (code: PluginGuiError['code'], message: string) => {
    if (!disposed) void input.onError(new PluginGuiError(code, message));
  };
  const send = (message: unknown) => {
    if (!disposed) iframe.contentWindow?.postMessage(message, '*');
  };

  const onMessage = (event: MessageEvent) => {
    if (disposed || event.source !== iframe.contentWindow) return;
    const message = event.data as SandboxMessage | undefined;
    if (!message || typeof message !== 'object') return;

    if (message.type === 'ready') {
      panels = Array.isArray(message.panels)
        ? message.panels
            .filter((panel): panel is PluginGuiPanel =>
              Boolean(panel && typeof panel === 'object' && typeof (panel as PluginGuiPanel).id === 'string' && typeof (panel as PluginGuiPanel).title === 'string'),
            )
            .map((panel) => ({ id: panel.id, title: panel.title }))
        : [];
      void input.onPanels(panels);
      const selected = panels.find((panel) => panel.id === selectedPanelId) ?? panels[0];
      if (selected) {
        selectedPanelId = selected.id;
        title = selected.title;
        send({ type: 'select-panel', panelId: selected.id });
      }
    } else if (message.type === 'render') {
      const panelId = typeof message.panelId === 'string' ? message.panelId : selectedPanelId;
      if (selectedPanelId && panelId !== selectedPanelId) return;
      try {
        renderPluginGui(mount, message.tree, input.theme, (handler, payload) => {
          send({ type: 'event', id: handler, event: payload });
        });
        if (typeof message.title === 'string') title = message.title;
      } catch (cause) {
        const error = cause instanceof PluginGuiError
          ? cause
          : new PluginGuiError('unsupported-component', cause instanceof Error ? cause.message : String(cause));
        void input.onError(error);
      }
    } else if (message.type === 'empty') {
      void input.onEmpty();
    } else if (message.type === 'error') {
      const code = typeof message.code === 'string' ? message.code as PluginGuiError['code'] : 'plugin-execution-failed';
      fail(code, typeof message.message === 'string' ? message.message : 'The plugin failed.');
    } else if (message.type === 'host') {
      const id = Number(message.id);
      const kind = message.kind;
      const payload = (message.payload ?? {}) as Record<string, unknown>;
      const respond = (promise: Promise<unknown>) => {
        void promise.then(
          (value) => send({ type: 'host-result', id, ok: true, value }),
          (cause: unknown) => send({ type: 'host-result', id, ok: false, error: cause instanceof Error ? cause.message : String(cause) }),
        );
      };
      if (kind === 'rpc') {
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
    pluginId: input.bundle.manifest.id,
    contract: input.bundle.manifest.contract,
    capabilities: input.bundle.manifest.capabilities,
    entry: input.bundle.manifest.entry,
    options: input.bundle.options,
    modules,
    locale: input.locale,
    translations,
    session: input.session,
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
    dispose() {
      send({ type: 'dispose' });
      disposed = true;
      window.removeEventListener('message', onMessage);
      iframe.remove();
      mount.replaceChildren();
      shadow.replaceChildren();
    },
  };
}
