import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { describe, expect, it } from 'vitest';

import { parsePluginGuiFiles, parsePluginGuiManifest, validatePluginGuiPath } from '@/features/extensions/model/plugin-gui-package';
import type { PluginGuiFile } from '@/features/extensions/model/plugin-gui';
import { createPsychoscriptDocument } from '@/features/extensions/ui/plugin-gui-document';
import { compilePluginModules, parsePluginTranslations } from '@/features/extensions/ui/plugin-gui-runtime';

// Pinned source revisions validated on 2026-12-21. Point the *_GUI variables at
// checkouts of these revisions (see docs/architecture/plugin-guis.md).
const PACKAGES = [
  { name: 'flowgraph', env: 'OPENCODE_FLOWGRAPH_GUI', revision: '64f79b41f73c89bcfe266bbddb397b530611e781' },
  { name: 'taskfeed', env: 'OPENCODE_TASKFEED_GUI', revision: 'c5d3addee8bb8be9eb1593b48cb6d1098b62b0b0' },
  { name: 'iterchange', env: 'OPENCODE_CLOUD_LINK_GUI', revision: 'c69781204784734a7e5975a110959268d0cb878c' },
];
const roots = PACKAGES.map((entry) => ({ ...entry, root: process.env[entry.env] })).filter((entry) => entry.root);
const realPackageTest = process.env.OPENCODE_REAL_PLUGIN_TEST === '1' && roots.length === PACKAGES.length ? it : it.skip;

function packageFiles(directory: string): PluginGuiFile[] {
  const files: PluginGuiFile[] = [];
  const visit = (relative: string) => {
    for (const name of readdirSync(path.join(directory, relative)).sort()) {
      if (name.startsWith('.') || name === 'node_modules') continue;
      const next = relative ? `${relative}/${name}` : name;
      if (statSync(path.join(directory, next)).isDirectory()) { visit(next); continue; }
      try {
        validatePluginGuiPath(next);
      } catch {
        continue;
      }
      const content = readFileSync(path.join(directory, next), 'utf8');
      if (content.includes('\u0000')) continue;
      files.push({ path: next, content });
    }
  };
  visit('');
  return files;
}

function hostMessages(page: import('@playwright/test').Page) {
  return page.evaluate(() => ((window as any).__messages ?? []).filter((message: any) => message.type === 'host').map((message: any) => ({ kind: message.kind, payload: message.payload })));
}

async function runPackage(page: import('@playwright/test').Page, files: PluginGuiFile[], half: 'app' | 'window', revision: string) {
  await page.setContent('<!doctype html><html><body></body></html>');
  const manifest = parsePluginGuiManifest(files);
  const modules = compilePluginModules(files, `${manifest.id}:${revision}`);
  const state = {
    servers: [{ key: 'server', id: 'server', name: 'OpenCode', url: 'https://server.test', state: 'ready', current: true }],
    current: 'server', sessions: [], routed: null, route: { kind: 'home', server: 'server' },
    connected: true, visible: true, locale: 'en',
  };
  const documentHtml = createPsychoscriptDocument({
    instanceId: `${manifest.id}:${half}:test`, pluginId: manifest.id, revision, half,
    contract: manifest.contract, capabilities: manifest.capabilities, entry: manifest.entry,
    ...(manifest.app ? { app: manifest.app } : {}), options: {}, modules, locale: 'en',
    translations: parsePluginTranslations(files, `${manifest.id}:${revision}`), appVersion: '1.0.0', platform: 'linux', dark: false,
    session: { id: '', directory: '/repo' },
    server: { id: 'server', name: 'OpenCode', url: 'https://server.test', builtin: true, key: 'server' },
    state,
  });
  await page.evaluate((html) => {
    const messages: any[] = [];
    (window as any).__messages = messages;
    window.addEventListener('message', (event) => {
      const message = event.data as any;
      if (!message || typeof message !== 'object') return;
      messages.push(message);
      if (message.type !== 'host') return;
      const value = message.kind === 'server-request' || message.kind === 'server-rpc'
        ? { ok: false, status: 503, text: '', error: 'offline fixture' }
        : null;
      (document.querySelector('iframe') as HTMLIFrameElement | null)?.contentWindow?.postMessage({ type: 'host-result', id: message.id, ok: true, value }, '*');
    });
    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.srcdoc = html;
    document.body.appendChild(iframe);
  }, documentHtml);
  const started = Date.now();
  await page.waitForFunction(() => (window as any).__messages.some((message: any) => message.type === 'ready' || message.type === 'error'), undefined, { timeout: 20_000 });
  const failures = await page.evaluate(() => (window as any).__messages.filter((message: any) => message.type === 'error'));
  if (failures.length) throw new Error(JSON.stringify(failures, null, 2));
  if (half === 'window') {
    await page.waitForFunction(() => (window as any).__messages.some((message: any) => message.type === 'render'), undefined, { timeout: 20_000 });
    const rendered = Date.now();
    const renderCount = await page.evaluate(() => (window as any).__messages.filter((message: any) => message.type === 'render').length);
    for (let index = 0; index < 3; index += 1) {
      await page.evaluate((sameState) => {
        (document.querySelector('iframe') as HTMLIFrameElement | null)?.contentWindow?.postMessage({ type: 'host-state', state: sameState }, '*');
      }, state);
    }
    await page.waitForTimeout(150);
    const after = await page.evaluate(() => (window as any).__messages.filter((message: any) => message.type === 'render').length);
    expect(after, `${manifest.id} ignores identical host-state snapshots`).toBe(renderCount);
    const messages = await page.evaluate(() => (window as any).__messages);
    expect(messages.filter((message: any) => message.type === 'error')).toEqual([]);
    return { manifest, messages, firstRenderMs: rendered - started };
  }
  await page.waitForFunction(() => (window as any).__messages.some((message: any) => message.type === 'rendered'), undefined, { timeout: 20_000 });
  const messages = await page.evaluate(() => (window as any).__messages);
  expect(messages.filter((message: any) => message.type === 'error')).toEqual([]);
  return { manifest, messages, firstRenderMs: 0 };
}

describe('real packaged plugin GUIs', () => {
  realPackageTest('renders FlowGraph, Taskfeed (window and app) and Iterchange', async () => {
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      for (const entry of roots) {
        const head = execFileSync('git', ['-C', entry.root!, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
        expect(head).toBe(entry.revision);
      }

      for (const entry of roots) {
        const files = parsePluginGuiFiles(packageFiles(entry.root!));
        const window = await runPackage(page, files, 'window', entry.revision);
        const render = window.messages.find((message: any) => message.type === 'render');
        expect(render?.tree, `${entry.name} window half renders a panel`).toBeTruthy();
        expect(JSON.stringify(render.tree).length, `${entry.name} window half renders meaningful content`).toBeGreaterThan(100);
        expect(window.firstRenderMs, `${entry.name} first meaningful render stays bounded`).toBeLessThan(3_000);

        if (window.manifest.app) {
          const app = await runPackage(page, files, 'app', entry.revision);
          expect((await hostMessages(page)).length, `${entry.name} app half talks to the host`).toBeGreaterThan(0);
          expect(app.messages.some((message: any) => message.type === 'rendered')).toBe(true);
        }
      }
    } finally {
      await browser.close();
    }
  }, 120_000);
});
