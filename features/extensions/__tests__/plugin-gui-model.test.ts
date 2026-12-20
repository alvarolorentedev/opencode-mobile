import { describe, expect, it } from 'vitest';

import { formatPluginMessage, activePluginGui, pluginGuiLabel, pluginRpcAllowed } from '@/features/extensions/model/plugin-gui';

const plugins = [
  { id: 'flowgraph', label: 'Flowgraph', source: { type: 'package' as const, target: 'flowgraph' } },
  { id: 'quota', label: 'Quota', source: { type: 'package' as const, target: 'quota' } },
];

describe('plugin GUI rules', () => {
  it('allows only RPC ids in the manifest namespace', () => {
    expect(pluginRpcAllowed('acme', 'acme')).toBe(true);
    expect(pluginRpcAllowed('acme', 'acme.search')).toBe(true);
    expect(pluginRpcAllowed('acme', 'other.acme')).toBe(false);
    expect(pluginRpcAllowed('acme', 'acme-other.search')).toBe(false);
  });

  it('formats single and double brace placeholders', () => {
    expect(formatPluginMessage('Quota {{word}} / {{count}} row', { word: 'left', count: 3 }))
      .toBe('Quota left / 3 row');
    expect(formatPluginMessage('Quota {word}', { word: 'left' })).toBe('Quota left');
  });

  it('labels GUI plugins by id, falling back to a shortened package target', () => {
    expect(pluginGuiLabel({ id: 'taskfeed', source: { type: 'package', target: '@alvarolorentedev/opencode-taskfeed@next' }, state: { status: 'active' } })).toBe('taskfeed');
    expect(pluginGuiLabel({ source: { type: 'package', target: '@scope/name@next' }, state: { status: 'active' } })).toBe('name');
  });

  it('uses the remembered plugin while it is available', () => {
    expect(activePluginGui(plugins, 'quota')?.id).toBe('quota');
  });

  it('falls back to the first plugin when the remembered one is unavailable', () => {
    expect(activePluginGui(plugins, 'missing')?.id).toBe('flowgraph');
    expect(activePluginGui(plugins)?.id).toBe('flowgraph');
    expect(activePluginGui([], 'quota')).toBeUndefined();
  });
});
