import { describe, expect, it, vi } from 'vitest';

import { readPluginGui } from '@/features/extensions/services/plugin-gui-service';

const manifest = `id = "flowgraph"
name = "Flowgraph"
version = "1.0.0"
contract = "1.22"
entry = "init.ts"
capabilities = ["server-rpc"]
`;

function descriptor(revision = 'r1', includeFiles = true) {
  return {
    directory: '/server/plugins/flowgraph',
    manifest: '/server/plugins/flowgraph/plugin.toml',
    revision,
    options: { compact: true },
    ...(includeFiles ? {
      files: [
        { path: 'plugin.toml', content: manifest },
        { path: 'init.ts', content: 'export default {}' },
      ],
    } : {}),
  };
}

function client(gui: ReturnType<typeof vi.fn>, directory = '/repo') {
  return { api: { plugin: { gui } }, __opencode: { contract: 'v2', directory } } as never;
}

describe('plugin GUI service', () => {
  it('reads and validates a Psychoscript package with files', async () => {
    const gui = vi.fn(async () => ({ data: descriptor() }));

    await expect(readPluginGui(client(gui), 'flowgraph')).resolves.toMatchObject({
      pluginId: 'flowgraph',
      revision: 'r1',
      options: { compact: true },
      manifest: { id: 'flowgraph', contract: '1.22', entry: 'init.ts' },
    });
    expect(gui).toHaveBeenCalledWith({
      id: 'flowgraph',
      include: 'files',
      location: { directory: '/repo' },
    }, { signal: undefined });
  });

  it('reuses files for an unchanged revision without re-downloading them', async () => {
    const gui = vi.fn()
      .mockResolvedValueOnce({ data: descriptor('r1') })
      .mockResolvedValueOnce({ data: descriptor('r1', false) });
    const scoped = client(gui);

    await readPluginGui(scoped, 'flowgraph');
    const result = await readPluginGui(scoped, 'flowgraph');

    expect(result.manifest.id).toBe('flowgraph');
    expect(gui).toHaveBeenLastCalledWith({
      id: 'flowgraph',
      include: 'files',
      revision: 'r1',
      location: { directory: '/repo' },
    }, { signal: undefined });
  });

  it('passes the caller abort signal and preserves an abort', async () => {
    const controller = new AbortController();
    const gui = vi.fn(async () => {
      controller.abort();
      throw new DOMException('Aborted', 'AbortError');
    });

    await expect(readPluginGui(client(gui), 'flowgraph', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(gui).toHaveBeenCalledWith(expect.any(Object), { signal: controller.signal });
  });

  it('rejects legacy code instead of executing it', async () => {
    const gui = vi.fn(async () => ({ data: { code: 'module.exports={}', revision: 'r1', options: {} } }));

    await expect(readPluginGui(client(gui), 'flowgraph')).rejects.toMatchObject({ code: 'legacy-gui-unsupported' });
  });

  it('reports valid Psychoscript descriptors without code as file transfer failures, not empty bundles', async () => {
    const gui = vi.fn(async () => ({ data: descriptor('r1', false) }));

    await expect(readPluginGui(client(gui), 'flowgraph')).rejects.toMatchObject({ code: 'file-transfer-failed' });
  });

  it('surfaces filesError from the server', async () => {
    const gui = vi.fn(async () => ({ data: { ...descriptor(), filesError: 'too many files' } }));

    await expect(readPluginGui(client(gui), 'flowgraph')).rejects.toMatchObject({
      code: 'file-transfer-failed',
      message: expect.stringContaining('too many files'),
    });
  });

  it('surfaces the server status when the request fails', async () => {
    const gui = vi.fn(async () => {
      throw Object.assign(new Error('unauthorized'), { status: 401 });
    });

    await expect(readPluginGui(client(gui), 'flowgraph')).rejects.toMatchObject({
      code: 'file-transfer-failed',
      message: 'Could not read the plugin GUI (401).',
    });
  });
});
