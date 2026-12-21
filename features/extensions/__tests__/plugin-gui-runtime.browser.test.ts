import { chromium } from '@playwright/test';
import { transform } from 'sucrase';
import { describe, expect, it } from 'vitest';

import { createPsychoscriptDocument } from '@/features/extensions/ui/plugin-gui-document';

// Requires a locally installed Chromium. Enable in browser-capable integration environments.
const browserTest = process.env.OPENCODE_BROWSER_TEST === '1' ? it : it.skip;

describe('Psychoscript sandbox runtime', () => {
  browserTest('loads a real module, renders its panel and invokes a host handler', async () => {
    const source = `import plugin from '@opencode/plugin'
import ui from '@opencode/ui'

export default plugin.defineWindow((ctx) => {
  const changed = ctx.CreateSignal()
  let count = 0
  ctx.AddPanel({
    id: 'main',
    title: 'Minimal upstream plugin',
    render: (view) => view.Memo('main', changed.Version(), () =>
      ui.col({ gap: 4 }, [
        ui.text('Count {1}', count),
        ui.button({ text: 'Increment', onPress: view.Handler(() => { count += 1; changed.Fire() }) }),
      ])),
  })
})
`;
    const module = transform(source, {
      transforms: ['typescript', 'imports'],
      filePath: 'init.ts',
      production: true,
    }).code;
    const documentHtml = createPsychoscriptDocument({
      pluginId: 'minimal',
      contract: '1.22',
      capabilities: ['server-rpc'],
      entry: 'init.ts',
      options: {},
      modules: { 'init.ts': module },
      locale: 'en',
      translations: {},
      session: { id: 'session-1', directory: '/workspace/demo-project' },
      dark: true,
    });

    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      await page.setContent('<!doctype html><html><body></body></html>');
      await page.evaluate((html) => {
        const messages: unknown[] = [];
        (window as unknown as { messages: unknown[] }).messages = messages;
        window.addEventListener('message', (event) => {
          const message = event.data as Record<string, unknown>;
          if (message?.type === 'ready') {
            (event.source as Window).postMessage({ type: 'select-panel', panelId: 'main' }, '*');
          }
          if (message?.type === 'render') messages.push(message);
          if (message?.type === 'error') throw new Error(String(message.message));
        });
        const iframe = document.createElement('iframe');
        iframe.setAttribute('sandbox', 'allow-scripts');
        iframe.srcdoc = html;
        document.body.appendChild(iframe);
      }, documentHtml);

      await page.waitForFunction(() => (window as unknown as { messages: unknown[] }).messages.length > 0);
      const initial = await page.evaluate(() => (window as unknown as { messages: any[] }).messages.at(-1));
      expect(initial.tree.children[0].text).toBe('Count 0');
      const handler = initial.tree.children[1].props.onPress.__handler;
      await page.evaluate((id) => {
        const frame = document.querySelector('iframe') as HTMLIFrameElement;
        frame.contentWindow?.postMessage({ type: 'event', id, event: { kind: 'press' } }, '*');
      }, handler);
      await page.waitForFunction(() => (window as unknown as { messages: any[] }).messages.length > 1);
      const updated = await page.evaluate(() => (window as unknown as { messages: any[] }).messages.at(-1));
      expect(updated.tree.children[0].text).toBe('Count 1');
      expect(updated.tree.children[1].props.onPress.__handler).not.toBe(handler);
    } finally {
      await browser.close();
    }
  });
});

async function runSandbox(page: import('@playwright/test').Page, html: string) {
  await page.evaluate((documentHtml) => {
    const messages: any[] = [];
    (window as unknown as { __messages: any[] }).__messages = messages;
    window.addEventListener('message', (event) => {
      const message = event.data as Record<string, any>;
      if (!message || typeof message !== 'object') return;
      messages.push(message);
      if (message.type === 'host') {
        const frame = document.querySelector('iframe');
        const value = message.kind === 'server-request' && message.payload?.path === '/api/location'
          ? { ok: true, status: 200, json: { directory: '/repo', project: { id: 'p', canonical: '/repo', directory: '/repo' } } }
          : message.kind === 'server-request' || message.kind === 'server-rpc'
            ? { ok: false, status: 503, text: '', error: 'offline fixture' }
            : null;
        frame?.contentWindow?.postMessage({ type: 'host-result', id: message.id, ok: true, value }, '*');
      }
    });
    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.srcdoc = documentHtml;
    document.body.appendChild(iframe);
  }, html);
}

