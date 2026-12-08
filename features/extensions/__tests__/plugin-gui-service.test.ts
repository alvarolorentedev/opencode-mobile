import { describe, expect, it, vi } from 'vitest';

import { readPluginGui } from '@/features/extensions/services/plugin-gui-service';

function client(gui: ReturnType<typeof vi.fn>, directory = '/repo') {
  return { api: { plugin: { gui } }, __opencode: { contract: 'v2', directory } } as never;
}

describe('plugin GUI service', () => {
  it('reads the bundle through the scoped SDK client', async () => {
    const gui = vi.fn(async () => ({
      location: { directory: '/repo' },
      data: { code: 'module.exports={setup(){}}', revision: 'r1', options: { compact: true } },
    }));

    await expect(readPluginGui(client(gui), 'flowgraph')).resolves.toEqual({
      code: 'module.exports={setup(){}}',
      revision: 'r1',
      options: { compact: true },
    });
    expect(gui).toHaveBeenCalledWith({ id: 'flowgraph', location: { directory: '/repo' } }, { signal: undefined });
  });

  it('passes the caller abort signal to the SDK', async () => {
    const gui = vi.fn(async () => ({ data: { code: 'x', revision: '', options: {} } }));
    const controller = new AbortController();

    await readPluginGui(client(gui), 'flowgraph', controller.signal);

    expect(gui).toHaveBeenCalledWith({ id: 'flowgraph', location: { directory: '/repo' } }, { signal: controller.signal });
  });

  it('surfaces the server status when the bundle is rejected', async () => {
    const gui = vi.fn(async () => {
      throw Object.assign(new Error('unauthorized'), { status: 401 });
    });

    await expect(readPluginGui(client(gui), 'flowgraph')).rejects.toThrow('Could not read the plugin GUI (401).');
  });

  it('does not rewrite an abort', async () => {
    const controller = new AbortController();
    const gui = vi.fn(async () => {
      controller.abort();
      throw new DOMException('Aborted', 'AbortError');
    });

    await expect(readPluginGui(client(gui), 'flowgraph', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('rejects a missing or empty bundle code', async () => {
    await expect(readPluginGui(client(vi.fn(async () => ({ data: { code: '', revision: '', options: {} } }))), 'x'))
      .rejects.toThrow('The server returned an empty plugin GUI bundle.');
    await expect(readPluginGui(client(vi.fn(async () => ({ data: undefined }))), 'x'))
      .rejects.toThrow('The server returned an empty plugin GUI bundle.');
  });

  it('rejects a bundle over the mobile size limit', async () => {
    await expect(readPluginGui(client(vi.fn(async () => ({ data: { code: 'x'.repeat(8_000_001), revision: '', options: {} } }))), 'x'))
      .rejects.toThrow('This plugin GUI is too large for the mobile host.');
  });
});
