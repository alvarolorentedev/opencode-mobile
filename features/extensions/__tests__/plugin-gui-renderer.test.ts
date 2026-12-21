// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest';

import { renderPluginGui, unmountPluginGui } from '@/features/extensions/ui/plugin-gui-renderer';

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

describe('Psychoscript incremental reconciliation', () => {
  it('preserves DOM identity, updates handlers and removes obsolete nodes', () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    const send = vi.fn();
    const tree = (label: string, handler: number, extra = false) => ({
      kind: 'col', props: { gap: 4 }, children: [
        { kind: 'text', props: { key: 'label' }, children: [], text: label },
        { kind: 'button', props: { key: 'run', text: 'Run', onPress: { __handler: handler } }, children: [] },
        ...(extra ? [{ kind: 'text', props: { key: 'obsolete' }, children: [], text: 'Obsolete' }] : []),
      ],
    });
    try {
      renderPluginGui(root, tree('First', 1, true), theme, send);
      const column = root.firstElementChild!;
      const label = root.querySelector('span')!;
      const button = root.querySelector('button')!;
      expect(root.textContent).toContain('Obsolete');

      renderPluginGui(root, tree('Second', 2, false), theme, send);
      expect(root.firstElementChild).toBe(column);
      expect(root.querySelector('span')).toBe(label);
      expect(root.querySelector('button')).toBe(button);
      expect(label.textContent).toBe('Second');
      expect(root.textContent).not.toContain('Obsolete');
      button.click();
      expect(send).toHaveBeenLastCalledWith(2, { kind: 'press' });
      expect(send).not.toHaveBeenCalledWith(1, expect.anything());
    } finally {
      unmountPluginGui(root);
      root.remove();
    }
  });

  it('preserves scroll position, input focus, selection and partially entered values', () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    const send = vi.fn();
    const tree = (status: string) => ({
      kind: 'col', props: { key: 'scroll', h: 100, scrollY: true }, children: [
        { kind: 'text', props: { key: 'status' }, children: [], text: status },
        { kind: 'field', props: { key: 'port', value: '3000', onInput: { __handler: 5 } }, children: [] },
      ],
    });
    try {
      renderPluginGui(root, tree('ready'), theme, send);
      const scroller = root.firstElementChild as HTMLElement;
      const input = root.querySelector('input')!;
      scroller.scrollTop = 120;
      input.focus();
      input.value = '300';
      input.setSelectionRange(2, 2);

      renderPluginGui(root, tree('ready again'), theme, send);
      expect(root.querySelector('input')).toBe(input);
      expect(scroller.scrollTop).toBe(120);
      expect(document.activeElement).toBe(input);
      expect(input.value).toBe('300');
      expect(input.selectionStart).toBe(2);
      expect(input.selectionEnd).toBe(2);
      expect(root.textContent).toContain('ready again');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      expect(send).toHaveBeenCalledWith(5, { kind: 'change', text: '300' });
    } finally {
      unmountPluginGui(root);
      root.remove();
    }
  });


  it('preserves expanded sections, selected tabs and unchanged markdown across updates', () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    const tree = (status: string) => ({
      kind: 'col', props: {}, children: [
        { kind: 'collapsible', props: { key: 'details', title: 'More', open: true }, children: [
          { kind: 'text', props: { key: 'inside' }, children: [], text: status },
        ] },
        { kind: 'tabs', props: { key: 'tabs', value: 'a', items: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], onChange: { __handler: 9 } }, children: [] },
        { kind: 'markdown', props: { key: 'md', source: 'Unchanged **markdown**' }, children: [] },
      ],
    });
    try {
      renderPluginGui(root, tree('Open'), theme, vi.fn());
      const details = root.querySelector('details')!;
      const tabA = root.querySelectorAll('button')[0];
      const tabB = root.querySelectorAll('button')[1];
      const markdown = root.querySelectorAll('div')[root.querySelectorAll('div').length - 1];
      renderPluginGui(root, tree('Still open'), theme, vi.fn());
      expect(root.querySelector('details')).toBe(details);
      expect(details.open).toBe(true);
      expect(root.querySelectorAll('button')[0]).toBe(tabA);
      expect(root.querySelectorAll('button')[1]).toBe(tabB);
      expect(root.textContent).toContain('Still open');
      expect(root.textContent).toContain('Unchanged **markdown**');
      expect(root.querySelectorAll('div')[root.querySelectorAll('div').length - 1]).toBe(markdown);
    } finally {
      unmountPluginGui(root);
      root.remove();
    }
  });

  it('keeps the last valid DOM when a later tree contains an unsupported component', () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    try {
      renderPluginGui(root, { kind: 'text', props: {}, children: [], text: 'Valid' }, theme, vi.fn());
      const span = root.querySelector('span');
      expect(() => renderPluginGui(root, { kind: 'terminalSurface', props: {}, children: [] }, theme, vi.fn()))
        .toThrowError(expect.objectContaining({ code: 'unsupported-component' }));
      expect(root.querySelector('span')).toBe(span);
      expect(root.textContent).toBe('Valid');
    } finally {
      unmountPluginGui(root);
      root.remove();
    }
  });
});