describe('Psychoscript sandbox artifact isolation', () => {

  browserTest('coalesces signal renders and ignores identical host-state snapshots', async () => {
    const source = `const plugin = require('@opencode/plugin').default
const ui = require('@opencode/ui').default
module.exports = plugin.defineWindow((ctx) => {
  const changed = ctx.CreateSignal()
  let count = 0
  ctx.AddPanel({ id: 'main', title: 'Main', render: (view) => ui.col({}, [
    ui.text('count ' + count),
    ui.button({ text: 'go', onPress: view.Handler(() => { count += 1; changed.Fire(); changed.Fire(); changed.Fire() }) }),
  ]) })
})`;
    const html = createPsychoscriptDocument({
      instanceId: 'window:coalesce', pluginId: 'coalesce', revision: 'r1', half: 'window', contract: '1.22', capabilities: [],
      entry: 'init.js', options: {}, locale: 'en', translations: {}, appVersion: '1.0.0', dark: false, modules: { 'init.js': source },
    });
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      await page.setContent('<!doctype html><html><body></body></html>');
      await page.evaluate((documentHtml) => {
        const messages: any[] = [];
        (window as any).__messages = messages;
        window.addEventListener('message', (event) => {
          const message = event.data as Record<string, any>;
          if (message?.type === 'ready') (event.source as Window).postMessage({ type: 'select-panel', panelId: 'main' }, '*');
          messages.push(message);
        });
        const iframe = document.createElement('iframe');
        iframe.setAttribute('sandbox', 'allow-scripts');
        iframe.srcdoc = documentHtml;
        document.body.appendChild(iframe);
      }, html);
      await page.waitForFunction(() => (window as any).__messages.some((message: any) => message.type === 'render'));
      const initial = await page.evaluate(() => (window as any).__messages.filter((message: any) => message.type === 'render'));
      expect(initial).toHaveLength(1);
      await page.evaluate(() => {
        const frame = document.querySelector('iframe') as HTMLIFrameElement;
        frame.contentWindow?.postMessage({ type: 'host-state', state: { visible: true, locale: 'en' } }, '*');
        frame.contentWindow?.postMessage({ type: 'host-state', state: { visible: true, locale: 'en' } }, '*');
      });
      await page.waitForTimeout(100);
      expect(await page.evaluate(() => (window as any).__messages.filter((message: any) => message.type === 'render'))).toHaveLength(1);
      await page.evaluate((handler) => {
        const frame = document.querySelector('iframe') as HTMLIFrameElement;
        frame.contentWindow?.postMessage({ type: 'event', id: handler, event: { kind: 'press' } }, '*');
      }, initial[0].tree.children[1].props.onPress.__handler);
      await page.waitForFunction(() => (window as any).__messages.filter((message: any) => message.type === 'render').length === 2);
      const updated = await page.evaluate(() => (window as any).__messages.filter((message: any) => message.type === 'render').at(-1));
      expect(updated.tree.children[0].text).toBe('count 1');
    } finally {
      await browser.close();
    }
  });

  browserTest('runs only the generated artifact inside an opaque-origin iframe', async () => {
    const html = createPsychoscriptDocument({
      instanceId: 'window:artifact', pluginId: 'artifact', revision: 'r1', half: 'window', contract: '1.22', capabilities: [],
      entry: 'init.js', options: {}, locale: 'en', translations: {}, appVersion: '1.0.0', session: { id: '', directory: '/repo' }, dark: false,
      modules: {
        'init.js': `const plugin = require('@opencode/plugin').default
const ui = require('@opencode/ui').default
module.exports = plugin.defineWindow((ctx) => {
  ctx.AddPanel({ id: 'main', title: 'Main', render: () => ui.text('artifact only') })
})`,
      },
    });
    expect(html).toContain('__opencodePsychoscriptBootstrap');
    expect(html).not.toMatch(/psychoscriptSandbox\.toString|psychoscriptSandboxPlatform\.toString/);
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      await page.setContent('<!doctype html><html><body></body></html>');
      await page.evaluate(() => { (window as any).applicationSecret = 'parent-only'; });
      await runSandbox(page, html);
      await page.waitForFunction(() => (window as any).__messages.some((message: any) => message.type === 'ready'));
      await page.waitForFunction(() => (window as any).__messages.some((message: any) => message.type === 'render'));
      const frame = page.frames()[1];
      expect(await frame.evaluate(() => (window as any).applicationSecret)).toBeUndefined();
      expect(await frame.evaluate(() => typeof (window as any).__opencodePsychoscriptBootstrap)).toBe('function');
    } finally {
      await browser.close();
    }
  });
});

