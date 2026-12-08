import { describe, expect, it, vi } from 'vitest';

import { ArtifactError, listSessionArtifacts, readArtifactContent } from '@/shared/protocol/services/artifact-service';
import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client';

function clientWith(overrides: Record<string, unknown>) {
  return { api: { experimental: { artifacts: overrides } } } as unknown as ScopedOpencodeClient;
}

async function reasonOf(run: () => Promise<unknown>) {
  try { await run(); return undefined; }
  catch (error) { return (error as ArtifactError).reason; }
}

const status = (code: number) => Object.assign(new Error('request failed'), { status: code });

describe('artifact transport mapping', () => {
  it('distinguishes explicit disabled configuration from generic forbidden responses', async () => {
    expect(await reasonOf(() => listSessionArtifacts(clientWith({ list: async () => { throw status(403); } }), 'ses_1'))).toBe('forbidden');
    expect(await reasonOf(() => listSessionArtifacts(clientWith({ list: async () => {
      throw Object.assign(new Error('OpenCode request failed (403): forbidden'), {
        status: 403,
        cause: { _tag: 'ForbiddenError', message: 'Artifacts are disabled; set experimental.artifacts in config' },
      });
    } }), 'ses_1'))).toBe('disabled');
  });

  it('distinguishes a missing session, a missing artifact and an absent list route', async () => {
    expect(await reasonOf(() => listSessionArtifacts(clientWith({ list: async () => {
      throw Object.assign(new Error('OpenCode request failed (404): missing'), { status: 404, cause: { _tag: 'SessionNotFoundError', message: 'Session not found: ses_1' } });
    } }), 'ses_1'))).toBe('missing');
    expect(await reasonOf(() => listSessionArtifacts(clientWith({ list: async () => { throw status(404); } }), 'ses_1'))).toBe('unsupported');
    expect(await reasonOf(() => readArtifactContent(clientWith({ get: async () => { throw status(404); } }), 'art_1'))).toBe('missing');
  });

  it('keeps authentication, unsupported methods and generic failures separate', async () => {
    expect(await reasonOf(() => listSessionArtifacts(clientWith({ list: async () => { throw status(401); } }), 'ses_1'))).toBe('auth');
    expect(await reasonOf(() => listSessionArtifacts(clientWith({ list: async () => { throw status(405); } }), 'ses_1'))).toBe('unsupported');
    expect(await reasonOf(() => listSessionArtifacts(clientWith({ list: async () => { throw status(500); } }), 'ses_1'))).toBe('failed');
  });

  it('reports an unavailable capability instead of a request failure', async () => {
    expect(await reasonOf(() => listSessionArtifacts({ api: undefined } as ScopedOpencodeClient, 'ses_1'))).toBe('unavailable');
  });

  it('reads the list and one artifact through the SDK data envelope', async () => {
    const info = { id: 'art_1', provider: 'local', title: 'Report', entry: 'index.html', url: '/view/', time: { created: 1, updated: 2 } };
    const list = vi.fn(async () => ({ location: {}, data: [info] }));
    const get = vi.fn(async () => ({ location: {}, data: { info, files: { 'index.html': '<!doctype html>' } } }));

    await expect(listSessionArtifacts(clientWith({ list }), 'ses_1')).resolves.toEqual([info]);
    await expect(readArtifactContent(clientWith({ get }), 'art_1')).resolves.toMatchObject({ files: { 'index.html': '<!doctype html>' } });
    expect(list).toHaveBeenCalledWith({ sessionID: 'ses_1' }, { signal: undefined });
  });
});
