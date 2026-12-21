import { execFileSync } from 'node:child_process';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  PSYCHOSCRIPT_SANDBOX_BOOTSTRAP_GLOBAL,
  PSYCHOSCRIPT_SANDBOX_SOURCE,
} from '@/features/extensions/ui/plugin-gui-sandbox-artifact';

type Message = Record<string, any>;

/** Executes the generated artifact with no application scope, like the iframe. */
function runArtifact() {
  const messages: Message[] = [];
  const listeners = new Map<string, ((event: any) => void)[]>();
  const window: any = {
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    addEventListener(type: string, listener: (event: any) => void) {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
    removeEventListener() {},
  };
  const parent = {
    postMessage(message: Message) {
      messages.push(message);
      if (message.type !== 'host') return;
      queueMicrotask(() => {
        for (const listener of listeners.get('message') ?? []) {
          listener({ source: parent, data: { type: 'host-result', id: message.id, ok: true, value: null } });
        }
      });
    },
  };
  // In a browser `window` is the global object, so a plugin's bare setInterval
  // hits the overridden window.setInterval. Model that faithfully.
  window.window = window;
  window.parent = parent;
  Object.assign(window, {
    console,
    queueMicrotask,
    Promise,
    Map,
    Set,
    WeakSet,
    Date,
    Math,
    JSON,
    Intl,
    Error,
    Object,
    Array,
    String,
    Number,
    Boolean,
    encodeURIComponent,
    crypto: { randomUUID: () => '00000000-0000-4000-8000-000000000000' },
  });
  const context = vm.createContext(window);
  vm.runInContext(PSYCHOSCRIPT_SANDBOX_SOURCE, context, { filename: 'psychoscript-sandbox.js' });
  const send = (data: unknown) => {
    for (const listener of listeners.get('message') ?? []) listener({ source: parent, data });
  };
  return {
    messages,
    listeners,
    parent,
    send,
    bootstrap: (config: unknown) => (window[PSYCHOSCRIPT_SANDBOX_BOOTSTRAP_GLOBAL] as (cfg: unknown) => void)(config),
    dispose: () => {
      send({ type: 'dispose', reason: 'reload' });
    },
  };
}

const baseConfig = {
  instanceId: 'instance', pluginId: 'demo', contract: '1.22', capabilities: [], options: {},
  locale: 'en', translations: {}, appVersion: '1.0.0', platform: 'linux', dark: false,
  state: { visible: true, locale: 'en' },
};

describe('generated Psychoscript sandbox artifact', () => {
  it('is current with its sources', () => {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
    expect(() => execFileSync(process.execPath, ['scripts/gen-plugin-sandbox.mjs', '--check'], { cwd: root, stdio: 'pipe' })).not.toThrow();
  });

  it('initializes an application half, loads modules and disposes subscriptions', async () => {
    const run = runArtifact();
    run.bootstrap({
      ...baseConfig,
      half: 'app', entry: 'init.js', app: 'app.js',
      modules: {
        'app.js': `const plugin = require('@opencode/plugin').default
module.exports = plugin.defineApp((ctx) => {
  const Toast = ctx.GetService('Toast')
  const Server = ctx.GetService('Server')
  Server.OnEvent('demo').Connect(() => undefined)
  ctx.Disposing.Connect((reason) => Toast.Show({ title: 'disposed:' + reason }))
  let ticks = 0
  setInterval(() => { ticks += 1; Toast.Show({ title: 'tick-' + ticks }) }, 5)
  Toast.Show({ title: 'app-ready' })
})`,
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(run.messages).toContainEqual(expect.objectContaining({ type: 'ready', half: 'app' }));
    expect(run.messages).toContainEqual(expect.objectContaining({ type: 'host', kind: 'toast-show' }));
    expect(run.messages).toContainEqual(expect.objectContaining({ type: 'host', kind: 'subscribe' }));
    run.dispose();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(run.messages).toContainEqual(expect.objectContaining({ type: 'host', kind: 'toast-show', payload: expect.objectContaining({ spec: expect.objectContaining({ title: 'disposed:reload' }) }) }));
    expect(run.messages.filter((message) => message.type === 'host' && String(message.payload?.spec?.title).startsWith('tick-'))).toEqual([]);
    expect(run.messages.filter((message) => message.type === 'error')).toEqual([]);
  });

  it('initializes a window half, registers a panel and renders declarative UI', async () => {
    const run = runArtifact();
    run.bootstrap({
      ...baseConfig,
      half: 'window', entry: 'init.js',
      modules: {
        'init.js': `const plugin = require('@opencode/plugin').default
const ui = require('@opencode/ui').default
module.exports = plugin.defineWindow((ctx) => {
  ctx.AddPanel({ id: 'main', title: 'Main', render: () => ui.col({}, [ui.text('Hello {1}', 'world')]) })
})`,
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(run.messages).toContainEqual(expect.objectContaining({ type: 'ready', panels: [{ id: 'main', title: 'Main' }] }));
    const render = run.messages.find((message) => message.type === 'render');
    expect(render).toBeDefined();
    expect(render!.tree.children[0].text).toBe('Hello world');
    expect(run.messages).toContainEqual(expect.objectContaining({ type: 'stage', stage: 'first-render' }));
    expect(run.messages.filter((message) => message.type === 'error')).toEqual([]);
  });

  it('reports the failing stage instead of an undefined reference', async () => {
    const run = runArtifact();
    run.bootstrap({
      ...baseConfig,
      half: 'window', entry: 'init.js',
      modules: { 'init.js': 'throw new Error("boom")' },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(run.messages).toContainEqual(expect.objectContaining({
      type: 'error', code: 'runtime-initialization-failed', stage: 'window-half-initialization', message: 'boom',
    }));
  });
});

describe('generated Psychoscript sandbox scheduling and diagnostics', () => {
  it('ignores identical host-state snapshots and coalesces multiple signals into one render', async () => {
    const run = runArtifact();
    run.bootstrap({
      ...baseConfig, half: 'window', entry: 'init.js',
      modules: {
        'init.js': `const plugin = require('@opencode/plugin').default
const ui = require('@opencode/ui').default
module.exports = plugin.defineWindow((ctx) => {
  const changed = ctx.CreateSignal()
  let count = 0
  ctx.AddPanel({ id: 'main', title: 'Main', render: (view) => ui.col({}, [
    ui.text('count ' + count),
    ui.button({ text: 'go', onPress: view.Handler(() => { count += 1; changed.Fire(); changed.Fire(); changed.Fire() }) }),
  ]) })
})`,
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const renders = () => run.messages.filter((message) => message.type === 'render');
    expect(renders()).toHaveLength(1);
    const initial = renders()[0];
    expect(initial.tree.children[0].text).toBe('count 0');

    run.send({ type: 'host-state', state: { visible: true, locale: 'en' } });
    run.send({ type: 'host-state', state: { visible: true, locale: 'en' } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(renders()).toHaveLength(1);

    run.send({ type: 'event', id: initial.tree.children[1].props.onPress.__handler, event: { kind: 'press' } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(renders()).toHaveLength(2);
    expect(renders().at(-1)!.tree.children[0].text).toBe('count 1');
  });

  it('keeps view.Memo caching across host-state refreshes and bounds handler registries', async () => {
    const run = runArtifact();
    run.bootstrap({
      ...baseConfig, half: 'window', entry: 'init.js',
      modules: {
        'init.js': `const plugin = require('@opencode/plugin').default
const ui = require('@opencode/ui').default
module.exports = plugin.defineWindow((ctx) => {
  const changed = ctx.CreateSignal()
  let builds = 0
  let clicks = 0
  ctx.AddPanel({ id: 'main', title: 'Main', render: (view) => view.Memo('main', changed.Version(), () => {
    builds += 1
    return ui.col({}, [
      ui.text('builds ' + builds),
      ui.button({ text: 'click', onPress: view.Handler(() => { clicks += 1; changed.Fire() }) }),
    ])
  }) })
})`,
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const lastRender = () => run.messages.filter((message) => message.type === 'render').at(-1)!;
    expect(lastRender()!.tree.children[0].text).toBe('builds 1');

    run.send({ type: 'event', id: lastRender()!.tree.children[1].props.onPress.__handler, event: { kind: 'press' } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(lastRender()!.tree.children[0].text).toBe('builds 2');

    run.send({ type: 'host-state', state: { visible: true, locale: 'en', route: { kind: 'settings' } } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    // Memo hit produced the same serialized tree, so the host received no new render.
    expect(lastRender()!.tree.children[0].text).toBe('builds 2');

    run.send({ type: 'event', id: lastRender()!.tree.children[1].props.onPress.__handler, event: { kind: 'press' } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(lastRender()!.tree.children[0].text).toBe('builds 3');
  });

  it('bounds handler registries during prolonged rendering', async () => {
    const run = runArtifact();
    run.bootstrap({
      ...baseConfig, half: 'window', entry: 'init.js',
      modules: {
        'init.js': `const plugin = require('@opencode/plugin').default
const ui = require('@opencode/ui').default
module.exports = plugin.defineWindow((ctx) => {
  const changed = ctx.CreateSignal()
  let count = 0
  ctx.AddPanel({ id: 'main', title: 'Main', render: (view) => ui.button({
    text: 'count ' + count,
    onPress: view.Handler(() => { count += 1; changed.Fire() }),
  }) })
})`,
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const renders = () => run.messages.filter((message) => message.type === 'render');
    for (let index = 0; index < 560; index += 1) {
      const current = renders().at(-1)!;
      run.send({ type: 'event', id: current.tree.props.onPress.__handler, event: { kind: 'press' } });
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(renders()).toHaveLength(561);
    expect(renders().at(-1)!.stats.handlers).toBeLessThanOrEqual(512);
  });

  it('reports missing modules with importing module, path, revision and transfer exclusion', async () => {
    const run = runArtifact();
    run.bootstrap({
      ...baseConfig, revision: 'rev-42', half: 'window', entry: 'init.js',
      modules: { 'init.js': "require('./observe.cjs')" },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const error = run.messages.find((message) => message.type === 'error');
    expect(error).toBeDefined();
    expect(error!.message).toContain('init.js');
    expect(error!.message).toContain('./observe.cjs');
    expect(error!.message).toContain('rev-42');
    expect(error!.message).toContain('.cjs');
    expect(error!.missingImport).toEqual({
      importingModule: 'init.js',
      requestedPath: './observe.cjs',
      pluginRevision: 'rev-42',
      extensionExcluded: true,
    });

    const second = runArtifact();
    second.bootstrap({
      ...baseConfig, revision: 'rev-43', half: 'window', entry: 'init.js',
      modules: { 'init.js': "require('./missing.js')" },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const missing = second.messages.find((message) => message.type === 'error');
    expect(missing!.missingImport).toMatchObject({
      importingModule: 'init.js', requestedPath: './missing.js', pluginRevision: 'rev-43', extensionExcluded: false,
    });
  });
});