describe('Psychoscript sandbox compatibility', () => {
  browserTest('runs an app half with service checks, host calls and disposal signals', async () => {
    const source = `const plugin = require('@opencode/plugin').default
module.exports = plugin.defineApp((ctx) => {
  const Toast = ctx.GetService('Toast')
  const Notifications = ctx.GetService('Notifications')
  const Sessions = ctx.GetService('Sessions')
  const Console = ctx.GetService('Console')
  const Server = ctx.GetService('Server')
  ctx.Disposing.Connect((reason) => Toast.Show({ title: 'disposed:' + reason }))
  void Server.RequestAsync('GET', '/api/location').catch(() => undefined)
  Server.OnEvent('prefix', { server: 'a' }).Connect(() => undefined)
  Toast.Show({ title: 'app-ready' })
  Notifications.Notify({ id: 'n1', title: 'Alert', body: 'Body', sessionId: 's1' })
  Sessions.SetOwner('s1', { badge: 'Plugin working' })
  let denied = ''
  try { ctx.GetService('Layout') } catch (error) { denied = error.message }
  Console.Log('denied=' + denied)
})
`;
    const html = createPsychoscriptDocument({
      instanceId: 'app:demo', pluginId: 'demo', half: 'app', contract: '1.22', capabilities: ['server-rpc'],
      entry: 'init.js', app: 'app.js', options: {}, modules: { 'app.js': source }, locale: 'en', translations: {},
      appVersion: '1.0.0', platform: 'linux', session: { id: '', directory: '/repo' }, dark: false,
      state: { servers: [], current: null, sessions: [], routed: null, route: { kind: 'home' }, connected: true, visible: true, locale: 'en' },
    });
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      await page.setContent('<!doctype html><html><body></body></html>');
      await runSandbox(page, html);
      await page.waitForFunction(() => (window as any).__messages.some((message: any) => message.type === 'ready'));
      await page.waitForFunction(() => (window as any).__messages.some((message: any) => message.type === 'host' && message.kind === 'console-write'));
      const calls = await page.evaluate(() => (window as any).__messages.filter((message: any) => message.type === 'host').map((message: any) => ({ kind: message.kind, payload: message.payload })));
      expect(calls.some((call: any) => call.kind === 'toast-show' && call.payload.spec.title === 'app-ready')).toBe(true);
      expect(calls.some((call: any) => call.kind === 'notification-notify' && call.payload.title === 'Alert')).toBe(true);
      expect(calls.some((call: any) => call.kind === 'sessions-set-owner' && call.payload.spec.badge === 'Plugin working')).toBe(true);
      expect(calls.some((call: any) => call.kind === 'console-write' && call.payload.message.includes('Layout'))).toBe(true);
      expect(calls.some((call: any) => call.kind === 'server-request' && call.payload.path === '/api/location')).toBe(true);
      expect(calls.some((call: any) => call.kind === 'subscribe' && call.payload.topic === 'server-event')).toBe(true);
      await page.evaluate(() => {
        const frame = document.querySelector('iframe') as HTMLIFrameElement;
        frame.contentWindow?.postMessage({ type: 'dispose', reason: 'reload' }, '*');
      });
      await page.waitForFunction(() => (window as any).__messages.some((message: any) => message.type === 'host' && message.kind === 'toast-show' && message.payload.spec.title === 'disposed:reload'));
      const errors = await page.evaluate(() => (window as any).__messages.filter((message: any) => message.type === 'error'));
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
    }
  });

});

describe('Psychoscript lifecycle', () => {
  browserTest('pauses app timers off-screen and resumes them on foreground', async () => {
    const source = `const plugin = require('@opencode/plugin').default
module.exports = plugin.defineApp((ctx) => {
  const Toast = ctx.GetService('Toast')
  let count = 0
  setInterval(() => { count += 1; Toast.Show({ title: 'tick-' + count }) }, 40)
})
`;
    const html = createPsychoscriptDocument({
      instanceId: 'app:timers', pluginId: 'timers', half: 'app', contract: '1.22', capabilities: [],
      entry: 'init.js', app: 'app.js', options: {}, modules: { 'app.js': source }, locale: 'en', translations: {},
      appVersion: '1.0.0', platform: 'linux', state: { visible: true, locale: 'en' }, dark: false,
    });
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      await page.setContent('<!doctype html><html><body></body></html>');
      await runSandbox(page, html);
      const ticks = () => page.evaluate(() => (window as any).__messages.filter((message: any) => message.type === 'host' && message.kind === 'toast-show' && String(message.payload.spec.title).startsWith('tick-')).length);
      await page.waitForFunction(() => (window as any).__messages.some((message: any) => message.type === 'host' && message.kind === 'toast-show' && String(message.payload.spec.title).startsWith('tick-')));
      await page.evaluate(() => {
        const frame = document.querySelector('iframe') as HTMLIFrameElement;
        frame.contentWindow?.postMessage({ type: 'host-state', state: { visible: false } }, '*');
      });
      await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 120)));
      const pausedAt = await ticks();
      await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 160)));
      expect(await ticks()).toBe(pausedAt);
      await page.evaluate(() => {
        const frame = document.querySelector('iframe') as HTMLIFrameElement;
        frame.contentWindow?.postMessage({ type: 'host-state', state: { visible: true } }, '*');
      });
      await page.waitForFunction((count: number) => (window as any).__messages.filter((message: any) => message.type === 'host' && message.kind === 'toast-show' && String(message.payload.spec.title).startsWith('tick-')).length > count, pausedAt, { timeout: 5_000 });
    } finally {
      await browser.close();
    }
  });
});
