// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest';

import { renderPluginGui } from '@/features/extensions/ui/plugin-gui-renderer';

const theme = {
  mode: 'dark' as const,
  background: '#000000',
  foreground: '#ffffff',
  border: '#333333',
  tint: '#3399ff',
  surface: '#111111',
};

describe('Psychoscript declarative renderer', () => {
  it('renders nested text and forwards button handler ids and events', () => {
    const root = document.createElement('div');
    const send = vi.fn();
    renderPluginGui(root, {
      kind: 'col',
      props: { pad: 8, gap: 4 },
      children: [
        { kind: 'text', props: {}, children: [], text: 'Hello plugin' },
        { kind: 'button', props: { text: 'Run', onPress: { __handler: 7 } }, children: [] },
      ],
    }, theme, send);

    expect(root.textContent).toContain('Hello plugin');
    const button = root.querySelector('button');
    expect(button?.textContent).toBe('Run');
    button?.click();
    expect(send).toHaveBeenCalledWith(7, { kind: 'press' });
  });

  it('fails with a component diagnostic instead of skipping unsupported nodes', () => {
    const root = document.createElement('div');
    expect(() => renderPluginGui(root, { kind: 'terminalSurface', props: {}, children: [] }, theme, vi.fn()))
      .toThrowError(expect.objectContaining({ code: 'unsupported-component' }));
  });

  it('rejects remote images that would bypass the plugin sandbox', () => {
    const root = document.createElement('div');
    expect(() => renderPluginGui(root, {
      kind: 'image',
      props: { src: 'https://example.test/tracker.png' },
      children: [],
    }, theme, vi.fn())).toThrowError(expect.objectContaining({ code: 'unsupported-component' }));
  });
});

describe('Psychoscript renderer compatibility nodes', () => {
  it('renders QR icons, settings rows, virtual list rows and editor fields', () => {
    const root = document.createElement('div');
    const send = vi.fn();
    renderPluginGui(root, {
      kind: 'col', props: {}, children: [
        { kind: 'icon', props: { name: `qr:${encodeURIComponent('https://example.test/pair')}`, size: 120 }, children: [] },
        { kind: 'settingsList', props: { title: 'Pairing' }, children: [
          { kind: 'settingsRow', props: { title: 'Runtime', description: 'Connected' }, children: [
            { kind: 'button', props: { text: 'Refresh', onPress: { __handler: 2 } }, children: [] },
          ] },
        ] },
        { kind: 'virtualList', props: { count: 2, h: 100 }, children: [
          { kind: 'text', props: {}, children: [], text: 'Job A' },
        ] },
        { kind: 'field', props: { value: '3000', placeholder: 'Port', onInput: { __handler: 5 }, onSubmit: { __handler: 6 } }, children: [] },
      ],
    }, theme, send);
    expect(root.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 33 33');
    expect(root.textContent).toContain('Pairing');
    expect(root.textContent).toContain('Job A');
    const input = root.querySelector('input') as HTMLInputElement;
    input.value = '4000';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(send).toHaveBeenCalledWith(5, { kind: 'change', text: '4000' });
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(send).toHaveBeenCalledWith(6, { kind: 'submit', text: '4000' });
  });
});
