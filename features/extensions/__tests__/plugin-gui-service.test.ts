import { describe, expect, it, vi } from 'vitest';

import { clearPluginGuiPackageCache, readPluginGui } from '@/features/extensions/services/plugin-gui-service';
import { pluginGuiDiagnostics } from '@/features/extensions/model/plugin-gui-diagnostics';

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
    }, { signal: expect.any(AbortSignal) });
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
    }, { signal: expect.any(AbortSignal) });
  });

  it('passes the caller abort signal and preserves an abort', async () => {
    const controller = new AbortController();
    const gui = vi.fn(async () => {
      controller.abort();
      throw new DOMException('Aborted', 'AbortError');
    });

    await expect(readPluginGui(client(gui), 'flowgraph', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(gui).toHaveBeenCalledWith(expect.any(Object), { signal: expect.any(AbortSignal) });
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

  it('deduplicates concurrent retrieval and keeps sibling callers alive when one aborts', async () => {
    let release: ((value: unknown) => void) | undefined;
    const gui = vi.fn(() => new Promise((resolve) => { release = resolve; }));
    const scoped = client(gui);
    clearPluginGuiPackageCache(scoped);
    pluginGuiDiagnostics.reset();
    const firstAbort = new AbortController();
    const first = readPluginGui(scoped, 'flowgraph', firstAbort.signal);
    const second = readPluginGui(scoped, 'flowgraph');
    expect(gui).toHaveBeenCalledTimes(1);
    expect(pluginGuiDiagnostics.snapshot().packageInflightJoined).toBe(1);
    firstAbort.abort();
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    release?.({ data: descriptor('r1') });
    await expect(second).resolves.toMatchObject({ revision: 'r1' });
    expect(gui).toHaveBeenCalledTimes(1);
  });

  it('aborts the shared request when its last caller cancels', async () => {
    let signal: AbortSignal | undefined;
    const gui = vi.fn((_input: unknown, init?: { signal?: AbortSignal }) => {
      signal = init?.signal;
      return new Promise(() => undefined);
    });
    const scoped = client(gui);
    clearPluginGuiPackageCache(scoped);
    const controller = new AbortController();
    const pending = readPluginGui(scoped, 'flowgraph', controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(signal?.aborted).toBe(true);
  });

  it('serves a validated cached package without a server round trip and honors the retrieval deadline', async () => {
    const gui = vi.fn(async () => ({ data: descriptor('r1') }));
    const scoped = client(gui);
    clearPluginGuiPackageCache(scoped);
    pluginGuiDiagnostics.reset();
    await readPluginGui(scoped, 'flowgraph');
    expect(gui).toHaveBeenCalledTimes(1);
    const cached = await readPluginGui(scoped, 'flowgraph', undefined, { preferCache: true });
    expect(cached.cached).toBe(true);
    expect(gui).toHaveBeenCalledTimes(1);
    expect(pluginGuiDiagnostics.snapshot().packageCacheHits).toBe(1);

    const hanging = vi.fn(() => new Promise(() => undefined));
    const other = client(hanging, '/other');
    clearPluginGuiPackageCache(other);
    await expect(readPluginGui(other, 'flowgraph', undefined, { deadlineMs: 5 }))
      .rejects.toMatchObject({ code: 'file-transfer-failed', message: expect.stringContaining('Timed out') });
  });

  it('isolates package caches by scoped client and bounds eviction', async () => {
    const a = vi.fn(async () => ({ data: descriptor('ra') }));
    const b = vi.fn(async () => ({ data: descriptor('rb') }));
    const scopedA = client(a, '/repo-a');
    const scopedB = client(b, '/repo-b');
    clearPluginGuiPackageCache(scopedA);
    clearPluginGuiPackageCache(scopedB);
    await readPluginGui(scopedA, 'flowgraph');
    await readPluginGui(scopedB, 'flowgraph');
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    expect((await readPluginGui(scopedA, 'flowgraph', undefined, { preferCache: true })).revision).toBe('ra');
    expect((await readPluginGui(scopedB, 'flowgraph', undefined, { preferCache: true })).revision).toBe('rb');
    pluginGuiDiagnostics.reset();
    const many = vi.fn(async (input: { id: string }) => ({ data: descriptor(`rev-${input.id}`) }));
    const scoped = client(many, '/repo-many');
    clearPluginGuiPackageCache(scoped);
    for (let index = 0; index < 11; index += 1) {
      await readPluginGui(scoped, `plugin-${index}`);
    }
    expect(pluginGuiDiagnostics.snapshot().packageRetrievals).toBe(11);
    expect(pluginGuiDiagnostics.snapshot().packageCacheEvictions).toBe(3);
    await readPluginGui(scoped, 'plugin-0', undefined, { preferCache: true });
    expect(many).toHaveBeenCalledTimes(12);
  });
});
