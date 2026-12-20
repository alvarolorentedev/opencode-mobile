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
