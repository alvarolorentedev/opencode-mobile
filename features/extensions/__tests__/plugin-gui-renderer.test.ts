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
